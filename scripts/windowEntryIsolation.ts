/**
 * Build guard for the renderer windows. Each HTML page (index.html, miniWindow.html, …) has its own entry
 * chunk, and that chunk runs the page's start-up code: the logger's window source, the persisted-store
 * writer, the React render. If one window's chunk graph (static or dynamic imports) can reach another
 * window's entry chunk, loading that chunk starts the other window's app inside it. In 6c96e2b the bundler
 * had hoisted shared modules into the main window's entry chunk, and the packaged Research Claw window
 * rendered the main app as soon as it reached one of them.
 *
 * electron.vite.config.ts runs the plugin on every renderer build; the checks below take a plain bundle so
 * they can be tested without a build.
 */
import path from 'node:path'

/** The fields of a Rollup/Rolldown output chunk the guard reads. */
export interface GuardChunk {
  type: 'chunk'
  fileName: string
  name: string
  isEntry: boolean
  imports: string[]
  dynamicImports: string[]
  moduleIds: string[]
}

export type GuardBundle = Record<string, GuardChunk | { type: 'asset'; fileName: string }>

/** What the bundler knows about one module's imports (Rollup's ModuleInfo has more). */
export interface GuardModuleImports {
  importedIds: readonly string[]
  dynamicallyImportedIds: readonly string[]
}

/** One window entry that can load another window's entry chunk. */
export interface CrossEntryLoad {
  /** name of the entry whose chunk graph reaches the other entry */
  from: string
  /** name of the entry whose chunk would be loaded */
  to: string
  /** one chain of chunk files from `from`'s entry chunk to `to`'s entry chunk */
  chunkPath: string[]
  /** imports of modules inside `to`'s entry chunk by modules that `from` can load, as "importer -> imported" */
  moduleEdges: string[]
}

const isChunk = (output: GuardBundle[string]): output is GuardChunk => output.type === 'chunk'

/** A module id as people read it: repository-relative, or `package/file` for node_modules. */
export function displayModuleId(id: string, root: string): string {
  const file = (id.startsWith('\0') ? id.slice(1) : id).split('?')[0].replace(/\\/g, '/')
  const marker = file.lastIndexOf('/node_modules/')
  if (marker >= 0) return file.slice(marker + '/node_modules/'.length)
  if (!path.isAbsolute(file)) return file
  return path.relative(root, file).replace(/\\/g, '/')
}

/**
 * Every pair of entries where the first one's chunk graph reaches the second one's entry chunk. The walk
 * follows static and dynamic chunk imports and does not go through a foreign entry chunk (loading it is
 * already the failure). `moduleInfo` resolves the module-level imports for the report; without it only
 * the chunk path is given.
 */
export function findCrossEntryLoads(
  bundle: GuardBundle,
  moduleInfo: (id: string) => GuardModuleImports | null = () => null,
  root = process.cwd()
): CrossEntryLoad[] {
  const chunks = new Map<string, GuardChunk>()
  for (const output of Object.values(bundle)) if (isChunk(output)) chunks.set(output.fileName, output)
  const entries = [...chunks.values()].filter((chunk) => chunk.isEntry)
  const loads: CrossEntryLoad[] = []

  for (const entry of entries) {
    const cameFrom = new Map<string, string | null>([[entry.fileName, null]])
    const queue = [entry.fileName]
    const foreign: GuardChunk[] = []
    while (queue.length > 0) {
      const chunk = chunks.get(queue.shift()!)
      if (!chunk) continue
      if (chunk !== entry && chunk.isEntry) {
        foreign.push(chunk)
        continue
      }
      for (const next of [...chunk.imports, ...chunk.dynamicImports]) {
        if (cameFrom.has(next)) continue
        cameFrom.set(next, chunk.fileName)
        queue.push(next)
      }
    }

    for (const target of foreign) {
      const chunkPath: string[] = []
      for (let file: string | null | undefined = target.fileName; file; file = cameFrom.get(file))
        chunkPath.unshift(file)

      const inTarget = new Set(target.moduleIds)
      const edges = new Set<string>()
      for (const file of cameFrom.keys()) {
        const chunk = chunks.get(file)
        if (!chunk || chunk === target || (chunk !== entry && chunk.isEntry)) continue
        for (const id of chunk.moduleIds) {
          const info = moduleInfo(id)
          if (!info) continue
          const importer = displayModuleId(id, root)
          for (const imported of info.importedIds) {
            if (inTarget.has(imported)) edges.add(`${importer} -> ${displayModuleId(imported, root)}`)
          }
          for (const imported of info.dynamicallyImportedIds) {
            if (inTarget.has(imported)) edges.add(`${importer} -> import(${displayModuleId(imported, root)})`)
          }
        }
      }
      loads.push({ from: entry.name, to: target.name, chunkPath, moduleEdges: [...edges].sort() })
    }
  }
  return loads
}

/** The build error text: one block per entry pair, at most `maxEdges` module imports each. */
export function formatCrossEntryLoads(loads: CrossEntryLoad[], maxEdges = 40): string {
  const blocks = loads.map((load) => {
    const shown = load.moduleEdges.slice(0, maxEdges).map((edge) => `    ${edge}`)
    const rest = load.moduleEdges.length - shown.length
    return [
      `  ${load.from} can load the entry chunk of ${load.to}: ${load.chunkPath.join(' -> ')}`,
      ...(shown.length > 0 ? [`  imports that land in ${load.to}'s entry chunk:`, ...shown] : []),
      ...(rest > 0 ? [`    … and ${rest} more`] : [])
    ].join('\n')
  })
  return [
    "A window's entry chunk is reachable from another window, so loading it would start that window's app there.",
    'Keep renderer.build.rollupOptions.preserveEntrySignatures at "strict" and do not import a window entry module.',
    ...blocks
  ].join('\n')
}

interface GuardPluginContext {
  getModuleInfo(id: string): GuardModuleImports | null
  error(message: string): never
}

/** Vite/Rolldown plugin: fails the renderer build when a window can load another window's entry chunk. */
export function windowEntryIsolationPlugin(root: string) {
  return {
    name: 'easyidea-window-entry-isolation',
    apply: 'build' as const,
    generateBundle: {
      order: 'post' as const,
      handler(this: GuardPluginContext, _options: unknown, bundle: GuardBundle) {
        const loads = findCrossEntryLoads(bundle, (id) => this.getModuleInfo(id), root)
        if (loads.length > 0) this.error(formatCrossEntryLoads(loads))
      }
    }
  }
}
