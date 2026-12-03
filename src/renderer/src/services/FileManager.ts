/**
 * Chat attachments in the app's file store. Each stored file has a record in the Dexie `files`
 * table whose `count` says how many messages use it; the file itself is kept as
 * `<filesPath>/<id><ext>` until the last message using it is deleted.
 */
import { loggerService } from '@logger'
import db from '@renderer/databases'
import i18n from '@renderer/i18n'
import store from '@renderer/store'
import type { FileMetadata } from '@renderer/types'
import { getFileDirectory } from '@renderer/utils'
import dayjs from 'dayjs'

const log = loggerService.withContext('FileManager')

/** Scripts that would run when opened; their folder is opened instead. */
const RUNNABLE_EXTENSIONS = new Set(['.sh', '.bat', '.cmd', '.ps1', '.vbs', '.reg'])

const storedName = (file: Pick<FileMetadata, 'id' | 'ext'>) => `${file.id}${file.ext}`

/** Counts one more user of a stored file, or records it when it is new. Resolves the record. */
async function keepRecord(file: FileMetadata): Promise<FileMetadata> {
  const existing = await db.files.get(file.id)
  if (!existing) {
    await db.files.add(file)
    return file
  }
  await db.files.update(existing.id, { ...existing, count: existing.count + 1 })
  return existing
}

const FileManager = {
  /** Copies the files into the file store (see `window.api.file.upload`) and records them. */
  uploadFiles(files: FileMetadata[]): Promise<FileMetadata[]> {
    return Promise.all(
      files.map(async (file) => {
        log.info(`Uploading file: ${JSON.stringify(file)}`)
        const stored = await window.api.file.upload(file)
        log.info('Uploaded file:', stored)
        return keepRecord(stored)
      })
    )
  },

  /**
   * One message stops using the file: the record's count goes down, and when it was the last user
   * (or `force` is set) the record and the stored file are deleted.
   */
  async deleteFile(id: string, force: boolean = false): Promise<void> {
    const record = await db.files.get(id)
    // the record is read with its current place in the store, which is also what an update keeps
    const file = record && { ...record, path: FileManager.getFilePath(record) }
    log.info('Deleting file:', file)
    if (!file) return

    if (!force && file.count > 1) {
      await db.files.update(id, { ...file, count: file.count - 1 })
      return
    }

    await db.files.delete(id)
    try {
      await window.api.file.delete(storedName(file))
    } catch (error) {
      log.error('Failed to delete file:', error as Error)
    }
  },

  async deleteFiles(files: FileMetadata[]): Promise<void> {
    await Promise.all(files.map((file) => FileManager.deleteFile(file.id)))
  },

  /** Where the file store keeps `file`. */
  getFilePath(file: FileMetadata): string {
    return `${store.getState().runtime.filesPath}/${storedName(file)}`
  },

  /** The path to open for a file outside the store: its folder when the file is a script. */
  getSafePath(file: FileMetadata): string {
    return RUNNABLE_EXTENSIONS.has(file.ext) ? getFileDirectory(file.path) : file.path
  },

  /** The name shown for an attachment; pasted text and images get a dated label. */
  formatFileName(file: FileMetadata): string {
    const name = file?.origin_name
    if (!name) return ''
    const pastedText = name.includes('pasted_text')
    const pastedImage = !pastedText && name.startsWith('temp_file') && name.includes('image')
    if (!pastedText && !pastedImage) return name

    const label = pastedText ? i18n.t('message.attachments.pasted_text') : i18n.t('message.attachments.pasted_image')
    return `${dayjs(file.created_at).format('YYYY-MM-DD')} ${label}${file.ext}`
  }
}

export default FileManager
