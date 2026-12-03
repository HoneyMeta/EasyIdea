import { describe, expect, it } from 'vitest'

import { resolveDocxSaveRevisionLocator } from '../docxSaveRevisionLocator'

describe('resolveDocxSaveRevisionLocator 内容锚定优先（修复 Word 批注错位/失败）', () => {
  it('前段改写导致 offset 漂移后，仍按 sourceText 定位到正确的漂移后位置（不盲信旧 range）', () => {
    // 漂移后的当前 plainText：第一段被改写成更长版本，第二段整体后移
    const drifted = '第一段已经被改写成更长的版本以模拟漂移。第二段目标文字内容。第三段结尾。'
    const sourceText = '第二段目标文字内容。'
    // 模型传入的是“读结构那一刻”的旧 range（指向漂移前的位置，现已对不上）
    const staleStart = 6
    const res = resolveDocxSaveRevisionLocator(drifted, {
      sourceText,
      start: staleStart,
      end: staleStart + sourceText.length
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(drifted.slice(res.range.start, res.range.end)).toBe(sourceText)
      expect(res.range.start).toBe(drifted.indexOf(sourceText))
    }
  })

  it('sourceText 唯一命中：直接采纳，locatorSource 为 sourceText 系', () => {
    const text = '开头部分。要替换的句子在这里。结尾部分。'
    const res = resolveDocxSaveRevisionLocator(text, { sourceText: '要替换的句子在这里。' })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(text.slice(res.range.start, res.range.end)).toBe('要替换的句子在这里。')
      expect(res.locatorSource).toContain('sourceText')
    }
  })

  it('sourceText 多处匹配 + range 提示 → 就近择优，落到提示最近的那一处', () => {
    const text = '前缀重复的句子内容后缀重复的句子内容尾巴'
    const firstStart = text.indexOf('重复的句子内容')
    const secondStart = text.indexOf('重复的句子内容', firstStart + 1)
    const res = resolveDocxSaveRevisionLocator(text, {
      sourceText: '重复的句子内容',
      start: secondStart,
      end: secondStart + '重复的句子内容'.length
    })
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.range.start).toBe(secondStart)
  })

  it('sourceText 多处匹配且无 range/context 提示 → 返回 ambiguous 失败而非乱选', () => {
    const text = '前缀重复的句子内容后缀重复的句子内容尾巴'
    const res = resolveDocxSaveRevisionLocator(text, { sourceText: '重复的句子内容' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('docx_save_revision_locator_ambiguous')
  })

  it('sourceText 给了却已不在当前文档（该段已被改写）→ 失败，不盲信漂移 range', () => {
    const text = '当前文档里完全是另一段内容了。'
    const res = resolveDocxSaveRevisionLocator(text, {
      sourceText: '这段原文已经不在当前文档里了，应该定位失败。',
      start: 0,
      end: 10
    })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('docx_save_revision_range_mismatch')
  })

  it('无 sourceText 只给 range → 采纳但标记 unverifiedRange', () => {
    const text = '零一二三四五六七八九十'
    const res = resolveDocxSaveRevisionLocator(text, { start: 2, end: 5 })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.range).toEqual({ start: 2, end: 5 })
      expect(res.diagnostics.unverifiedRange).toBe(true)
    }
  })

  it('range 越界（文档变短）→ out_of_bounds 失败', () => {
    const text = '短文档。'
    const res = resolveDocxSaveRevisionLocator(text, { start: 50, end: 80 })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('docx_save_revision_range_out_of_bounds')
  })

  it('引用标记连字符变体（文档 en-dash vs 模型 hyphen）不再导致匹配失败（方向2：折叠破折号）', () => {
    // 文档里区间引用是 en-dash（U+2013），模型回显 sourceText 时打成普通 hyphen（U+002D）
    const docText = '在医学影像分析领域，可分离卷积的引入[15–17]实现了计算量的大幅削减。'
    const aiSourceText = '在医学影像分析领域，可分离卷积的引入[15-17]实现了计算量的大幅削减。'
    const res = resolveDocxSaveRevisionLocator(docText, { sourceText: aiSourceText })
    expect(res.ok).toBe(true)
    if (res.ok) {
      // 宽松命中映射回原文真实区间（含 en-dash），而不是报 range_mismatch
      expect(docText.slice(res.range.start, res.range.end)).toBe(docText)
      expect(res.locatorSource).toContain('looseSourceText')
    }
  })
})
