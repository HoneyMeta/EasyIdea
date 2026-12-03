import { rename } from 'node:fs/promises'

import { loggerService } from '@logger'

const log = loggerService.withContext('Utils:Rename')

/** Errors Windows reports for a rename while another program (virus scanner, indexer) has the file open. */
const TRANSIENT_ERRORS = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Wait before the 2nd, 3rd, ... try; once the list runs out the last error is thrown. */
const RETRY_DELAYS_MS = [20, 50, 100, 200]

/**
 * fs.promises.rename that tries again a few times (under half a second in all) while the rename
 * fails with EPERM, EACCES or EBUSY: Windows reports these when a scanner or the search indexer
 * has just opened a freshly written file or folder. Any other error, or a transient one that
 * outlasts the retries, is thrown unchanged.
 */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (!code || !TRANSIENT_ERRORS.has(code) || attempt >= RETRY_DELAYS_MS.length) throw error
      log.debug(`rename failed with ${code}, trying again`, { from, to, attempt: attempt + 1 })
      await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
    }
  }
}
