import { afterEach, describe, expect, it, vi } from 'vitest'

const language = vi.hoisted(() => ({ current: 'en-US' }))

vi.mock('@main/services/ConfigManager', () => ({ configManager: { getLanguage: () => language.current } }))

import { t } from '../locales'

describe('main-process t()', () => {
  afterEach(() => {
    language.current = 'en-US'
  })

  it('looks a key up in the current language and falls back to English', () => {
    expect(t('update.later')).toBe('Later')
    language.current = 'zh-CN'
    expect(t('update.later')).toBe('稍后')
    language.current = 'fr-FR'
    expect(t('update.later')).toBe('Later')
    expect(t('no.such.key')).toBe('no.such.key')
  })

  it('fills {{name}} placeholders and leaves the ones without a value', () => {
    expect(t('writing.compileDiagnostics.missingFile.message', { file: 'ctex.sty' })).toBe(
      'The compile log shows a missing file: ctex.sty. This usually means its package is not installed, or installing it failed.'
    )
    expect(t('writing.compileDiagnostics.compileTimeout.message', { seconds: 120 })).toBe(
      'Compiling timed out after 120 seconds and was stopped.'
    )
    expect(t('writing.compileDiagnostics.missingFile.message')).toContain('{{file}}')
  })
})
