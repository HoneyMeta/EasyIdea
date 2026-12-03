import type { UpdateInfo } from 'builder-util-runtime'
import { describe, expect, it } from 'vitest'

import { hasLanguageSections, localizeUpdateInfo, pickLanguageSection } from '../releaseNotes'

const bilingual = [
  '<!--LANG:en-->',
  'New Features:',
  '- Feature A',
  '<!--LANG:zh-CN-->',
  '新功能：',
  '- 功能 A',
  '<!--LANG:END-->'
].join('\n')

const lang = (value: string) => () => value

const info = (releaseNotes: UpdateInfo['releaseNotes']): UpdateInfo =>
  ({ version: '2.0.0', files: [], path: '', sha512: '', releaseDate: '2026-01-01', releaseNotes }) as UpdateInfo

describe('pickLanguageSection', () => {
  it('gives zh-CN users the Chinese part only', () => {
    const text = pickLanguageSection(bilingual, lang('zh-CN'))
    expect(text).toBe('新功能：\n- 功能 A')
  })

  it('gives everyone else the English part only', () => {
    const text = pickLanguageSection(bilingual, lang('en-US'))
    expect(text).toBe('New Features:\n- Feature A')
  })

  it('leaves text without markers as it is', () => {
    expect(pickLanguageSection('Plain notes', lang('zh-CN'))).toBe('Plain notes')
    expect(pickLanguageSection('', lang('en-US'))).toBe('')
  })

  it('strips markers it cannot pair up', () => {
    const text = pickLanguageSection('<!--LANG:en-->English only', lang('zh-CN'))
    expect(text).toBe('English only')
  })

  it('returns the input unchanged when the language cannot be read', () => {
    const broken = () => {
      throw new Error('config unavailable')
    }
    expect(pickLanguageSection(bilingual, broken)).toBe(bilingual)
  })
})

describe('hasLanguageSections', () => {
  it('detects the English opening marker', () => {
    expect(hasLanguageSections('<!--LANG:en-->x')).toBe(true)
    expect(hasLanguageSections('no markers here')).toBe(false)
  })
})

describe('localizeUpdateInfo', () => {
  it('localizes string notes', () => {
    const result = localizeUpdateInfo(info('<!--LANG:en-->Hi<!--LANG:zh-CN-->你好<!--LANG:END-->'), lang('zh-CN'))
    expect(result.releaseNotes).toBe('你好')
  })

  it('keeps notes without markers and does not mutate the input', () => {
    const original = info('Simple release notes')
    const result = localizeUpdateInfo(original, lang('zh-CN'))
    expect(result.releaseNotes).toBe('Simple release notes')
    expect(result).not.toBe(original)
  })

  it('handles per-version note lists', () => {
    const list = [
      { version: '1.0.0', note: 'Note 1' },
      { version: '1.0.1', note: '<!--LANG:en-->EN<!--LANG:zh-CN-->中<!--LANG:END-->' }
    ]
    const result = localizeUpdateInfo(info(list), lang('en-US'))
    expect(result.releaseNotes).toEqual([
      { version: '1.0.0', note: 'Note 1' },
      { version: '1.0.1', note: 'EN' }
    ])
  })

  it('keeps null notes', () => {
    expect(localizeUpdateInfo(info(null), lang('en-US')).releaseNotes).toBeNull()
  })
})
