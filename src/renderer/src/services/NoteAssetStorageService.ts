import { loggerService } from '@logger'

import { toFileRenderUri } from './AssetReferenceService'

const logger = loggerService.withContext('NoteAssetStorageService')

const DEFAULT_GLOBAL_NOTES_DIR = 'Notes'
const NOTE_ASSETS_DIR = 'assets'

function normalizeLocalPath(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
}

function joinLocalPath(basePath: string, ...segments: string[]): string {
  const normalizedBase = normalizeLocalPath(basePath)
  const normalizedSegments = segments
    .map((segment) =>
      String(segment || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
    )
    .filter(Boolean)
  return [normalizedBase, ...normalizedSegments].filter(Boolean).join('/')
}

function sanitizeFileSegment(value: string, fallback: string): string {
  const normalized = String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
  return normalized || fallback
}

function getFileExtension(file: File): string {
  const nameExtension = file.name.match(/\.[^.\\/]+$/)?.[0]
  if (nameExtension) {
    return nameExtension.toLowerCase()
  }

  const mimeExtension = file.type.split('/')[1]
  if (!mimeExtension) {
    return '.png'
  }

  if (mimeExtension === 'svg+xml') {
    return '.svg'
  }
  if (mimeExtension === 'jpeg') {
    return '.jpg'
  }
  return `.${mimeExtension.toLowerCase().replace(/[^a-z0-9]+/g, '')}`
}

function getAssetFileName(file: File): string {
  const extension = getFileExtension(file)
  const baseName = sanitizeFileSegment(file.name.replace(/\.[^.\\/]+$/g, ''), 'image')
  const suffix = globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  return `${baseName}_${suffix}${extension}`
}

export function buildReadingNoteAssetDirectory(params: {
  projectDataPath?: string | null
  noteId?: string | null
}): string {
  const noteSegment = sanitizeFileSegment(params.noteId || 'shared', 'shared')
  const projectDataPath = normalizeLocalPath(params.projectDataPath || '')
  if (!projectDataPath) {
    return ''
  }
  return joinLocalPath(projectDataPath, 'notes', NOTE_ASSETS_DIR, noteSegment)
}

export async function getDefaultReadingNoteAssetDirectory(noteId?: string | null): Promise<string> {
  const info = await window.api.getAppInfo()
  const noteSegment = sanitizeFileSegment(noteId || 'shared', 'shared')
  const notesPath =
    normalizeLocalPath((info as { notesPath?: string }).notesPath || '') ||
    joinLocalPath(info.appDataPath, 'Data', DEFAULT_GLOBAL_NOTES_DIR)
  return joinLocalPath(notesPath, NOTE_ASSETS_DIR, noteSegment)
}

export async function saveImageFileToNoteAssets(params: {
  file: File
  assetDirectory?: string | null
  noteId?: string | null
}): Promise<{ filePath: string; renderUri: string }> {
  const assetDirectory = normalizeLocalPath(
    params.assetDirectory || (await getDefaultReadingNoteAssetDirectory(params.noteId))
  )

  if (!assetDirectory) {
    throw new Error('Missing note asset directory')
  }

  await window.api.file.mkdir(assetDirectory)

  const sourcePath = normalizeLocalPath(window.api.file.getPathForFile(params.file) || '')
  if (sourcePath) {
    const [copiedPath] = await window.api.file.copyExternalEntries([sourcePath], assetDirectory, 'autoRename')
    if (copiedPath) {
      return {
        filePath: copiedPath,
        renderUri: toFileRenderUri(copiedPath)
      }
    }
  }

  const fileName = getAssetFileName(params.file)
  const targetPath = joinLocalPath(assetDirectory, fileName)
  const buffer = new Uint8Array(await params.file.arrayBuffer())
  await window.api.file.write(targetPath, buffer)
  logger.info('Saved note image asset from browser file buffer', {
    targetPath,
    size: params.file.size,
    type: params.file.type
  })

  return {
    filePath: targetPath,
    renderUri: toFileRenderUri(targetPath)
  }
}
