/**
 * Provider-side file storage for large attachments: chats with Gemini models upload PDFs through
 * the Gemini Files API, OpenAI-compatible providers (e.g. qwen-long) through their /files API.
 */
import type { FileListResponse, FileMetadata, FileUploadResponse, Provider } from '@types'

import { geminiFileStore } from './GeminiService'
import { openAIFileStore } from './OpenAIService'

export interface RemoteFileStore {
  uploadFile(file: FileMetadata): Promise<FileUploadResponse>
  retrieveFile(fileId: string): Promise<FileUploadResponse>
  listFiles(): Promise<FileListResponse>
  deleteFile(fileId: string): Promise<void>
}

const STORE_BY_TYPE: Partial<Record<string, (provider: Provider) => RemoteFileStore>> = {
  gemini: geminiFileStore,
  openai: openAIFileStore
}

/** One store per provider endpoint and key, so two providers of the same type never share a client. */
const stores = new Map<string, RemoteFileStore>()

export function remoteFilesFor(provider: Provider): RemoteFileStore {
  const create = STORE_BY_TYPE[provider.type]
  if (!create) throw new Error(`Unsupported service type: ${provider.type}`)

  const key = [provider.type, provider.id, provider.apiHost, provider.apiKey].join('\u0000')
  let store = stores.get(key)
  if (!store) {
    store = create(provider)
    stores.set(key, store)
  }
  return store
}
