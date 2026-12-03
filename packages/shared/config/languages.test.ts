import { describe, expect, it } from 'vitest'

import { normalizeLanguage, resolveSystemLanguage } from './languages'

describe('normalizeLanguage', () => {
  it('maps simplified chinese system locale variants to zh-CN', () => {
    expect(normalizeLanguage('zh-Hans-CN')).toBe('zh-CN')
    expect(normalizeLanguage('zh_CN')).toBe('zh-CN')
    expect(normalizeLanguage('zh-CN')).toBe('zh-CN')
  })

  it('maps english locale variants to supported app locales', () => {
    expect(normalizeLanguage('en')).toBe('en-US')
    expect(normalizeLanguage('en-GB')).toBe('en-US')
  })

  it('falls back to the app default language for unsupported locales', () => {
    expect(normalizeLanguage('fr-FR')).toBe('en-US')
    expect(normalizeLanguage(undefined)).toBe('en-US')
  })

  it('prefers preferred system languages over Electron app locale on macOS', () => {
    expect(
      resolveSystemLanguage({
        locale: 'en-US',
        preferredLanguages: ['zh-Hans-CN'],
        preferPreferredLanguagesFirst: true
      })
    ).toBe('zh-CN')
    expect(
      resolveSystemLanguage({
        locale: 'zh-CN',
        preferredLanguages: ['en-US', 'zh-CN'],
        preferPreferredLanguagesFirst: true
      })
    ).toBe('en-US')
  })

  it('keeps Electron locale priority on Windows and other platforms', () => {
    expect(
      resolveSystemLanguage({
        locale: 'en-US',
        preferredLanguages: ['zh-Hans-CN'],
        preferPreferredLanguagesFirst: false
      })
    ).toBe('en-US')
    expect(
      resolveSystemLanguage({
        locale: 'de-DE',
        preferredLanguages: ['en-US'],
        preferPreferredLanguagesFirst: false
      })
    ).toBe('en-US')
  })

  it('falls back correctly when the higher-priority language candidates are unsupported', () => {
    expect(
      resolveSystemLanguage({
        locale: 'fr-FR',
        preferredLanguages: ['zh-Hans-CN', 'en-US'],
        preferPreferredLanguagesFirst: true
      })
    ).toBe('zh-CN')
    expect(
      resolveSystemLanguage({
        locale: 'ko-KR',
        preferredLanguages: ['de-DE', 'fr-FR'],
        preferPreferredLanguagesFirst: false
      })
    ).toBe('en-US')
    expect(resolveSystemLanguage({ locale: undefined, preferredLanguages: ['de-DE', 'en-GB'] })).toBe('en-US')
  })
})
