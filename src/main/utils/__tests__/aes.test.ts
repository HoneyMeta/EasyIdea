import { describe, expect, it } from 'vitest'

import { decrypt, encrypt } from '../aes'

const KEY = 'k'.repeat(32) // aes-256 wants exactly 32 key bytes
const IV = '00112233445566778899aabbccddeeff' // 16 bytes as hex

const roundTrip = (plain: string) => decrypt(encrypt(plain, KEY, IV).encryptedData, IV, KEY)

describe('aes', () => {
  it('returns hex ciphertext and echoes the IV', () => {
    const sealed = encrypt('hello world', KEY, IV)
    expect(sealed.iv).toBe(IV)
    expect(sealed.encryptedData).toMatch(/^[0-9a-f]+$/)
    expect(sealed.encryptedData).not.toContain('hello')
  })

  it.each([
    ['plain ASCII', 'hello world'],
    ['CJK and emoji', '科研助手 ✨🚀'],
    ['an empty string', ''],
    ['a long string', 'x'.repeat(100_000)]
  ])('round-trips %s', (_label, plain) => {
    expect(roundTrip(plain)).toBe(plain)
  })

  it('refuses to open data with the wrong key or IV', () => {
    const { encryptedData } = encrypt('secret', KEY, IV)
    expect(() => decrypt(encryptedData, IV, 'z'.repeat(32))).toThrow()
    expect(() => decrypt(encryptedData, 'ffeeddccbbaa99887766554433221100', KEY)).toThrow()
  })

  it('rejects keys and IVs of the wrong length', () => {
    expect(() => encrypt('x', 'too-short', IV)).toThrow()
    expect(() => encrypt('x', KEY, 'abcd')).toThrow()
  })

  it('throws on ciphertext that is not valid hex blocks', () => {
    expect(() => decrypt('zz-not-hex', IV, KEY)).toThrow()
  })

  it('throws when given null instead of text', () => {
    // @ts-expect-error runtime guard
    expect(() => encrypt(null, KEY, IV)).toThrow()
    // @ts-expect-error runtime guard
    expect(() => decrypt(null, IV, KEY)).toThrow()
  })
})
