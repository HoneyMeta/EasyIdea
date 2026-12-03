/**
 * The code map status shown on the coding page (代码地图 · 未生成 and the status badges) followed no UI
 * language: it was always Chinese. The UI now shows it from the coding.codeMap.status locale keys,
 * while the AI context text keeps the Chinese wording.
 */
import type { CodeGraphStatus } from '@shared/codeGraph'
import { describe, expect, it } from 'vitest'

import enUS from '../../../../i18n/locales/en-US.json'
import zhCN from '../../../../i18n/locales/zh-CN.json'
import { getCodeGraphStatusLabel, getCodeGraphStatusText } from '../codeGraphViewHelpers'

const status = (value: CodeGraphStatus['status'], stale?: boolean) => ({ status: value, stale }) as CodeGraphStatus
const lookup =
  (table: Record<string, any>) =>
  (key: string): string =>
    key.split('.').reduce<any>((node, part) => node?.[part], table) ?? `<missing ${key}>`

const CASES: Array<[CodeGraphStatus | null, string, string, string]> = [
  [null, 'Not generated', '未生成', '未生成'],
  [status('missing'), 'Not generated', '未生成', '未生成'],
  [status('unsupported'), 'Not supported', '不支持', '不支持'],
  [status('analyzing'), 'Generating', '生成中', '生成中'],
  [status('ready'), 'Generated', '已生成', '已生成'],
  [status('ready', true), 'Needs update', '需更新', '需更新'],
  [status('stale'), 'Needs update', '需更新', '需更新'],
  [status('failed'), 'Generation failed', '生成失败', '生成失败']
]

describe('the code map status', () => {
  it.each(CASES)('%o reads %s in English and %s in Chinese', (value, english, chinese) => {
    expect(getCodeGraphStatusText(lookup(enUS), value)).toBe(english)
    expect(getCodeGraphStatusText(lookup(zhCN), value)).toBe(chinese)
  })

  it.each(CASES)('%o keeps its Chinese wording in the AI context', (value, _english, _chinese, context) => {
    expect(getCodeGraphStatusLabel(value)).toBe(context)
  })
})
