import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { build } from 'vite'
import { afterEach, describe, expect, it } from 'vitest'

import electronViteConfig from '../../electron.vite.config'
import {
  findCrossEntryLoads,
  formatCrossEntryLoads,
  type GuardBundle,
  type GuardChunk,
  type GuardModuleImports,
  windowEntryIsolationPlugin
} from '../windowEntryIsolation'

const root = '/repo'
const src = (file: string) => `${root}/src/renderer/src/${file}`
const chunk = (fileName: string, fields: Partial<GuardChunk> = {}): GuardChunk => ({
  type: 'chunk' as const,
  fileName,
  name: fileName.replace(/^assets\//, '').replace(/-[^-]+\.js$/, ''),
  isEntry: false,
  imports: [],
  dynamicImports: [],
  moduleIds: [],
  ...fields
})

/**
 * The renderer bundle of 6c96e2b in miniature: the main window's entry chunk also holds EnterpriseService,
 * which AuthService (shared by every window) imports dynamically through a re-exporting facade chunk.
 */
function bundleOf6c96e2b(): { bundle: GuardBundle; modules: Record<string, GuardModuleImports> } {
  const bundle: GuardBundle = {
    'assets/index-CqWvbpHV.js': chunk('assets/index-CqWvbpHV.js', {
      isEntry: true,
      imports: ['assets/store-Dr1FmT2Q.js'],
      moduleIds: [
        `${root}/src/renderer/index.html`,
        src('init.ts'),
        src('entryPoint.tsx'),
        src('services/EnterpriseService.ts')
      ]
    }),
    'assets/miniWindow-41QjE35Z.js': chunk('assets/miniWindow-41QjE35Z.js', {
      isEntry: true,
      imports: ['assets/MiniWindowApp-BGjBCkVI.js'],
      moduleIds: [`${root}/src/renderer/miniWindow.html`, src('windows/mini/entryPoint.tsx')]
    }),
    'assets/MiniWindowApp-BGjBCkVI.js': chunk('assets/MiniWindowApp-BGjBCkVI.js', {
      imports: ['assets/store-Dr1FmT2Q.js'],
      moduleIds: [src('windows/mini/MiniWindowApp.tsx')]
    }),
    'assets/store-Dr1FmT2Q.js': chunk('assets/store-Dr1FmT2Q.js', {
      dynamicImports: ['assets/EnterpriseService-CRnlxVw7.js'],
      moduleIds: [src('store/index.ts'), src('services/AuthService.ts')]
    }),
    'assets/EnterpriseService-CRnlxVw7.js': chunk('assets/EnterpriseService-CRnlxVw7.js', {
      imports: ['assets/store-Dr1FmT2Q.js', 'assets/index-CqWvbpHV.js']
    }),
    'assets/index.css': { type: 'asset', fileName: 'assets/index.css' }
  }
  const modules: Record<string, GuardModuleImports> = {
    [src('windows/mini/MiniWindowApp.tsx')]: { importedIds: [src('store/index.ts')], dynamicallyImportedIds: [] },
    [src('store/index.ts')]: { importedIds: [], dynamicallyImportedIds: [] },
    [src('services/AuthService.ts')]: {
      importedIds: [src('store/index.ts')],
      dynamicallyImportedIds: [src('services/EnterpriseService.ts')]
    }
  }
  return { bundle, modules }
}

describe('findCrossEntryLoads', () => {
  it('reports a secondary window that can reach the main entry chunk, with the import that lands there', () => {
    const { bundle, modules } = bundleOf6c96e2b()
    expect(findCrossEntryLoads(bundle, (id) => modules[id] ?? null, root)).toEqual([
      {
        from: 'miniWindow',
        to: 'index',
        chunkPath: [
          'assets/miniWindow-41QjE35Z.js',
          'assets/MiniWindowApp-BGjBCkVI.js',
          'assets/store-Dr1FmT2Q.js',
          'assets/EnterpriseService-CRnlxVw7.js',
          'assets/index-CqWvbpHV.js'
        ],
        moduleEdges: [
          'src/renderer/src/services/AuthService.ts -> import(src/renderer/src/services/EnterpriseService.ts)'
        ]
      }
    ])
  })

  it('accepts the bundle once EnterpriseService has a chunk of its own', () => {
    const { bundle } = bundleOf6c96e2b()
    const facade = bundle['assets/EnterpriseService-CRnlxVw7.js'] as GuardChunk
    facade.imports = ['assets/store-Dr1FmT2Q.js']
    facade.moduleIds = [src('services/EnterpriseService.ts')]
    const main = bundle['assets/index-CqWvbpHV.js'] as GuardChunk
    main.imports.push('assets/EnterpriseService-CRnlxVw7.js')
    main.moduleIds = main.moduleIds.filter((id) => !id.endsWith('EnterpriseService.ts'))
    expect(findCrossEntryLoads(bundle)).toEqual([])
  })

  it('checks every direction and stops at the first foreign entry chunk', () => {
    const bundle: GuardBundle = {
      'a.js': chunk('a.js', { isEntry: true, name: 'index', dynamicImports: ['b.js'] }),
      'b.js': chunk('b.js', { isEntry: true, name: 'pdfPreviewWindow', imports: ['c.js'] }),
      'c.js': chunk('c.js', { isEntry: true, name: 'readingNoteWindow' })
    }
    expect(findCrossEntryLoads(bundle).map(({ from, to, chunkPath }) => ({ from, to, chunkPath }))).toEqual([
      { from: 'index', to: 'pdfPreviewWindow', chunkPath: ['a.js', 'b.js'] },
      { from: 'pdfPreviewWindow', to: 'readingNoteWindow', chunkPath: ['b.js', 'c.js'] }
    ])
  })
})

describe('windowEntryIsolationPlugin', () => {
  const runGuard = (bundle: GuardBundle, modules: Record<string, GuardModuleImports> = {}) => {
    const plugin = windowEntryIsolationPlugin(root)
    const context = {
      getModuleInfo: (id: string) => modules[id] ?? null,
      error: (message: string): never => {
        throw new Error(message)
      }
    }
    plugin.generateBundle.handler.call(context, {}, bundle)
  }

  it('fails the build on a bundle shaped like 6c96e2b and names the chunk path and import', () => {
    const { bundle, modules } = bundleOf6c96e2b()
    expect(() => runGuard(bundle, modules)).toThrow(
      /miniWindow can load the entry chunk of index: assets\/miniWindow-41QjE35Z\.js -> .* -> assets\/index-CqWvbpHV\.js[\s\S]*AuthService\.ts -> import\(src\/renderer\/src\/services\/EnterpriseService\.ts\)/
    )
  })

  it('lets an isolated bundle through', () => {
    const { bundle } = bundleOf6c96e2b()
    delete bundle['assets/EnterpriseService-CRnlxVw7.js']
    ;(bundle['assets/store-Dr1FmT2Q.js'] as GuardChunk).dynamicImports = []
    expect(() => runGuard(bundle)).not.toThrow()
  })

  it('shortens long import lists in the message', () => {
    const load = {
      from: 'miniWindow',
      to: 'index',
      chunkPath: ['m.js', 'i.js'],
      moduleEdges: ['a -> b', 'c -> d', 'e -> f']
    }
    const message = formatCrossEntryLoads([load], 2)
    expect(message).toContain('    a -> b\n    c -> d\n    … and 1 more')
    expect(message).not.toContain('e -> f')
  })
})

describe('renderer build of two windows (rolldown-vite)', () => {
  type RendererConfig = {
    plugins: unknown[]
    build: { rollupOptions: { preserveEntrySignatures?: false | 'strict' | 'allow-extension' | 'exports-only' } }
  }
  const renderer = (electronViteConfig as unknown as { renderer: RendererConfig }).renderer
  let scratch: string | undefined

  afterEach(() => {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true })
    scratch = undefined
  })

  /** index.html starts the "main app" and imports Enterprise; mini.html shares store.js, which imports Enterprise lazily. */
  function writeTwoWindowApp(): string {
    // the long path: Vite reports module ids by their real path
    scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ei-window-entries-')))
    const files: Record<string, string> = {
      'index.html':
        '<script type="module" src="/src/init.js"></script><script type="module" src="/src/entry.js"></script>',
      'mini.html': '<script type="module" src="/src/mini.js"></script>',
      'src/init.js': "import { store } from './store.js'\nstore.writer = 'main'\n",
      'src/entry.js': "import Enterprise from './Enterprise.js'\ndocument.title = 'main app ' + Enterprise.name\n",
      'src/Enterprise.js':
        "import { store } from './store.js'\nexport default { name: 'enterprise', sync: () => store }\n",
      'src/store.js': [
        'export const store = { writer: null }',
        "export const afterSignIn = async () => (await import('./Enterprise.js')).default.sync()"
      ].join('\n'),
      'src/mini.js': "import { afterSignIn } from './store.js'\nvoid afterSignIn()\n"
    }
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(scratch, file)), { recursive: true })
      fs.writeFileSync(path.join(scratch, file), text)
    }
    return scratch
  }

  const buildTwoWindowApp = (
    dir: string,
    preserveEntrySignatures: RendererConfig['build']['rollupOptions']['preserveEntrySignatures']
  ) =>
    build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      plugins: [windowEntryIsolationPlugin(dir)],
      build: {
        write: false,
        minify: false,
        rollupOptions: {
          input: { index: path.join(dir, 'index.html'), miniWindow: path.join(dir, 'mini.html') },
          preserveEntrySignatures
        }
      }
    })

  it('runs the guard and keeps entry signatures strict in electron.vite.config.ts', () => {
    const names = renderer.plugins.map((plugin) => (plugin as { name?: string } | null)?.name)
    expect(names).toContain('easyidea-window-entry-isolation')
    expect(renderer.build.rollupOptions.preserveEntrySignatures).toBe('strict')
  })

  it("fails with Vite's default chunking, which moves the shared module into the main entry chunk", async () => {
    await expect(buildTwoWindowApp(writeTwoWindowApp(), false)).rejects.toThrow(
      /miniWindow can load the entry chunk of index[\s\S]*src\/store\.js -> import\(src\/Enterprise\.js\)/
    )
  })

  it("builds with the renderer's own setting", async () => {
    const dir = writeTwoWindowApp()
    await expect(buildTwoWindowApp(dir, renderer.build.rollupOptions.preserveEntrySignatures)).resolves.toBeDefined()
  })
})
