/**
 * Message parts for attached files: either a native file part (PDFs and images the model reads
 * itself, possibly uploaded first) or the file's text. Files are read through the preload bridge.
 */
import type OpenAI from '@easyidea/openai'
import { loggerService } from '@logger'
import { getProviderByModel } from '@renderer/services/AssistantService'
import type { FileMetadata, Model } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { FileMessageBlock } from '@renderer/types/newMessage'
import type { FilePart, TextPart } from 'ai'

import { getAiSdkProviderId } from '../provider/factory'
import { GEMINI_FAMILY, inlineSizeLimit, readsImages, readsPdfs, takesUploads } from './fileSupport'

const log = loggerService.withContext('fileParts')

/** Name of the file on disk, under the app's file store. */
const storedName = (file: FileMetadata) => file.id + file.ext

/**
 * The file as a text part ("<name>\n<content>"): text files as they are, documents through text
 * extraction. Other kinds, or a file that cannot be read, give null.
 */
export async function convertFileBlockToTextPart(block: FileMessageBlock): Promise<TextPart | null> {
  const { file } = block
  const extract = file.type === FILE_TYPE.DOCUMENT
  if (file.type !== FILE_TYPE.TEXT && !extract) return null
  try {
    // documents (PDF, Word, ...) go through text extraction
    const content = extract
      ? await window.api.file.read(storedName(file), true)
      : await window.api.file.read(storedName(file))
    return { type: 'text', text: `${file.origin_name}\n${content.trim()}` }
  } catch (error) {
    log.warn(`Could not read ${file.origin_name} as text`, error as Error)
    return null
  }
}

/**
 * Gemini File API. The upload (or the check that the file is there already) is made, but the AI SDK
 * file part cannot point at the uploaded file yet, so the caller falls back to the text.
 */
async function uploadForGemini(file: FileMetadata, model: Model): Promise<null> {
  try {
    const provider = getProviderByModel(model)
    const known = await window.api.fileService.retrieve(provider, file.id)
    if (known.status === 'success' && known.originalFile?.file) {
      log.info(`${file.origin_name} is on the Gemini File API already`, { uri: (known.originalFile.file as any).uri })
      return null
    }
    const uploaded = await window.api.fileService.upload(provider, file)
    if (uploaded.originalFile?.file) {
      log.info(`${file.origin_name} uploaded to the Gemini File API`, { uri: (uploaded.originalFile.file as any).uri })
    }
  } catch (error) {
    log.error(`Uploading ${file.origin_name} to Gemini failed`, error as Error)
  }
  return null
}

/**
 * OpenAI-style file upload; the part refers to the file as `fileid://<id>`. DashScope long-document
 * models need the purpose 'file-extract'. A known file uploaded for another purpose gives null.
 */
async function uploadForOpenAi(original: FileMetadata, model: Model): Promise<FilePart | null> {
  const provider = getProviderByModel(model)
  const longDocument = ['qwen-long', 'qwen-doc'].some((name) => model.name.includes(name))
  // not an OpenAI purpose, but the API accepts it
  const file = longDocument ? { ...original, purpose: 'file-extract' as OpenAI.FilePurpose } : original
  const byId = (remote: OpenAI.Files.FileObject, filename: string): FilePart => ({
    type: 'file',
    filename,
    mediaType: '',
    data: `fileid://${remote.id}`
  })

  try {
    const known = await window.api.fileService.retrieve(provider, file.id)
    if (known.status === 'success' && known.originalFile?.file) {
      const remote = known.originalFile.file as OpenAI.Files.FileObject
      if (remote.purpose !== file.purpose) {
        log.warn(`${file.origin_name} was uploaded for "${remote.purpose}", not "${file.purpose}"`)
        throw new Error('File purpose mismatch')
      }
      return byId(remote, file.origin_name)
    }
  } catch (error) {
    log.error(`Looking up ${file.origin_name} failed`, error as Error)
    return null
  }

  try {
    const uploaded = await window.api.fileService.upload(provider, file)
    if (uploaded.originalFile?.file) {
      const remote = uploaded.originalFile.file as OpenAI.Files.FileObject
      log.info(`${file.origin_name} uploaded`)
      return byId(remote, remote.filename)
    }
  } catch (error) {
    log.error(`Uploading ${file.origin_name} failed`, error as Error)
  }
  return null
}

/** Upload for files over the inline limit, by provider family; null when there is no upload route. */
async function uploadLargeFile(file: FileMetadata, model: Model): Promise<FilePart | null> {
  const provider = getProviderByModel(model)
  const sdkId = getAiSdkProviderId(provider)
  if (GEMINI_FAMILY.includes(sdkId)) return uploadForGemini(file, model)
  if (provider.type === 'openai') return uploadForOpenAi(file, model)
  return null
}

/** A PDF as a file part: inline, or uploaded when it is over the limit and the model allows uploads. */
async function pdfPart(file: FileMetadata, model: Model, limit: number): Promise<FilePart | null> {
  if (file.size > limit) {
    if (!takesUploads(model)) {
      log.warn(`${file.origin_name} is larger than the model takes (${file.size} > ${limit})`)
      return null
    }
    const uploaded = await uploadLargeFile(file, model)
    if (!uploaded) log.warn(`${file.origin_name} could not be uploaded; its text is sent instead`)
    return uploaded
  }
  const encoded = await window.api.file.base64File(storedName(file))
  return { type: 'file', data: encoded.data, mediaType: encoded.mime, filename: file.origin_name }
}

/** An image as a file part; Anthropic wants 'image/jpeg' where the file says 'image/jpg'. */
async function imagePart(file: FileMetadata, model: Model, limit: number): Promise<FilePart | null> {
  if (file.size > limit) {
    log.warn(`${file.origin_name} is larger than the model takes (${file.size} > ${limit})`)
    return null
  }
  const encoded = await window.api.file.base64Image(storedName(file))
  const forAnthropic = getAiSdkProviderId(getProviderByModel(model)) === 'anthropic'
  const mediaType = forAnthropic && encoded.mime === 'image/jpg' ? 'image/jpeg' : encoded.mime
  return { type: 'file', data: encoded.base64, mediaType, filename: file.origin_name }
}

/**
 * The file as a native file part when the model reads that kind (PDFs, images); null means "send its
 * text instead" (other documents, unsupported kinds, files that are too large or fail to load).
 */
export async function convertFileBlockToFilePart(block: FileMessageBlock, model: Model): Promise<FilePart | null> {
  const { file } = block
  const limit = inlineSizeLimit(model, file.type)
  try {
    if (file.type === FILE_TYPE.DOCUMENT && file.ext === '.pdf' && readsPdfs(model)) {
      return await pdfPart(file, model, limit)
    }
    if (file.type === FILE_TYPE.IMAGE && readsImages(model)) return await imagePart(file, model, limit)
  } catch (error) {
    log.warn(`Could not attach ${file.origin_name} as a file`, error as Error)
  }
  return null
}
