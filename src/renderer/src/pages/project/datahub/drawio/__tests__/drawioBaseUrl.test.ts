import { describe, expect, it } from 'vitest'

import { buildDrawioBaseUrl, resolveDrawioLanguage } from '../drawioBaseUrl'

describe('resolveDrawioLanguage', () => {
  it('maps app languages to drawio lang codes', () => {
    expect(resolveDrawioLanguage('zh-CN')).toBe('zh')
    expect(resolveDrawioLanguage('zh')).toBe('zh')
    expect(resolveDrawioLanguage('zh-TW')).toBe('zh-tw')
    expect(resolveDrawioLanguage('zh-Hant-HK')).toBe('zh-tw')
    expect(resolveDrawioLanguage('en-US')).toBe('en')
    expect(resolveDrawioLanguage('ja-JP')).toBe('ja')
  })

  it('falls back to en for empty input', () => {
    expect(resolveDrawioLanguage(undefined)).toBe('en')
    expect(resolveDrawioLanguage('')).toBe('en')
  })
})

describe('buildDrawioBaseUrl', () => {
  it('serves draw.io from the dev server origin', () => {
    expect(
      buildDrawioBaseUrl({
        isElectron: true,
        origin: 'http://127.0.0.1:5590',
        href: 'http://127.0.0.1:5590/#/project/p/datahub'
      })
    ).toBe('http://127.0.0.1:5590/drawio/index.html')
  })

  it('resolves next to index.html when the installed app loads the renderer from file://', () => {
    const baseUrl = buildDrawioBaseUrl({
      isElectron: true,
      origin: 'file://',
      href: 'file:///C:/Program%20Files/EasyIdea/resources/app.asar/out/renderer/index.html#/project/p/datahub/i/editor'
    })
    expect(baseUrl.split('?')[0]).toBe(
      'file:///C:/Program%20Files/EasyIdea/resources/app.asar/out/renderer/drawio/index.html'
    )
    // the frame's messages carry the origin "null"; react-drawio only takes messages whose origin is in baseUrl
    expect(baseUrl.includes('null')).toBe(true)
  })

  it('prefers the override and falls back to the public embed outside Electron', () => {
    expect(buildDrawioBaseUrl({ override: 'https://drawio.example/', isElectron: true, origin: 'file://' })).toBe(
      'https://drawio.example/'
    )
    expect(buildDrawioBaseUrl({ isElectron: false, origin: 'http://localhost' })).toBe('https://embed.diagrams.net')
  })
})
