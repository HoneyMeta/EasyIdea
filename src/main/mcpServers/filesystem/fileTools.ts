/** `read`, `edit`, `write` and `delete`: working on single files and folders. */
import fs from 'node:fs/promises'
import path from 'node:path'

import * as z from 'zod'

import { clip, isBinaryFile, isMissing, logger, READ_DEFAULT_LINES, resolveToolPath, textReply } from './common'
import { replaceWithFuzzyMatch } from './fuzzyEdit'

export const readArgs = z.object({
  file_path: z.string().describe('Absolute path of the file to read'),
  offset: z.number().optional().describe('First line to return, counting from 1'),
  limit: z.number().optional().describe('How many lines to return (default 2000)')
})

export const editArgs = z.object({
  file_path: z.string().describe('Absolute path of the file to change'),
  old_string: z.string().describe('Text to find'),
  new_string: z.string().describe('Text to put in its place'),
  replace_all: z
    .boolean()
    .optional()
    .default(false)
    .describe('Replace every occurrence instead of exactly one (default false)')
})

export const writeArgs = z.object({
  file_path: z.string().describe('Absolute path of the file to write'),
  content: z.string().describe('The complete new contents of the file')
})

export const deleteArgs = z.object({
  path: z.string().describe('Absolute path of the file or folder to delete'),
  recursive: z.boolean().optional().describe('Needed to delete a folder that is not empty (default false)')
})

const parse = <T extends z.ZodType>(schema: T, tool: string, input: unknown): z.infer<T> => {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new Error(`Invalid arguments for ${tool}: ${parsed.error}`)
  return parsed.data
}

/** Gives editors and file watchers a moment to notice a change before the model acts on it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

const lineCount = (text: string) => text.split('\n').length

/**
 * The built-in document skill that can open a binary office or PDF file, by its skill id: the folder
 * EasyIdea installs it into (userData/.claude/skills/<id>), which is what OpenCode's skill tool takes.
 */
const SKILL_FOR_EXTENSION: Record<string, string> = {
  '.doc': 'builtin-office-docx',
  '.docx': 'builtin-office-docx',
  '.pdf': 'builtin-office-pdf',
  '.ppt': 'builtin-office-pptx',
  '.pptx': 'builtin-office-pptx',
  '.xls': 'builtin-office-xlsx',
  '.xlsx': 'builtin-office-xlsx'
}

function binaryFileError(shownPath: string, resolved: string): Error {
  const ext = path.extname(resolved).toLowerCase()
  const skill = SKILL_FOR_EXTENSION[ext]
  if (!skill) {
    return new Error(
      `Cannot read binary file: ${shownPath}. If this is a document (docx/pptx/xlsx/pdf), use the matching document skill instead of this read tool.`
    )
  }
  return new Error(
    `Cannot read binary file directly: ${shownPath}. This is a ${ext} document — use the "${skill}" skill to read or edit it (invoke the skill tool with id "${skill}", then follow its instructions to extract text or images from this file). Do not retry this read tool on the same file.`
  )
}

/** Resolves `requested` and checks that it is an existing regular file. */
async function existingFile(requested: string, baseDir: string): Promise<string> {
  const file = await resolveToolPath(requested, baseDir)
  try {
    if ((await fs.stat(file)).isFile()) return file
  } catch (error) {
    if (isMissing(error)) throw new Error(`File not found: ${requested}`)
    throw error
  }
  throw new Error(`Path is not a file: ${requested}`)
}

// ---------------------------------------------------------------------------------------------
// read

export const readTool = {
  name: 'read',
  description: [
    'Read a text file.',
    '',
    '- file_path must be absolute; any file on the machine can be read',
    '- Returns up to 2000 lines from the start; use offset and limit for long files',
    '- Lines are numbered from 1, and lines longer than 2000 characters are cut',
    '- Binary files are refused with an error; an empty file says so'
  ].join('\n'),
  inputSchema: z.toJSONSchema(readArgs)
}

export async function handleRead(input: unknown, baseDir: string) {
  const args = parse(readArgs, 'read', input)
  const file = await existingFile(args.file_path, baseDir)
  if (await isBinaryFile(file)) throw binaryFileError(args.file_path, file)

  const lines = (await fs.readFile(file, 'utf-8')).split('\n')
  const first = (args.offset || 1) - 1
  const limit = args.limit || READ_DEFAULT_LINES
  if (first < 0 || first >= lines.length)
    throw new Error(`Invalid offset: ${first + 1}. File has ${lines.length} lines.`)
  const end = Math.min(first + limit, lines.length)

  const out = [`File: ${path.relative(baseDir, file)}`]
  if (first > 0 || limit < lines.length) out.push(`Lines ${first + 1} to ${end} of ${lines.length}`)
  out.push('')
  for (let i = first; i < end; i++) out.push(`${String(i + 1).padStart(6)}\t${clip(lines[i])}`)
  if (end < lines.length) out.push('', `(${lines.length - end} more lines not shown)`)
  return textReply(out.join('\n'))
}

// ---------------------------------------------------------------------------------------------
// edit

export const editTool = {
  name: 'edit',
  description: [
    'Replace text in a file. Matching is forgiving, so the text does not have to be reproduced character for character.',
    '',
    'How old_string is found:',
    '- Several strategies are tried in turn: exact text, then ignoring trimmed spaces, indentation, collapsed',
    '  whitespace, escaped characters, and blocks recognised by their first and last lines',
    '- Include 3-5 lines around the place you want to change so the match is unique',
    '',
    'Good practice:',
    "- Use the 'read' tool on the file at least once before editing it",
    '- Copy the text from the read output; exact spacing does not matter much',
    '- Never include the line-number prefix of the read output in old_string or new_string',
    '- Prefer editing existing files to creating new ones',
    '- An empty old_string creates the file (or replaces all of it) with new_string',
    '',
    'The edit fails when:',
    '- old_string cannot be found, even loosely (add more context)',
    '- old_string occurs more than once (add context, or set replace_all)',
    '- old_string and new_string are the same',
    '',
    'After a failure, do not repeat the same old_string: use the block suggested in the error, include more',
    'lines (5-10), or use replace_all to rename something everywhere.'
  ].join('\n'),
  inputSchema: z.toJSONSchema(editArgs)
}

export async function handleEdit(input: unknown, baseDir: string) {
  const {
    file_path: requested,
    old_string: before,
    new_string: after,
    replace_all: everywhere
  } = parse(editArgs, 'edit', input)
  const file = await resolveToolPath(requested, baseDir)
  const shown = () => path.relative(baseDir, file)

  let content: string
  try {
    content = await existingFile(requested, baseDir).then((existing) => fs.readFile(existing, 'utf-8'))
  } catch (error) {
    // An empty old_string on a missing file means "create it".
    if (before !== '' || !(error instanceof Error) || !error.message.startsWith('File not found')) throw error
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, after, 'utf-8')
    logger.info('File created', { path: file })
    return textReply(`Created new file: ${shown()}\nLines: ${lineCount(after)}`)
  }

  if (before === '') {
    await fs.writeFile(file, after, 'utf-8')
    logger.info('File overwritten', { path: file })
    return textReply(`Overwrote file: ${shown()}\nLines: ${lineCount(after)}`)
  }

  let changed: string
  try {
    changed = replaceWithFuzzyMatch(content, before, after, everywhere)
  } catch (error) {
    // Show the start of the file so the model can see what it is really dealing with.
    const lines = content.split('\n')
    const preview = lines
      .slice(0, 10)
      .map((line, i) => `${i + 1}: ${line}`)
      .join('\n')
    const rest = lines.length > 10 ? `... (${lines.length - 10} more lines)` : ''
    throw new Error(
      `${(error as Error).message}\n\nFile has ${lines.length} lines. First 10 lines:\n${preview}\n\n${rest}`
    )
  }

  await fs.writeFile(file, changed, 'utf-8')
  await settle()
  logger.info('File edited', { path: file, replaceAll: everywhere })

  const delta = lineCount(changed) - lineCount(content)
  const summary = delta === 0 ? '' : `\n${delta > 0 ? '+' : ''}${delta} lines`
  return textReply(`Edited: ${shown()}${summary}`)
}

// ---------------------------------------------------------------------------------------------
// write

export const writeTool = {
  name: 'write',
  description: [
    'Write a whole file, replacing it if it exists.',
    '',
    '- Read an existing file first so you know what you are replacing; for changes prefer the edit tool',
    '- Missing parent folders are created',
    '- Do not create documentation files unless asked to',
    '- file_path must be absolute'
  ].join('\n'),
  inputSchema: z.toJSONSchema(writeArgs)
}

export async function handleWrite(input: unknown, baseDir: string) {
  const { file_path: requested, content } = parse(writeArgs, 'write', input)
  const file = await resolveToolPath(requested, baseDir)
  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new Error(`Failed to create parent directory: ${(error as Error).message}`)
    }
  }
  const replaced = await fs.stat(file).then(
    () => true,
    () => false
  )
  try {
    await fs.writeFile(file, content, 'utf-8')
  } catch (error) {
    throw new Error(`Failed to write file: ${(error as Error).message}`)
  }
  await settle()
  logger.info('File written', { path: file, overwrite: replaced, size: content.length })

  const verb = replaced ? 'Updated' : 'Created'
  return textReply(
    [
      `${verb} file: ${path.relative(baseDir, file)}`,
      `Size: ${content.length} bytes`,
      `Lines: ${lineCount(content)}`
    ].join('\n')
  )
}

// ---------------------------------------------------------------------------------------------
// delete

export const deleteTool = {
  name: 'delete',
  description: [
    'Delete a file or a folder. This cannot be undone.',
    '',
    '- Files and empty folders only need the path; a folder with contents also needs recursive=true',
    '- path must be absolute; double-check it before deleting'
  ].join('\n'),
  inputSchema: z.toJSONSchema(deleteArgs)
}

export async function handleDelete(input: unknown, baseDir: string) {
  const { path: requested, recursive = false } = parse(deleteArgs, 'delete', input)
  const target = await resolveToolPath(requested, baseDir)
  const isFolder = await fs.stat(target).then(
    (stats) => stats.isDirectory(),
    (error) => {
      if (isMissing(error)) throw new Error(`Path not found: ${requested}`)
      throw error
    }
  )

  try {
    if (!isFolder) await fs.unlink(target)
    else if (recursive) await fs.rm(target, { recursive: true, force: true })
    else await fs.rmdir(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOTEMPTY') {
      throw new Error(`Directory not empty: ${requested}. Use recursive=true to delete non-empty directories.`)
    }
    throw new Error(`Failed to delete: ${(error as Error).message}`)
  }
  logger.info('Path deleted', {
    path: target,
    type: isFolder ? 'directory' : 'file',
    recursive: isFolder ? recursive : undefined
  })

  const what = isFolder ? `Directory deleted${recursive ? ' (recursive)' : ''}` : 'File deleted'
  return textReply(`${what}: ${path.relative(baseDir, target)}`)
}
