import fs from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { renameWithRetry } from '@main/utils/renameWithRetry'
import type * as auth from '@modelcontextprotocol/sdk/shared/auth'
import * as z from 'zod'

const log = loggerService.withContext('MCP:OAuth')

/**
 * What is remembered about one OAuth-protected MCP server. Stored as pretty-printed JSON in
 * `<configDir>/<serverUrlHash>_oauth.json`; the field names are stored data and must not change.
 */
export type OAuthRecord = {
  clientInfo?: auth.OAuthClientInformation
  tokens?: auth.OAuthTokens
  codeVerifier?: string
  lastUpdated: number
}

const recordShape = z.object({
  clientInfo: z.unknown().optional(),
  tokens: z.unknown().optional(),
  codeVerifier: z.string().optional(),
  lastUpdated: z.number()
})

const isMissingFile = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

/** Logs the problem and returns the error to throw, e.g. "Failed to read OAuth storage: <reason>". */
function storageError(action: 'read' | 'write' | 'clear', error: unknown): Error {
  log.error(`Could not ${action} the OAuth credential file`, error as Error)
  const reason = error instanceof Error ? error.message : String(error)
  return new Error(`Failed to ${action} OAuth storage: ${reason}`)
}

/** The credential file of one server, with its last known contents kept in memory. */
export class JsonFileStorage {
  readonly file: string
  private current: OAuthRecord | null = null

  constructor(serverUrlHash: string, configDir: string) {
    this.file = path.join(configDir, `${serverUrlHash}_oauth.json`)
  }

  async read<K extends keyof OAuthRecord>(field: K): Promise<OAuthRecord[K]> {
    return (await this.load())[field]
  }

  /** Merges `change` into the record and writes it out. */
  async write(change: Partial<OAuthRecord>): Promise<void> {
    await this.persist({ ...(await this.load()), ...change })
  }

  /** Forgets everything about this server (the file is removed; a missing file is fine). */
  async clear(): Promise<void> {
    await fs.unlink(this.file).catch((error) => {
      if (!isMissingFile(error)) throw storageError('clear', error)
    })
    this.current = null
  }

  private async load(): Promise<OAuthRecord> {
    if (this.current) return this.current
    let text: string
    try {
      text = await fs.readFile(this.file, 'utf-8')
    } catch (error) {
      if (!isMissingFile(error)) throw storageError('read', error)
      // First contact with this server: start an empty record on disk.
      const empty: OAuthRecord = { lastUpdated: Date.now() }
      await this.persist(empty)
      return empty
    }
    try {
      this.current = recordShape.parse(JSON.parse(text)) as OAuthRecord
    } catch (error) {
      throw storageError('read', error)
    }
    return this.current
  }

  /** Writes through a temporary file and a rename, so a crash never leaves half a record behind. */
  private async persist(record: OAuthRecord): Promise<void> {
    record.lastUpdated = Date.now()
    const partial = `${this.file}.tmp`
    try {
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(partial, JSON.stringify(record, null, 2))
      await renameWithRetry(partial, this.file)
    } catch (error) {
      throw storageError('write', error)
    }
    this.current = record
  }
}
