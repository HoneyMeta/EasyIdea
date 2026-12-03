import type OpenAI from '@easyidea/openai'
import type { File as GeminiFile } from '@google/genai'
import type { FileSchema as MistralFile } from '@mistralai/mistralai/models/components'

// ---------------------------------------------------------------------------------------------
// Files uploaded to a vendor's file API (main process: remotefile services)
// ---------------------------------------------------------------------------------------------

type VendorFileObjects = {
  gemini: GeminiFile
  mistral: MistralFile
  openai: OpenAI.Files.FileObject
}

/** The vendor's own file object, tagged with the vendor it belongs to. */
type VendorFile = {
  [Vendor in keyof VendorFileObjects]: { type: Vendor; file: VendorFileObjects[Vendor] }
}[keyof VendorFileObjects]

type VendorUploadStatus = 'success' | 'processing' | 'failed' | 'unknown'

export interface FileUploadResponse {
  fileId: string
  displayName: string
  status: VendorUploadStatus
  originalFile?: VendorFile
}

export interface FileListResponse {
  files: { id: string; displayName: string; size?: number; status: VendorUploadStatus; originalFile: VendorFile }[]
}

// ---------------------------------------------------------------------------------------------
// Local files (the `files` table and FileStorage on disk)
// ---------------------------------------------------------------------------------------------

/** Kind of a stored file, decided from its extension. */
export const FILE_TYPE = {
  IMAGE: 'image',
  VIDEO: 'video',
  AUDIO: 'audio',
  TEXT: 'text',
  DOCUMENT: 'document',
  OTHER: 'other'
} as const

export type FileType = (typeof FILE_TYPE)[keyof typeof FILE_TYPE]

/** A file EasyIdea has copied into its own storage. */
export interface FileMetadata {
  id: string
  /** Name on disk (usually `<id><ext>`). */
  name: string
  /** The name the user knows the file by. */
  origin_name: string
  path: string
  /** Bytes. */
  size: number
  /** Extension including the dot. */
  ext: string
  type: FileType
  /** ISO timestamp. */
  created_at: string
  /** How many messages or items reference the file. */
  count: number
  /** Estimated token count, when known. */
  tokens?: number
  /** The purpose given when the file was uploaded to OpenAI. */
  purpose?: OpenAI.FilePurpose
}

export type ImageFileMetadata = FileMetadata & { type: 'image' }

export const isImageFileMetadata = (file: FileMetadata): file is ImageFileMetadata => file.type === 'image'
