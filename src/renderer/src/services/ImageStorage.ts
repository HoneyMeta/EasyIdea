import { loggerService } from '@logger'
import db from '@renderer/databases'
import { convertToBase64 } from '@renderer/utils'

const log = loggerService.withContext('ImageStorage')

/**
 * Small images kept in the Dexie `settings` table under `image://<key>`: the user avatar (an emoji
 * or an image) and custom provider logos. Files are stored as base64 data URLs.
 */
const rowId = (key: string) => `image://${key}`

const ImageStorage = {
  /** Saves an emoji or other string as it is, or a file as base64. Failures are logged, not thrown. */
  async set(key: string, value: File | string): Promise<void> {
    const id = rowId(key)
    try {
      const stored = typeof value === 'string' ? value : await convertToBase64(value)
      if (typeof stored !== 'string') return
      const existing = await db.settings.get(id)
      if (existing) void db.settings.update(id, { value: stored })
      else await db.settings.add({ id, value: stored })
    } catch (error) {
      log.error('Error storing the image', error as Error)
    }
  },

  /** The stored image (or emoji) under `key`, undefined when there is none. */
  async get(key: string): Promise<string> {
    const row = await db.settings.get(rowId(key))
    return row?.value
  },

  /** Deletes the image under `key`; failures are logged and thrown. */
  async remove(key: string): Promise<void> {
    const id = rowId(key)
    try {
      const existing = await db.settings.get(id)
      if (existing) await db.settings.delete(id)
    } catch (error) {
      log.error('Error removing the image', error as Error)
      throw error
    }
  }
}

export default ImageStorage
