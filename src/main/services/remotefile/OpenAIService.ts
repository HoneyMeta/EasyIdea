import OpenAI from '@easyidea/openai'
import { loggerService } from '@logger'
import { fileStorage } from '@main/services/FileStorage'
import type { Provider } from '@types'
import * as fs from 'fs'

import { CacheService } from '../CacheService'
import type { RemoteFileStore } from './FileServiceManager'

const log = loggerService.withContext('OpenAIService')

/** EasyIdea file id → provider file id, remembered for a week. */
const ID_TTL_MS = 7 * 24 * 60 * 60 * 1000
const idKey = (localId: string) => `ui_file_id_${localId}`
const providerIdFor = (fileId: string) => CacheService.get<string>(idKey(fileId)) || fileId

/** Files API of OpenAI-compatible providers (qwen-long and qwen-doc read documents from here). */
export function openAIFileStore(provider: Provider): RemoteFileStore {
  const api = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.apiHost }).files

  return {
    async uploadFile(file) {
      const stream = fs.createReadStream(fileStorage.getFilePathById(file))
      try {
        // The original file name helps the model understand the document.
        const created = await api.create({
          file: Object.assign(stream, { name: file.origin_name }),
          purpose: file.purpose || 'assistants'
        })
        if (!created.id) throw new Error('File id not found in response')
        CacheService.set<string>(idKey(file.id), created.id, ID_TTL_MS)
        return {
          fileId: created.id,
          displayName: file.origin_name,
          status: 'success',
          originalFile: { type: 'openai', file: created }
        }
      } catch (error) {
        log.error('Error uploading file:', error as Error)
        return { fileId: '', displayName: file.origin_name, status: 'failed' }
      } finally {
        stream.destroy()
      }
    },

    async retrieveFile(fileId) {
      try {
        const found = await api.retrieve(providerIdFor(fileId))
        return {
          fileId: found.id,
          displayName: found.filename,
          status: 'success',
          originalFile: { type: 'openai', file: found }
        }
      } catch (error) {
        log.error('Error retrieving file:', error as Error)
        return { fileId, displayName: '', status: 'failed', originalFile: undefined }
      }
    },

    async listFiles() {
      try {
        const { data } = await api.list()
        // Everything the API lists has finished processing.
        return {
          files: data.map((entry) => ({
            id: entry.id,
            displayName: entry.filename || '',
            size: entry.bytes,
            status: 'success' as const,
            originalFile: { type: 'openai' as const, file: entry }
          }))
        }
      } catch (error) {
        log.error('Error listing files:', error as Error)
        return { files: [] }
      }
    },

    async deleteFile(fileId) {
      try {
        await api.delete(providerIdFor(fileId))
        log.debug(`File ${fileId} deleted`)
      } catch (error) {
        log.error('Error deleting file:', error as Error)
        throw error
      }
    }
  }
}
