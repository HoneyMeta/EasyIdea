/** File path, size and type helpers. Paths use `/` separators. */
import type { FileMetadata, FileType } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import { GB, KB, MB, textExts } from '@shared/config/constant'

/** Everything before the last `/` ('' for a bare file name). */
export const getFileDirectory = (filePath: string): string => filePath.split('/').slice(0, -1).join('/')

/** Lower-cased extension with its dot, or '.' when the name has none. */
export const getFileExtension = (path: string): string => {
  const dot = path.lastIndexOf('.')
  return dot === -1 ? '.' : `.${path.slice(dot + 1).toLowerCase()}`
}

/** "1.5 GB", "2.0 MB", "12 KB"; sizes under 1 KB keep two decimals ("0.49 KB"). */
export const formatFileSize = (bytes: number): string => {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`
  return `${(bytes / KB).toFixed(bytes >= KB ? 0 : 2)} KB`
}

/** Characters not allowed in file names (and dots) become `_`, line breaks spaces. */
const NOT_IN_FILE_NAMES = /[<>:"/\\|?*.]/g
const LINE_BREAKS = /[\r\n]+/g

export const removeSpecialCharactersForFileName = (str: string): string =>
  str.replace(NOT_IN_FILE_NAMES, '_').replace(LINE_BREAKS, ' ').trim()

/** Supported by extension, or (asking the main process) because the file contains text. */
export const isSupportedFile = async (path: string, extensions: Set<string>): Promise<boolean> => {
  try {
    return extensions.has(getFileExtension(path)) || (await window.api.file.isTextFile(path))
  } catch {
    return false
  }
}

export const isTextFile = (filePath: string): Promise<boolean> => isSupportedFile(filePath, new Set(textExts))

/** The files that {@link isSupportedFile} accepts, in their original order. */
export const filterSupportedFiles = async (
  candidates: FileMetadata[],
  extensions: string[]
): Promise<FileMetadata[]> => {
  const allowed = new Set(extensions)
  const accepted = await Promise.all(candidates.map((file) => isSupportedFile(file.path, allowed)))
  return candidates.filter((_file, i) => accepted[i])
}

/** The string as a FileType when it is one of the known values, else null. */
export const parseFileTypes = (str: string): FileType | null =>
  (Object.values(FILE_TYPE) as string[]).includes(str) ? (str as FileType) : null
