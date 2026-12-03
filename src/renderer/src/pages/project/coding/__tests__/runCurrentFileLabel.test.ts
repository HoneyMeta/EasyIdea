/**
 * The coding page's run button named the "run current file" runner in Chinese in every UI language
 * ("运行当前文件 (.py)"). It now uses the coding.runCurrentFile locale key.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import enUS from '../../../../i18n/locales/en-US.json'
import zhCN from '../../../../i18n/locales/zh-CN.json'

const source = fs.readFileSync(path.resolve(__dirname, '../CodingPage.tsx'), 'utf8')

describe('the run button label for the current file', () => {
  it('comes from the locales', () => {
    expect(source).toContain("t('coding.runCurrentFile', { extension })")
    expect(source).not.toContain('运行当前文件 (.')
  })

  it('reads in the UI language', () => {
    expect(enUS.coding.runCurrentFile).toBe('Run current file (.{{extension}})')
    expect(zhCN.coding.runCurrentFile).toBe('运行当前文件 (.{{extension}})')
  })
})
