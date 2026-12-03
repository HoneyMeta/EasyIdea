/**
 * Command-line parsing for "open this .docx with EasyIdea" (Explorer double-click / "Open with" /
 * the right-click verb on Windows, a second launch while EasyIdea is running, `pnpm dev -- file.docx`).
 *
 * Pure: no file system access and no Electron imports, so it can be unit-tested on any platform. The
 * caller checks that a returned path really is an existing file.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** More than this per launch is almost certainly a mistake (Explorer asks before opening >15 files). */
export const MAX_DOCX_PATHS_PER_REQUEST = 20

export interface ExtractDocxPathsOptions {
  /** Directory relative paths are resolved against (second-instance passes the launcher's cwd). */
  cwd?: string
  /**
   * Leading argv entries that are not documents: the executable, plus the app path when running
   * unpackaged (`electron .` / `electron out/main/index.js`). Defaults to 1.
   */
  skipLeading?: number
  platform?: NodeJS.Platform
}

function pathApi(platform: NodeJS.Platform): typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix
}

/**
 * True for a file name the in-house Word editor can open: `.docx` only (not `.doc`/`.docm`/`.dotx`),
 * and not an Office owner/lock file (`~$name.docx`, created next to a document open in Word/WPS).
 */
export function isDocxCandidateName(filePath: string): boolean {
  const base = String(filePath || '')
    .split(/[\\/]/)
    .pop()
  if (!base) return false
  if (base.startsWith('~$')) return false
  return /\.docx$/i.test(base) && base.length > '.docx'.length
}

/** Comparison key for de-duplication: Windows paths are case-insensitive. */
export function docxPathKey(filePath: string, platform: NodeJS.Platform = process.platform): string {
  const normalized = pathApi(platform).normalize(filePath)
  return platform === 'win32' ? normalized.toLowerCase() : normalized
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1).trim()
  return trimmed
}

function toLocalPath(arg: string, platform: NodeJS.Platform): string | null {
  if (/^file:\/\//i.test(arg)) {
    try {
      return fileURLToPath(arg, { windows: platform === 'win32' })
    } catch {
      return null
    }
  }
  // any other URL-like argument (easyidea://..., http://...) belongs to someone else
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(arg)) return null
  return arg
}

/**
 * Returns the `.docx` paths named on a command line, absolute and de-duplicated, in argv order.
 *
 * Skips the executable (and the app path in development), Chromium/Electron switches (`--foo`,
 * `--foo=bar`), protocol URLs such as `easyidea://...` (handled by the protocol client), Office lock
 * files and anything that is not `.docx`.
 */
export function extractDocxPathsFromArgv(argv: readonly string[], options: ExtractDocxPathsOptions = {}): string[] {
  const platform = options.platform ?? process.platform
  const api = pathApi(platform)
  const skipLeading = Math.max(0, options.skipLeading ?? 1)
  const cwd = options.cwd
  const result: string[] = []
  const seen = new Set<string>()

  for (const raw of argv.slice(skipLeading)) {
    if (typeof raw !== 'string') continue
    const arg = stripWrappingQuotes(raw)
    if (!arg || arg.startsWith('-')) continue
    const local = toLocalPath(arg, platform)
    if (!local || !isDocxCandidateName(local)) continue
    const absolute = api.isAbsolute(local) ? api.normalize(local) : cwd ? api.resolve(cwd, local) : null
    if (!absolute) continue
    const key = docxPathKey(absolute, platform)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(absolute)
    if (result.length >= MAX_DOCX_PATHS_PER_REQUEST) break
  }
  return result
}

/** argv entries before the first document: the executable, plus the app path when unpackaged. */
export function leadingNonDocumentArgCount(isDefaultApp: boolean): number {
  return isDefaultApp ? 2 : 1
}
