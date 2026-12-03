import { describe, expect, it } from 'vitest'

import { defaultAppHeaders, getTrailingApiVersion, parseDataUrl, withoutTrailingApiVersion } from '../utils'

describe('parseDataUrl', () => {
  it.each([
    ['data:image/png;base64,iVBORw0KGgo=', { mediaType: 'image/png', isBase64: true, data: 'iVBORw0KGgo=' }],
    ['data:image/jpeg;name=foo;base64,/9j/4AAQ', { mediaType: 'image/jpeg', isBase64: true, data: '/9j/4AAQ' }],
    ['data:text/plain,Hello%20World', { mediaType: 'text/plain', isBase64: false, data: 'Hello%20World' }],
    ['data:;base64,SGVsbG8=', { mediaType: undefined, isBase64: true, data: 'SGVsbG8=' }],
    ['data:,plain', { mediaType: undefined, isBase64: false, data: 'plain' }],
    ['data:image/svg+xml;base64,PHN2Zz4=', { mediaType: 'image/svg+xml', isBase64: true, data: 'PHN2Zz4=' }],
    // Only the first comma separates header and data.
    ['data:application/json,{"a":1,"b":2}', { mediaType: 'application/json', isBase64: false, data: '{"a":1,"b":2}' }]
  ])('splits %s', (url, parts) => {
    expect(parseDataUrl(url)).toEqual(parts)
  })

  it.each(['', 'https://example.com/a.png', 'data:image/png;base64', 'DATA:image/png;base64,AAAA'])(
    'rejects %j',
    (url) => {
      expect(parseDataUrl(url)).toBeNull()
    }
  )

  it('returns the payload of a large image untouched', () => {
    const payload = 'Q'.repeat(2 * 1024 * 1024)
    const parts = parseDataUrl(`data:image/webp;base64,${payload}`)
    expect(parts?.mediaType).toBe('image/webp')
    expect(parts?.data.length).toBe(payload.length)
  })
})

describe('trailing API versions', () => {
  it.each([
    ['https://api.example.com/v1', 'v1', 'https://api.example.com'],
    ['https://api.example.com/v2beta/', 'v2beta', 'https://api.example.com'],
    ['https://api.example.com/V3ALPHA', 'V3ALPHA', 'https://api.example.com'],
    [
      'https://gateway.ai.cloudflare.com/v1/acct/google/v1beta',
      'v1beta',
      'https://gateway.ai.cloudflare.com/v1/acct/google'
    ],
    ['https://api.example.com/v1/chat', undefined, 'https://api.example.com/v1/chat'],
    ['https://api.example.com', undefined, 'https://api.example.com'],
    ['https://api.example.com/v1gamma', undefined, 'https://api.example.com/v1gamma'],
    ['', undefined, '']
  ])('%j', (url, version, stripped) => {
    expect(getTrailingApiVersion(url)).toBe(version)
    expect(withoutTrailingApiVersion(url)).toBe(stripped)
  })
})

describe('defaultAppHeaders', () => {
  it('identifies EasyIdea and returns a fresh object each time', () => {
    const first = defaultAppHeaders()
    expect(first).toEqual({ 'HTTP-Referer': 'https://officialsite.honeymeta.com', 'X-Title': 'EasyIdea' })
    first['X-Title'] = 'changed'
    expect(defaultAppHeaders()['X-Title']).toBe('EasyIdea')
  })
})
