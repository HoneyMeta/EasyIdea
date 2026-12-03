import { loggerService } from '@logger'
import type { SendMessageShortcut } from '@renderer/store/settings'
import type { FileMetadata } from '@renderer/types'

const log = loggerService.withContext('Utils:Input')

/** Metadata for dropped OS files, skipping files without a path or whose lookup fails. */
async function droppedFiles(files: FileList): Promise<FileMetadata[]> {
  const lookups = await Promise.allSettled(
    [...files].map(async (file) => {
      try {
        const path = window.api.file.getPathForFile(file)
        return path ? window.api.file.get(path) : null
      } catch (error) {
        log.error('getFilesFromDropEvent - getPathForFile error:', error as Error)
        return null
      }
    })
  )
  const found: FileMetadata[] = []
  for (const lookup of lookups) {
    if (lookup.status === 'rejected') log.error('getFilesFromDropEvent:', lookup.reason)
    else if (lookup.value !== null) found.push(lookup.value)
  }
  return found
}

/** Files dragged from the editor's file tree arrive as a `codefiles` JSON list of paths. */
function draggedCodeFiles(items: DataTransferItemList): Promise<FileMetadata[]> {
  const codeFiles = [...items].find((item) => item.type === 'codefiles')
  if (!codeFiles) return Promise.resolve([])
  return new Promise((resolve) => {
    codeFiles.getAsString(async (json) => {
      const paths: string[] = JSON.parse(json)
      const lookups = await Promise.allSettled(paths.map((path) => window.api.file.get(path)))
      resolve(
        lookups.flatMap((lookup) => (lookup.status === 'fulfilled' && lookup.value !== null ? [lookup.value!] : []))
      )
    })
  })
}

/** Files from a drop: OS files when there are any, otherwise files dragged inside the app. */
export const getFilesFromDropEvent = async (e: React.DragEvent<HTMLDivElement>): Promise<FileMetadata[]> =>
  e.dataTransfer.files.length > 0 ? droppedFiles(e.dataTransfer.files) : draggedCodeFiles(e.dataTransfer.items)

type Modifier = 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'

/** The one modifier each shortcut needs (none for plain Enter); every other modifier must be up. */
const REQUIRED_MODIFIER: Record<SendMessageShortcut, Modifier | null> = {
  Enter: null,
  'Ctrl+Enter': 'ctrlKey',
  'Command+Enter': 'metaKey',
  'Alt+Enter': 'altKey',
  'Shift+Enter': 'shiftKey'
}
const MODIFIERS: Modifier[] = ['shiftKey', 'ctrlKey', 'metaKey', 'altKey']

/** Does this key event match the configured send shortcut exactly? (The key itself is checked by the caller.) */
export const isSendMessageKeyPressed = (
  event: React.KeyboardEvent<HTMLTextAreaElement>,
  shortcut: SendMessageShortcut
) => {
  if (!(shortcut in REQUIRED_MODIFIER)) return false
  const required = REQUIRED_MODIFIER[shortcut]
  return MODIFIERS.every((modifier) => Boolean(event[modifier]) === (modifier === required))
}
