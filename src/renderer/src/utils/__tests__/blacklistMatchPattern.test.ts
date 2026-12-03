import { describe, expect, it } from 'vitest'

import { mapRegexToPatterns } from '../blacklistMatchPattern'

describe('domains from blacklist entries', () => {
  it('pulls domains out of regex rules and urls, deduplicated', () => {
    expect(
      mapRegexToPatterns([
        '/example\\.com/',
        '/(?:www\\.)?sub\\.example\\.co\\.uk/',
        '/api\\.service\\.io/',
        'https://baidu.com'
      ])
    ).toEqual(['example.com', 'sub.example.co.uk', 'api.service.io', 'baidu.com'])
    expect(mapRegexToPatterns(['/example\\.com/', '/(example\\.com|test\\.org)/'])).toEqual(['example.com', 'test.org'])
  })

  it('keeps plain entries and skips empty ones and regexes without a domain', () => {
    expect(mapRegexToPatterns(['', 'Plain-Domain.com', '/^https?:\\/\\/[^/]+$/'])).toEqual(['plain-domain.com'])
  })
})
