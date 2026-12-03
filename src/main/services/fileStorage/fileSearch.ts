/**
 * Listing and searching a folder for the file pickers (@-mentions, quick open).
 *
 * Files come from ripgrep (`--files`), folders from a small recursive walk. With a query and fuzzy
 * mode on, candidates are pre-filtered by a fuzzy glob and ranked in JS; if the glob finds nothing,
 * every file is ranked by a greedy substring match instead. Without fuzzy mode, names are matched by
 * substring and folders come before files.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { getRipgrepPath } from '@main/utils/ripgrep'

const log = loggerService.withContext('FileSearch')

const LIST_DEFAULTS = {
  recursive: true,
  /** 0 = no limit for files; folders are then not descended into. */
  maxDepth: 10,
  includeHidden: false,
  includeFiles: true,
  includeDirectories: true,
  maxEntries: 20,
  /** '.' means "everything". */
  searchPattern: '.',
  fuzzy: true
}

type ListSettings = typeof LIST_DEFAULTS

/** Listing options as the renderer sends them; anything left out takes the default above. */
export type DirectoryListOptions = Partial<ListSettings>

/** Build and tool folders that are never worth listing. */
const SKIPPED_FOLDERS = [
  'node_modules',
  '.git',
  '.idea',
  '.vscode',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  '.cache'
]

const toSlashes = (p: string) => p.replace(/\\/g, '/')

// ---------------------------------------------------------------------------
// ripgrep
// ---------------------------------------------------------------------------

interface RipgrepRun {
  exitCode: number
  output: string
}

function runRipgrep(args: string[]): Promise<RipgrepRun> {
  const binary = getRipgrepPath()
  if (!binary) return Promise.reject(new Error('Ripgrep binary not available'))

  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['--no-config', '--ignore-case', ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    const out: string[] = []
    const err: string[] = []
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk.toString()))
    child.on('error', reject)
    child.on('close', (code: number | null) => resolve({ exitCode: code || 0, output: out.join('') || err.join('') }))
  })
}

/**
 * `rg --files` arguments. ripgrep lets a later glob override an earlier one, so the position of the
 * name glob matters: `leadingGlob` goes before the folder exclusions, `trailingGlob` after them.
 */
function filesArgs(dir: string, s: ListSettings, glob: { leading?: string; trailing?: string } = {}): string[] {
  // --no-ignore: show what is on disk, including git-ignored material such as PDFs.
  const args = ['--files', '--no-ignore', ...(s.includeHidden ? ['--hidden'] : ['--glob', '!.*'])]
  if (glob.leading) args.push('--iglob', glob.leading)
  for (const folder of SKIPPED_FOLDERS) args.push('-g', `!**/${folder}/**`)
  args.push('-g', '!**/.DS_Store')
  if (!s.recursive) args.push('--max-depth', '1')
  else if (s.maxDepth > 0) args.push('--max-depth', String(s.maxDepth))
  if (glob.trailing) args.push('--iglob', glob.trailing)
  args.push(dir)
  return args
}

const outputLines = (output: string) =>
  output
    .split('\n')
    .filter((line) => line.trim())
    .map(toSlashes)

// ---------------------------------------------------------------------------
// Ranking (pure, exported for tests)
// ---------------------------------------------------------------------------

/** Every character of `query` appears in `text`, in order (case-insensitive). */
export function isSubsequence(text: string, query: string): boolean {
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  let found = 0
  for (let i = 0; i < t.length && found < q.length; i++) {
    if (t[i] === q[found]) found++
  }
  return found === q.length
}

/** Longest run of consecutive hits while matching `query` as a subsequence of `text`. */
function longestRun(text: string, query: string): number {
  let found = 0
  let run = 0
  let best = 0
  for (let i = 0; i < text.length && found < query.length; i++) {
    if (text[i] === query[found]) {
      run++
      best = Math.max(best, run)
      found++
    } else {
      run = 0
    }
  }
  return best
}

const lengthPenalty = (p: string) => Math.log(p.length + 1) * 4

/**
 * Relevance of a subsequence match: matching path segments, a file name that starts with or
 * contains the query, a long consecutive run and a word starting with the query all add; long
 * paths lose a little (logarithmically).
 */
export function fuzzyScore(filePath: string, query: string): number {
  const lowerPath = filePath.toLowerCase()
  const q = query.toLowerCase()
  const baseName = (filePath.split('/').pop() || '').toLowerCase()

  const matchingSegments = lowerPath.split(/[/\\]/).filter((segment) => isSubsequence(segment, q)).length
  let score = matchingSegments * 60
  if (baseName.startsWith(q)) score += 100
  else if (baseName.includes(q)) score += 80
  score += longestRun(lowerPath, q) * 15

  const head = q.slice(0, 3)
  if (lowerPath.split(/[/\\._-]/).some((word) => word.startsWith(head))) score += 20

  return score - lengthPenalty(filePath)
}

interface ChunkMatch {
  chunks: number
  start: number
  end: number
}

/**
 * Cover `query` with as few pieces of `text` as possible, each piece the longest prefix of the
 * remaining query found after the previous piece: `updatercontroller` is covered by
 * "updater" + "controller" in `updater/controller.ts`. Null when the pieces run out.
 */
function coverWithChunks(text: string, query: string): ChunkMatch | null {
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  let consumed = 0
  let from = 0
  let chunks = 0
  let start = -1

  while (consumed < q.length) {
    let length = q.length - consumed
    let at = -1
    for (; length >= 1; length--) {
      at = t.indexOf(q.slice(consumed, consumed + length), from)
      if (at !== -1) break
    }
    if (length === 0) return null
    chunks++
    if (start === -1) start = at
    consumed += length
    from = at + length
  }
  return { chunks, start, end: from }
}

export function isChunkMatch(text: string, query: string): boolean {
  return coverWithChunks(text, query) !== null
}

/** Fewer, tighter pieces score higher, as does a match inside the file name. */
export function chunkScore(filePath: string, query: string): number {
  const match = coverWithChunks(filePath, query)
  if (!match) return -Infinity

  let score = Math.max(0, 100 - (match.chunks - 1) * 30)
  score += (query.length / (match.end - match.start)) * 50
  if (isChunkMatch((filePath.split('/').pop() || '').toLowerCase(), query)) score += 80
  return score - lengthPenalty(filePath)
}

/**
 * `abc` → `*a*b*c*`. Glob metacharacters are escaped before spreading, so the escape ends up apart
 * from its character and such queries never match here; they fall through to chunk matching.
 */
export function fuzzyGlob(query: string): string {
  const escaped = query.replace(/[[\]{}()*+?.,\\^$|#!]/g, '\\$&')
  return `*${escaped.split('').join('*')}*`
}

const bestFirst = (files: string[], rank: (file: string) => number, limit: number) =>
  files
    .map((file) => ({ file, score: rank(file) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.file)

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

/** Folders whose name contains the pattern ('.' = all), walking down as far as the settings allow. */
async function collectFolders(dir: string, s: ListSettings, depth = 0): Promise<string[]> {
  if (!s.includeDirectories) return []
  if (!s.recursive && depth > 0) return []
  if (s.maxDepth > 0 && depth >= s.maxDepth) return []

  const found: string[] = []
  const needle = s.searchPattern.toLowerCase()
  try {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      if (!s.includeHidden && entry.name.startsWith('.')) continue
      if (SKIPPED_FOLDERS.includes(entry.name)) continue

      const full = toSlashes(path.join(dir, entry.name))
      if (s.searchPattern === '.' || entry.name.toLowerCase().includes(needle)) found.push(full)
      if (s.recursive && depth < s.maxDepth) found.push(...(await collectFolders(full, s, depth + 1)))
    }
  } catch (error) {
    log.warn(`Failed to search directories in: ${dir}`, error as Error)
  }
  return found
}

async function listByName(dir: string, s: ListSettings): Promise<string[]> {
  let files: string[] = []
  if (s.includeFiles) {
    const leading = s.searchPattern && s.searchPattern !== '.' ? `*${s.searchPattern}*` : undefined
    const { exitCode, output } = await runRipgrep(filesArgs(dir, s, { leading }))
    // ripgrep exits 1 when nothing matched; only 2+ is a failure.
    if (exitCode >= 2) throw new Error(`Ripgrep failed with exit code ${exitCode}: ${output}`)
    files = outputLines(output)
  }
  const folders = s.includeDirectories ? await collectFolders(dir, s) : []

  const byBaseName = (a: string, b: string) => path.basename(a).localeCompare(path.basename(b))
  return [...folders.sort(byBaseName), ...files.sort(byBaseName)].slice(0, s.maxEntries)
}

async function listByFuzzyQuery(dir: string, s: ListSettings): Promise<string[]> {
  const query = s.searchPattern
  const first = await runRipgrep(filesArgs(dir, s, { trailing: fuzzyGlob(query) }))
  if (first.exitCode >= 2) throw new Error(`Ripgrep failed with exit code ${first.exitCode}: ${first.output}`)

  const candidates = outputLines(first.output)
  if (candidates.length > 0) {
    const matching = candidates.filter((file) => isSubsequence(file, query))
    return bestFirst(matching, (file) => fuzzyScore(file, query), s.maxEntries)
  }

  log.debug('Fuzzy glob returned no results, falling back to greedy substring match')
  const all = await runRipgrep(filesArgs(dir, s))
  if (all.exitCode >= 2) return []
  const matching = outputLines(all.output).filter((file) => isChunkMatch(file, query))
  return bestFirst(matching, (file) => chunkScore(file, query), s.maxEntries)
}

export async function listDirectoryEntries(dirPath: string, options?: DirectoryListOptions): Promise<string[]> {
  const settings: ListSettings = { ...LIST_DEFAULTS, ...options }
  const dir = path.resolve(dirPath)

  const stat = await fs.promises.stat(dir).catch((error) => {
    log.error(`Failed to access directory: ${dir}`, error as Error)
    throw error
  })
  if (!stat.isDirectory()) throw new Error(`Path is not a directory: ${dir}`)
  if (!getRipgrepPath()) throw new Error('Ripgrep binary not available')

  if (settings.fuzzy && settings.searchPattern && settings.searchPattern !== '.') {
    return listByFuzzyQuery(dir, settings)
  }
  log.debug('Searching by filename pattern', { pattern: settings.searchPattern, path: dir })
  return listByName(dir, settings)
}
