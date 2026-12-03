/**
 * Only the main window may save the persisted store (windowPersistence.ts). It claims that role in
 * init.ts, which index.html loads; nothing else may call claimStoreWriter or import a window's start-up
 * module, or another window would claim it too. (The packaged Research Claw window once ran init.ts
 * because the bundler had put shared modules into the main entry chunk; scripts/windowEntryIsolation.ts
 * fails the build when that happens, this test covers the source side.)
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const RENDERER_DIR = path.resolve(__dirname, '../../..')
const SRC_DIR = path.join(RENDERER_DIR, 'src')

const toPosix = (file: string) => file.split(path.sep).join('/')

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sourceFiles(full)
    return /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name) ? [full] : []
  })
}

/** Module scripts of each window page, as `src/...` paths. */
function pageScripts(): Record<string, string[]> {
  const pages: Record<string, string[]> = {}
  for (const name of fs.readdirSync(RENDERER_DIR).filter((file) => file.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(RENDERER_DIR, name), 'utf8')
    pages[name] = [...html.matchAll(/<script[^>]*type="module"[^>]*src="\/([^"]+)"/g)].map((match) => match[1])
  }
  return pages
}

/** The file an import specifier points at (relative or @renderer/), without extension; null for packages. */
function importTarget(fromFile: string, specifier: string): string | null {
  let target: string
  if (specifier.startsWith('@renderer/')) target = path.join(SRC_DIR, specifier.slice('@renderer/'.length))
  else if (specifier.startsWith('.')) target = path.resolve(path.dirname(fromFile), specifier)
  else return null
  return toPosix(target).replace(/\.(ts|tsx|js|jsx)$/, '')
}

const IMPORT_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g

describe('the persisted-store writer', () => {
  const files = sourceFiles(SRC_DIR)

  it('is claimed only in init.ts', () => {
    // calls, not the definition in windowPersistence.ts
    const callers = files.filter((file) => /(?<!function\s+)\bclaimStoreWriter\(\)/.test(fs.readFileSync(file, 'utf8')))
    expect(callers.map((file) => toPosix(path.relative(SRC_DIR, file)))).toEqual(['init.ts'])
  })

  it('only the main window page loads init.ts', () => {
    const loaders = Object.entries(pageScripts())
      .filter(([, scripts]) => scripts.includes('src/init.ts'))
      .map(([page]) => page)
    expect(loaders).toEqual(['index.html'])
  })

  it('no module imports a window start-up module (they run only from their page)', () => {
    const startupModules = new Set(
      Object.values(pageScripts())
        .flat()
        .map((script) => toPosix(path.join(RENDERER_DIR, script)).replace(/\.(ts|tsx)$/, ''))
    )
    expect(startupModules.size).toBeGreaterThanOrEqual(6)

    const importers: string[] = []
    for (const file of files) {
      for (const [, specifier] of fs.readFileSync(file, 'utf8').matchAll(IMPORT_PATTERN)) {
        const target = importTarget(file, specifier)
        if (target && startupModules.has(target))
          importers.push(`${toPosix(path.relative(SRC_DIR, file))} -> ${specifier}`)
      }
    }
    expect(importers).toEqual([])
  })
})
