import { describe, expect, it } from 'vitest'

import { decodeDataUrlToBytes, isValidPngBytes } from '../datahubImageExport'

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

describe('datahubImageExport', () => {
  it('decodes base64 PNG data URLs', () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const bytes = decodeDataUrlToBytes(dataUrl)

    expect(Array.from(bytes)).toEqual(PNG_SIGNATURE)
    expect(isValidPngBytes(bytes)).toBe(true)
  })

  it('decodes percent-encoded PNG data URLs', () => {
    const dataUrl = 'data:image/png,%89PNG%0D%0A%1A%0A'
    const bytes = decodeDataUrlToBytes(dataUrl)

    expect(Array.from(bytes)).toEqual(PNG_SIGNATURE)
    expect(isValidPngBytes(bytes)).toBe(true)
  })

  it('rejects invalid PNG signatures', () => {
    expect(isValidPngBytes(new Uint8Array([1, 2, 3, 4]))).toBe(false)
  })
})
