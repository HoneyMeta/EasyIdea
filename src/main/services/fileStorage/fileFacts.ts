/**
 * Facts about a file on disk: its EasyIdea file type, whether it reads as text, its content hash,
 * its extracted text, and the FileMetadata record the renderer stores for it.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { getFileType as typeForExtension, readTextFileWithAutoEncoding } from '@main/utils/file'
import { documentExts, KB } from '@shared/config/constant'
import type { FileMetadata, FileType } from '@types'
import { FILE_TYPE } from '@types'
import chardet from 'chardet'
import { isBinaryFile } from 'isbinaryfile'
import officeParser from 'officeparser'
import WordExtractor from 'word-extractor'

const log = loggerService.withContext('FileStorage')

const SNIFF_BYTES = 8 * KB
const TEXT_CONFIDENCE = 0.8

/** Not binary, and chardet is fairly sure about an encoding for the first 8 KB. */
export async function looksLikeText(filePath: string): Promise<boolean> {
  try {
    if (await isBinaryFile(filePath)) return false
    const handle = await fs.promises.open(filePath, 'r')
    try {
      const sample = Buffer.alloc(SNIFF_BYTES)
      const { bytesRead } = await handle.read(sample, 0, SNIFF_BYTES, 0)
      const [best] = chardet.analyse(sample.subarray(0, bytesRead))
      return !!best && best.confidence > TEXT_CONFIDENCE
    } finally {
      await handle.close()
    }
  } catch (error) {
    log.error('Failed to check if file is text:', error as Error)
    return false
  }
}

/** Type from the extension; unknown extensions count as text when the content looks like text. */
export async function classifyFile(filePath: string): Promise<FileType> {
  const byExtension = typeForExtension(path.extname(filePath))
  if (byExtension !== FILE_TYPE.OTHER) return byExtension
  return (await looksLikeText(filePath)) ? FILE_TYPE.TEXT : byExtension
}

export function md5OfFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const digest = createHash('md5')
    fs.createReadStream(filePath)
      .on('data', (chunk) => digest.update(chunk))
      .on('end', () => resolve(digest.digest('hex')))
      .on('error', reject)
  })
}

interface RecordFields {
  id: string
  origin_name: string
  name: string
  ext: string
  /** File whose content decides the type, when it is not the described file itself. */
  typeFrom?: string
  count?: number
}

/** FileMetadata for `filePath`, with size and creation time read from disk. */
export async function recordFor(filePath: string, fields: RecordFields): Promise<FileMetadata> {
  const stats = await fs.promises.stat(filePath)
  return {
    id: fields.id,
    origin_name: fields.origin_name,
    name: fields.name,
    path: filePath,
    created_at: stats.birthtime.toISOString(),
    size: stats.size,
    ext: fields.ext,
    type: await classifyFile(fields.typeFrom ?? filePath),
    count: fields.count ?? 1
  }
}

/**
 * Text of a document or text file. Office formats and PDF go through officeparser (.doc through
 * word-extractor); other files are read as UTF-8, or with encoding detection when asked.
 */
export async function extractText(filePath: string, options: { detectEncoding: boolean; workDir: string }) {
  const ext = path.extname(filePath)
  if (documentExts.includes(ext)) return extractDocumentText(filePath, ext, options.workDir)

  if (options.detectEncoding) return readTextFileWithAutoEncoding(filePath)
  try {
    return fs.readFileSync(filePath, 'utf-8')
  } catch (error) {
    log.error('Failed to read text file:', error as Error)
    throw new Error(`Failed to read file: ${filePath}.`)
  }
}

async function extractDocumentText(filePath: string, ext: string, workDir: string): Promise<string> {
  // Both parsers unpack into the current directory; run them from the temp folder.
  const previous = process.cwd()
  process.chdir(workDir)
  try {
    if (ext === '.doc') return (await new WordExtractor().extract(filePath)).getBody()
    return await officeParser.parseOfficeAsync(filePath)
  } catch (error) {
    log.error('Failed to read document file:', error as Error)
    throw error
  } finally {
    process.chdir(previous)
  }
}
