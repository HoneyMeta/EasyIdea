import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'

import { loggerService } from '@logger'

const logger = loggerService.withContext('Utils:Zip')

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)

/** Runs a zlib step; failures are logged here and still reach the caller. */
async function logFailure<T>(what: string, step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (error) {
    logger.error(`${what} failed:`, error as Error)
    throw error
  }
}

/** gzip a UTF-8 string. */
export function compress(str: string): Promise<Buffer> {
  return logFailure('Compression', () => gzipAsync(Buffer.from(str, 'utf-8')))
}

/** Inflate a gzip buffer back into its UTF-8 string. */
export function decompress(compressedBuffer: Buffer): Promise<string> {
  return logFailure('Decompression', async () => (await gunzipAsync(compressedBuffer)).toString('utf-8'))
}
