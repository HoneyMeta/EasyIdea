import { loggerService } from '@logger'
import type { FileMetadata } from '@renderer/types'
import { getFileExtension, isSupportedFile } from '@renderer/utils'

const log = loggerService.withContext('PasteService')

/** Where pasted content goes: the chat input and its attachment list. */
export interface PasteTarget {
  /** File extensions accepted as attachments, with the dot. */
  accepts: string[]
  addFiles: (update: (files: FileMetadata[]) => FileMetadata[]) => void
  /** Text longer than `longTextThreshold` characters becomes a text file attachment. */
  longTextAsFile: boolean
  longTextThreshold: number
  /** Runs after a long text was turned into an attachment. */
  afterLongText: () => void
  translate: (key: string) => string
}

/**
 * Handles a paste into the chat input. Plain text is left to the input unless it is long enough to
 * become a file; files and images on the clipboard are attached. Resolves true when the paste was
 * taken over (the input's own paste is then prevented).
 */
export async function handleChatPaste(event: ClipboardEvent, target: PasteTarget): Promise<boolean> {
  try {
    const text = event.clipboardData?.getData('text')
    if (text) return await pasteText(event, text, target)

    const files = event.clipboardData?.files
    if (!files || files.length === 0) return false
    event.preventDefault()
    await attachFiles([...files], target)
    return true
  } catch (error) {
    log.error('handlePaste error:', error as Error)
    return false
  }
}

async function pasteText(event: ClipboardEvent, text: string, target: PasteTarget): Promise<boolean> {
  const long = target.longTextAsFile && !!target.longTextThreshold && text.length > target.longTextThreshold
  if (!long) return false

  event.preventDefault()
  const attachment = await saveAsTempFile('pasted_text.txt', text)
  if (attachment) {
    target.addFiles((files) => [...files, attachment])
    target.afterLongText()
  }
  return true
}

/**
 * Attaches clipboard files. Files from disk are attached when their type is accepted; image data
 * without a path (a screenshot, an image copied from a page) is saved to a temporary file first,
 * and only the first such image is taken.
 */
async function attachFiles(files: File[], target: PasteTarget) {
  const accepted = new Set(target.accepts)
  const add = (file: FileMetadata) => target.addFiles((current) => [...current, file])
  const notSupported = () => window.toast.info(target.translate('chat.input.file_not_supported'))

  try {
    for (const file of files) {
      const path = window.api.file.getPathForFile(file)
      if (path) {
        if (!(await isSupportedFile(path, accepted))) {
          notSupported()
          continue
        }
        const attachment = await window.api.file.get(path)
        if (attachment) add(attachment)
        continue
      }

      if (!file.type.startsWith('image/') || !accepted.has(getFileExtension(file.name))) {
        notSupported()
        continue
      }
      const image = await saveAsTempFile(file.name, new Uint8Array(await file.arrayBuffer()))
      if (image) {
        add(image)
        break
      }
    }
  } catch (error) {
    log.error('onPaste:', error as Error)
    window.toast.error(target.translate('chat.input.file_error'))
  }
}

async function saveAsTempFile(name: string, content: string | Uint8Array) {
  const path = await window.api.file.createTempFile(name)
  await window.api.file.write(path, content)
  return window.api.file.get(path)
}
