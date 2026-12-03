import { gunzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { compress, decompress } from '../zip'

describe('gzip helpers', () => {
  it('produces real gzip data that decompress turns back into the text', async () => {
    const text = JSON.stringify({ topic: 'notes', ids: [3, 1, 2] })
    const packed = await compress(text)

    expect(Buffer.isBuffer(packed)).toBe(true)
    expect(gunzipSync(packed).toString('utf-8')).toBe(text)
    expect(await decompress(packed)).toBe(text)
  })

  it('handles the empty string', async () => {
    expect(await decompress(await compress(''))).toBe('')
  })

  it('shrinks repetitive input', async () => {
    const text = 'ab'.repeat(50_000)
    const packed = await compress(text)
    expect(packed.length).toBeLessThan(text.length / 10)
    expect(await decompress(packed)).toBe(text)
  })

  it('rejects data that is not gzip', async () => {
    await expect(decompress(Buffer.from('plain text, not gzip'))).rejects.toThrow()
  })

  it('rejects inputs of the wrong type', async () => {
    for (const bad of [null, undefined, 42]) {
      // @ts-expect-error runtime guard
      await expect(compress(bad)).rejects.toThrow()
    }
    for (const bad of [null, undefined, 'a string']) {
      // @ts-expect-error runtime guard
      await expect(decompress(bad)).rejects.toThrow()
    }
  })
})
