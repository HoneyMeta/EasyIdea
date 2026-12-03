/** `glob`, `grep` and `ls`: finding files and text, listing folders. */
import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import * as z from 'zod'

import {
  clip,
  isBinaryFile,
  isMissing,
  logger,
  resolveToolPath,
  RESULT_CAP,
  runRipgrep,
  SKIPPED_DIRS,
  textReply
} from './common'

const folderArg = z
  .string()
  .optional()
  .describe('Absolute path of the folder to search; leave out to use the workspace folder')

export const globArgs = z.object({
  pattern: z.string().describe('Glob pattern the file paths must match'),
  path: folderArg
})

export const grepArgs = z.object({
  pattern: z.string().describe('Regular expression to look for in file contents'),
  path: folderArg,
  include: z.string().optional().describe('Only search files whose name matches this glob, e.g. "*.js" or "*.{ts,tsx}"')
})

export const lsArgs = z.object({
  path: z.string().optional().describe('Absolute path of the folder to list; leave out to use the workspace folder'),
  recursive: z.boolean().optional().describe('Also list sub-folders, up to five levels deep (default false)')
})

const parse = <T extends z.ZodType>(schema: T, tool: string, input: unknown): z.infer<T> => {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new Error(`Invalid arguments for ${tool}: ${parsed.error}`)
  return parsed.data
}

const truncationNote = (what: string, advice: string) => `(Results truncated to ${RESULT_CAP} ${what}. ${advice})`

/** `--glob` exclusions in ripgrep syntax for the folders the tools skip. */
const excludeGlobs = (suffix: string) => ['.git', ...SKIPPED_DIRS].map((dir) => `!${dir}/${suffix}`)

// ---------------------------------------------------------------------------------------------
// glob

export const globTool = {
  name: 'glob',
  description: [
    'Find files by name pattern, fast on folders of any size.',
    '',
    '- Patterns such as "**/*.js" or "src/**/*.ts"; * matches within a name, ** across folders, {a,b} lists choices, ? one character',
    '- A pattern without "/" (like "*.txt") matches at any depth; one with "/" is relative to the search folder',
    '- Returns absolute paths, newest first, at most 100 of them',
    '- path must be absolute when given; leave it out (do not send "undefined" or "null") to search the workspace folder'
  ].join('\n'),
  inputSchema: z.toJSONSchema(globArgs)
}

export async function handleGlob(input: unknown, baseDir: string) {
  const args = parse(globArgs, 'glob', input)
  const folder = await resolveToolPath(args.path || baseDir, baseDir)
  try {
    if (!(await fs.stat(folder)).isDirectory()) throw new Error(`Path is not a directory: ${folder}`)
  } catch (error) {
    if (isMissing(error)) throw new Error(`Directory not found: ${folder}`)
    throw error
  }
  const pattern = args.pattern.trim()
  if (!pattern) throw new Error('Pattern cannot be empty')

  const listing = await runRipgrep([
    '--files',
    '--follow',
    '--hidden',
    `--glob=${pattern}`,
    ...excludeGlobs('*').map((g) => `--glob=${g}`),
    folder
  ])
  logger.debug('glob listing', { ok: listing.ok, exitCode: listing.exitCode, bytes: listing.stdout.length })

  // Exit code 2 can mean "some folders were unreadable" while the rest of the listing is fine.
  const names = listing.ok
    ? listing.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : []
  const found: Array<{ file: string; mtime: number }> = []
  for (const name of names) {
    if (found.length >= RESULT_CAP) break
    const file = path.isAbsolute(name) ? name : path.resolve(folder, name)
    try {
      found.push({ file, mtime: (await fs.stat(file)).mtime.getTime() })
    } catch (error) {
      logger.debug('Skipping a listed file that cannot be read', { file, error })
    }
  }
  found.sort((a, b) => b.mtime - a.mtime)

  if (found.length === 0) return textReply(`No files found matching pattern "${args.pattern}" in ${folder}`)
  const lines = found.map(({ file }) => file)
  if (names.length > RESULT_CAP) lines.push('', truncationNote('files', 'Consider using a more specific pattern.'))
  return textReply(lines.join('\n'))
}

// ---------------------------------------------------------------------------------------------
// grep

export const grepTool = {
  name: 'grep',
  description: [
    'Search file contents with a regular expression, fast on folders of any size.',
    '',
    '- Full regex syntax, e.g. "log.*Error" or "function\\s+\\w+"; matching ignores case',
    '- include narrows the files by name, e.g. "*.js" or "*.{ts,tsx}"',
    '- Returns absolute file paths with the matching line numbers and lines, at most 100 matches',
    '- Binary files and node_modules, .git, dist and build folders are skipped',
    '- path must be absolute when given; leave it out to search the workspace folder'
  ].join('\n'),
  inputSchema: z.toJSONSchema(grepArgs)
}

type Hit = { file: string; line: number; text: string }

/** `*`, `?` and `{a,b}` of an include pattern, as a whole-name regular expression. */
function includeMatcher(include: string | undefined): (name: string) => boolean {
  if (!include) return () => true
  const patterns = include
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const source = p.replace(/\{([^}]+)\}/g, (_, alts: string) => `(${alts.split(',').join('|')})`)
      return new RegExp(`^${source.replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
    })
  return (name) => patterns.some((re) => re.test(name))
}

/** Plain JavaScript search, used when ripgrep is unavailable. */
async function scan(
  target: string,
  matcher: RegExp,
  include: (name: string) => boolean,
  hits: Hit[]
): Promise<boolean> {
  const visitFile = async (file: string) => {
    if (await isBinaryFile(file)) return
    let text: string
    try {
      text = await fs.readFile(file, 'utf-8')
    } catch {
      return
    }
    text.split('\n').forEach((line, index) => {
      if (hits.length <= RESULT_CAP && matcher.test(line)) hits.push({ file, line: index + 1, text: clip(line).trim() })
    })
  }
  const visitFolder = async (folder: string) => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (hits.length > RESULT_CAP) return
      const hidden = entry.name.startsWith('.') && entry.name !== '.env.example'
      if (hidden || SKIPPED_DIRS.includes(entry.name)) continue
      const full = path.join(folder, entry.name)
      if (entry.isDirectory()) await visitFolder(full)
      else if (entry.isFile() && include(entry.name)) await visitFile(full)
    }
  }
  if ((await fs.stat(target)).isFile()) await visitFile(target)
  else await visitFolder(target)
  return hits.length > RESULT_CAP
}

export async function handleGrep(input: unknown, baseDir: string) {
  const args = parse(grepArgs, 'grep', input)
  if (!args.pattern) throw new Error('Pattern is required for grep')
  const target = await resolveToolPath(args.path || baseDir, baseDir)
  let matcher: RegExp
  try {
    matcher = new RegExp(args.pattern, 'i')
  } catch {
    throw new Error(`Invalid regex pattern: ${args.pattern}`)
  }

  const includes = (args.include ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  // --null puts a NUL after the file name, so Windows drive letters cannot be mistaken for separators.
  const rgArgs = ['--no-heading', '--with-filename', '--line-number', '--null', '--color', 'never', '--ignore-case']
  for (const glob of [...excludeGlobs('**'), ...includes]) rgArgs.push('--glob', glob)
  rgArgs.push('--', args.pattern, target)

  const hits: Hit[] = []
  let truncated = false
  const run = await runRipgrep(rgArgs).catch(() => null)
  if (run?.ok && run.exitCode !== null && run.exitCode !== 2) {
    for (const row of run.stdout.split('\n')) {
      const cut = row.indexOf('\0')
      const colon = row.indexOf(':', cut + 1)
      if (cut === -1 || colon === -1) continue
      const line = Number.parseInt(row.slice(cut + 1, colon), 10)
      if (!Number.isFinite(line)) continue
      if (hits.length >= RESULT_CAP) {
        truncated = true
        break
      }
      const file = row.slice(0, cut)
      hits.push({
        file: path.isAbsolute(file) ? file : path.resolve(baseDir, file),
        line,
        text: clip(row.slice(colon + 1)).trim()
      })
    }
  } else {
    truncated = await scan(target, matcher, includeMatcher(args.include), hits)
    hits.splice(RESULT_CAP)
  }

  if (hits.length === 0) return textReply('No matches found')
  const byFile = new Map<string, Hit[]>()
  for (const hit of hits) byFile.set(hit.file, [...(byFile.get(hit.file) ?? []), hit])
  const out: string[] = []
  for (const [file, fileHits] of byFile) out.push(`\n${file}:`, ...fileHits.map((hit) => `  ${hit.line}: ${hit.text}`))
  if (truncated) out.push('', truncationNote('matches', 'Consider using a more specific pattern or path.'))
  return textReply(out.join('\n'))
}

// ---------------------------------------------------------------------------------------------
// ls

export const lsTool = {
  name: 'ls',
  description: [
    'List the files and folders in a folder as a tree (📁 folders, 📄 files).',
    '',
    '- The first line is the absolute folder path; folders come first, then files, each sorted by name',
    '- recursive=true descends up to five levels',
    '- Hidden entries (except .env.example) and node_modules, dist, build and __pycache__ are left out',
    '- At most 100 entries',
    '- path must be absolute when given; leave it out to list the workspace folder'
  ].join('\n'),
  inputSchema: z.toJSONSchema(lsArgs)
}

type Node = { name: string; folder: boolean; children?: Node[] }

export async function handleLs(input: unknown, baseDir: string) {
  const args = parse(lsArgs, 'ls', input)
  const root = await resolveToolPath(args.path || baseDir, baseDir)
  let count = 0
  let truncated = false

  const read = async (folder: string, depth: number): Promise<Node[]> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(folder, { withFileTypes: true })
    } catch {
      return []
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    const nodes: Node[] = []
    for (const entry of entries) {
      const hidden = entry.name.startsWith('.') && entry.name !== '.env.example'
      if (hidden || SKIPPED_DIRS.includes(entry.name)) continue
      if (count >= RESULT_CAP) {
        truncated = true
        break
      }
      count++
      const node: Node = { name: entry.name, folder: entry.isDirectory() }
      if (node.folder && args.recursive && depth < 5)
        node.children = await read(path.join(folder, entry.name), depth + 1)
      nodes.push(node)
    }
    return nodes
  }

  const draw = (nodes: Node[], indent: string): string[] =>
    nodes.flatMap((node, index) => {
      const last = index === nodes.length - 1
      const row = `${indent}${last ? '└── ' : '├── '}${node.folder ? '📁 ' : '📄 '}${node.name}`
      return [row, ...draw(node.children ?? [], indent + (last ? '    ' : '│   '))]
    })

  const tree = await read(root, 0)
  const out = [`Directory: ${root}`, '']
  if (tree.length === 0) out.push('(empty directory)')
  else out.push(...draw(tree, ''))
  if (tree.length > 0 && truncated) out.push('', truncationNote('files', 'Consider listing a more specific directory.'))
  return textReply(out.join('\n'))
}
