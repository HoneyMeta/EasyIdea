import fs from 'node:fs'
import path from 'node:path'

/**
 * Locates the ripgrep binary EasyIdea uses for file search, the filesystem MCP server and AI sessions.
 *
 * Packaged builds ship the official BurntSushi/ripgrep release binary as an extra resource
 * (`<resources>/ripgrep/rg[.exe]`, staged by scripts/prepare-ripgrep.js). Development builds use the copy
 * that script downloads to `build/ripgrep/<platform>-<arch>/`, and otherwise fall back to an `rg` on PATH.
 *
 * Only depends on fs/path so that opencode/childEnv and terminal environments can import it statically.
 */

const RIPGREP_BINARY = process.platform === 'win32' ? 'rg.exe' : 'rg'

let cachedRipgrepPath: string | null | undefined

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

function bundledCandidates(): string[] {
  const candidates: string[] = []

  const override = process.env.EASYIDEA_RIPGREP_PATH?.trim()
  if (override) {
    candidates.push(override)
  }

  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'ripgrep', RIPGREP_BINARY))
  }

  // Development: the copy fetched by scripts/prepare-ripgrep.js. In dev the app runs from out/main, and
  // electron-vite starts it from the project root.
  const stageDir = path.join('build', 'ripgrep', `${process.platform}-${process.arch}`, RIPGREP_BINARY)
  candidates.push(path.join(process.cwd(), stageDir))
  candidates.push(path.resolve(__dirname, '..', '..', stageDir))

  return candidates
}

function findOnPath(): string | null {
  const pathValue = process.env.PATH ?? process.env.Path ?? ''
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue
    const candidate = path.join(dir, RIPGREP_BINARY)
    if (isFile(candidate)) {
      return candidate
    }
  }
  return null
}

/** Absolute path of the ripgrep binary, or null when none is available. */
export function getRipgrepPath(): string | null {
  if (cachedRipgrepPath !== undefined) {
    return cachedRipgrepPath
  }

  cachedRipgrepPath = bundledCandidates().find(isFile) ?? findOnPath()
  return cachedRipgrepPath
}

/** Directory holding the ripgrep binary (for PATH), or null when none is available. */
export function getRipgrepDir(): string | null {
  const ripgrepPath = getRipgrepPath()
  return ripgrepPath ? path.dirname(ripgrepPath) : null
}

/** Test hook: forget the cached lookup. */
export function resetRipgrepPathCache(): void {
  cachedRipgrepPath = undefined
}
