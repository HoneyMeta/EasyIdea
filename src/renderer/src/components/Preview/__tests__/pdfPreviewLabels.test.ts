/**
 * The PDF preview's own button labels (AI 修改批注, 加入批注, 加入 Chat, 独立窗口打开) used to be
 * hard-coded Chinese defaults, so the writing page showed them in the English UI too. They now come
 * from the `pdfPreview` locale keys unless a caller passes its own wording.
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import enUS from '../../../i18n/locales/en-US.json'
import zhCN from '../../../i18n/locales/zh-CN.json'

const source = fs.readFileSync(path.resolve(__dirname, '../EmbedPdfPreview.tsx'), 'utf8')
const KEYS = ['addToChat', 'addAnnotation', 'applyAnnotationsWithAi', 'openStandalone'] as const
const CJK = /[㐀-鿿]/

describe('the PDF preview button labels', () => {
  it('are looked up in the locales', () => {
    for (const key of KEYS) expect(source, key).toContain(`t('pdfPreview.${key}')`)
    expect(source).not.toMatch(
      /const DEFAULT_(SELECTION_ACTION_LABEL|ADD_ANNOTATION_LABEL|APPLY_ANNOTATIONS_LABEL|STANDALONE_TOOLTIP)\b/
    )
  })

  it('have English and Chinese wording', () => {
    for (const key of KEYS) {
      const english = (enUS.pdfPreview as Record<string, string>)[key]
      const chinese = (zhCN.pdfPreview as Record<string, string>)[key]
      expect(english, key).toBeTruthy()
      expect(english, key).not.toMatch(CJK)
      expect(chinese, key).toMatch(CJK)
    }
    expect((zhCN.pdfPreview as Record<string, string>).applyAnnotationsWithAi).toBe('AI修改批注')
  })
})
