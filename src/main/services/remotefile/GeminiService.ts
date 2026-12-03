import type { File } from '@google/genai'
import { FileState, GoogleGenAI } from '@google/genai'
import { loggerService } from '@logger'
import { fileStorage } from '@main/services/FileStorage'
import type { FileListResponse, FileUploadResponse, Provider } from '@types'
import { v4 as uuidv4 } from 'uuid'

import { CacheService } from '../CacheService'
import type { RemoteFileStore } from './FileServiceManager'

const log = loggerService.withContext('GeminiService')

const LIST_KEY = 'gemini_file_list'
/** Gemini keeps uploads for 48 hours; the list itself is only reused for a few seconds. */
const FILE_TTL_MS = 48 * 60 * 60 * 1000
const LIST_TTL_MS = 3000
/** Gemini names files `files/<name>`; EasyIdea asks for them by `<name>` (its file id). */
const NAME_PREFIX = 'files/'

const fileKey = (fileId: string) => `${LIST_KEY}_${fileId}`
const shortName = (file: File) => (file.name?.startsWith(NAME_PREFIX) ? file.name.slice(NAME_PREFIX.length) : file.name)

const STATUS_BY_STATE: Partial<Record<FileState, FileUploadResponse['status']>> = {
  [FileState.ACTIVE]: 'success',
  [FileState.PROCESSING]: 'processing',
  [FileState.FAILED]: 'failed'
}

const notFound = (fileId: string, label = ''): FileUploadResponse => ({
  fileId,
  displayName: label,
  status: 'failed',
  originalFile: undefined
})

const asGemini = (file: File) => ({ type: 'gemini' as const, file })

/** Gemini Files API (PDF attachments of Gemini chats). */
export function geminiFileStore(provider: Provider): RemoteFileStore {
  const api = new GoogleGenAI({ vertexai: false, apiKey: provider.apiKey, httpOptions: { baseUrl: provider.apiHost } })
    .files

  const activeFiles = async (): Promise<File[]> => {
    const all: File[] = []
    for await (const entry of await api.list()) all.push(entry)
    return all.filter((entry) => entry.state === FileState.ACTIVE)
  }

  return {
    /** Upload a stored PDF under the EasyIdea file id; active uploads are cached for reuse. */
    async uploadFile(file) {
      try {
        const uploaded = await api.upload({
          file: fileStorage.getFilePathById(file),
          config: { mimeType: 'application/pdf', name: file.id, displayName: file.origin_name }
        })
        const result: FileUploadResponse = {
          fileId: uploaded.name || '',
          displayName: file.origin_name,
          status: (uploaded.state && STATUS_BY_STATE[uploaded.state]) || 'unknown',
          originalFile: asGemini(uploaded)
        }
        if (result.status === 'success') CacheService.set(fileKey(shortName(uploaded) || file.id), result, FILE_TTL_MS)
        return result
      } catch (error) {
        log.error('Error uploading file to Gemini:', error as Error)
        return notFound('', file.origin_name)
      }
    },

    /** An active upload for an EasyIdea file id, from the cache or the provider's file list. */
    async retrieveFile(fileId) {
      try {
        const cached = CacheService.get<FileUploadResponse>(fileKey(fileId))
        if (cached) return cached
        const match = (await activeFiles()).find((entry) => shortName(entry) === fileId)
        return match
          ? { fileId, displayName: match.displayName || '', status: 'success', originalFile: asGemini(match) }
          : notFound(fileId)
      } catch (error) {
        log.error('Error retrieving file from Gemini:', error as Error)
        return notFound(fileId)
      }
    },

    async listFiles() {
      try {
        const cached = CacheService.get<FileListResponse>(LIST_KEY)
        if (cached) return cached

        const listing: FileListResponse = {
          files: (await activeFiles()).map((entry) => {
            const id = entry.name || uuidv4()
            const label = entry.displayName || ''
            const asUpload: FileUploadResponse = {
              fileId: id,
              displayName: label,
              status: 'success',
              originalFile: asGemini(entry)
            }
            CacheService.set(fileKey(shortName(entry) || id), asUpload, FILE_TTL_MS)
            return {
              id,
              displayName: label,
              size: Number(entry.sizeBytes),
              status: 'success',
              originalFile: asGemini(entry)
            }
          })
        }
        CacheService.set(LIST_KEY, listing, LIST_TTL_MS)
        return listing
      } catch (error) {
        log.error('Error listing files from Gemini:', error as Error)
        return { files: [] }
      }
    },

    async deleteFile(fileId) {
      try {
        await api.delete({ name: fileId })
        log.debug(`File ${fileId} deleted from Gemini`)
      } catch (error) {
        log.error('Error deleting file from Gemini:', error as Error)
        throw error
      }
    }
  }
}
