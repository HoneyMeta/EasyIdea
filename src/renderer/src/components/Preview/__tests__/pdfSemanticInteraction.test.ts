import { describe, expect, it } from 'vitest'

import type { PdfSemanticBlockRecord } from '../pdfPreviewTypes'
import {
  buildApproximateSemanticSentenceHighlight,
  findSemanticBlockAtPosition,
  splitTextIntoSentenceRanges
} from '../pdfSemanticInteraction'

function createBlock(overrides: Partial<PdfSemanticBlockRecord>): PdfSemanticBlockRecord {
  return {
    id: overrides.id || 'block',
    pageNumber: overrides.pageNumber || 1,
    label: overrides.label || 'text',
    labelDisplayName: overrides.labelDisplayName || '正文',
    order: overrides.order ?? null,
    text: overrides.text || 'block text',
    markdown: overrides.markdown || 'block markdown',
    rects: overrides.rects || [{ left: 0.1, top: 0.1, width: 0.2, height: 0.2 }]
  }
}

describe('findSemanticBlockAtPosition', () => {
  it('returns the block that contains the click position', () => {
    const block = createBlock({
      id: 'target',
      rects: [{ left: 0.2, top: 0.25, width: 0.3, height: 0.15 }]
    })

    const result = findSemanticBlockAtPosition({
      blocks: [block],
      x: 260,
      y: 320,
      pageWidth: 1000,
      pageHeight: 1000
    })

    expect(result?.id).toBe('target')
  })

  it('prefers the smaller matching block when overlaps exist', () => {
    const paragraph = createBlock({
      id: 'paragraph',
      order: 2,
      rects: [{ left: 0.1, top: 0.1, width: 0.5, height: 0.4 }]
    })
    const formula = createBlock({
      id: 'formula',
      label: 'display_formula',
      order: 1,
      rects: [{ left: 0.22, top: 0.2, width: 0.12, height: 0.08 }]
    })

    const result = findSemanticBlockAtPosition({
      blocks: [paragraph, formula],
      x: 250,
      y: 230,
      pageWidth: 1000,
      pageHeight: 1000
    })

    expect(result?.id).toBe('formula')
  })

  it('returns null when the click misses every block', () => {
    const result = findSemanticBlockAtPosition({
      blocks: [createBlock({ id: 'one' })],
      x: 900,
      y: 900,
      pageWidth: 1000,
      pageHeight: 1000
    })

    expect(result).toBeNull()
  })
})

describe('splitTextIntoSentenceRanges', () => {
  it('splits only on Chinese full stops or English full stops followed by whitespace', () => {
    const ranges = splitTextIntoSentenceRanges('First sentence. 第二句来了！第三句没有句号。Tail without stop')

    expect(ranges.map((range) => range.text)).toEqual([
      'First sentence.',
      '第二句来了！第三句没有句号。',
      'Tail without stop'
    ])
    expect(ranges[0]).toMatchObject({ start: 0, end: 15 })
  })

  it('does not split sentence ranges on decimal points', () => {
    const ranges = splitTextIntoSentenceRanges(
      'The method uses only 0.55G FLOPs and achieves 99.23% accuracy. It remains lightweight.'
    )

    expect(ranges.map((range) => range.text)).toEqual([
      'The method uses only 0.55G FLOPs and achieves 99.23% accuracy.',
      'It remains lightweight.'
    ])
  })
})

describe('buildApproximateSemanticSentenceHighlight', () => {
  it('builds an approximate sentence rect inside the OCR paragraph block', () => {
    const highlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'paragraph',
        text: 'Alpha sentence. Beta sentence. Gamma sentence.',
        rects: [{ left: 0.2, top: 0.25, width: 0.4, height: 0.3 }]
      }),
      hoverSentenceIndex: 1,
      translationSentenceCount: 3
    })

    expect(highlight?.blockId).toBe('paragraph')
    expect(highlight?.sentenceIndex).toBe(1)
    expect(highlight?.text).toBe('Beta sentence.')
    expect(highlight?.rects).toHaveLength(1)
    expect(highlight?.rects[0].left).toBe(0.2)
    expect(highlight?.rects[0].width).toBe(0.4)
    expect(highlight?.rects[0].top).toBeGreaterThan(0.25)
    expect(highlight?.rects[0].top).toBeLessThan(0.55)
  })

  it('maps different translation sentence counts back to the closest source sentence', () => {
    const highlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'paragraph',
        text: 'One. Two. Three. Four.',
        rects: [{ left: 0.1, top: 0.1, width: 0.6, height: 0.5 }]
      }),
      hoverSentenceIndex: 2,
      translationSentenceCount: 3
    })

    expect(highlight?.sentenceIndex).toBe(3)
    expect(highlight?.text).toBe('Four.')
  })

  it('splits a wide OCR paragraph rect on a two-column page before approximating sentence highlights', () => {
    // 同页左右两带各有若干窄块 → 判定为双栏页，合并宽块按双栏流拆分
    const twoColumnSiblings = [
      createBlock({ id: 'left-1', rects: [{ left: 0.08, top: 0.5, width: 0.38, height: 0.1 }] }),
      createBlock({ id: 'left-2', rects: [{ left: 0.08, top: 0.62, width: 0.38, height: 0.1 }] }),
      createBlock({ id: 'right-1', rects: [{ left: 0.54, top: 0.5, width: 0.38, height: 0.1 }] }),
      createBlock({ id: 'right-2', rects: [{ left: 0.54, top: 0.62, width: 0.38, height: 0.1 }] })
    ]
    const highlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'two-column-paragraph',
        text: 'Alpha first sentence. Beta second sentence. Gamma third sentence. Delta fourth sentence.',
        rects: [{ left: 0.08, top: 0.2, width: 0.84, height: 0.22 }]
      }),
      hoverSentenceIndex: 0,
      translationSentenceCount: 4,
      pageBlocks: twoColumnSiblings
    })

    const rect = highlight?.rects[0]
    expect(highlight?.rects).toHaveLength(1)
    expect(rect).toBeDefined()
    if (!rect) {
      throw new Error('Expected a sentence highlight rect')
    }

    expect(rect.left).toBe(0.08)
    expect(rect.width).toBeLessThan(0.5)
    expect(rect.left + rect.width).toBeLessThan(0.5)
  })

  it('keeps full-width sentence highlights for wide paragraphs on single-column pages', () => {
    // 单栏页：同页其他块也都是宽块，宽段落绝不能被劈成两栏（此前会导致高亮框只盖住半行）
    const singleColumnSiblings = [
      createBlock({ id: 'para-1', rects: [{ left: 0.1, top: 0.5, width: 0.8, height: 0.12 }] }),
      createBlock({ id: 'para-2', rects: [{ left: 0.1, top: 0.66, width: 0.8, height: 0.12 }] })
    ]
    const highlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'single-column-paragraph',
        text: 'Alpha first sentence. Beta second sentence. Gamma third sentence. Delta fourth sentence.',
        rects: [{ left: 0.08, top: 0.2, width: 0.84, height: 0.22 }]
      }),
      hoverSentenceIndex: 0,
      translationSentenceCount: 4,
      pageBlocks: singleColumnSiblings
    })

    const rect = highlight?.rects[0]
    expect(rect).toBeDefined()
    if (!rect) {
      throw new Error('Expected a sentence highlight rect')
    }

    // 高亮保持整行宽度，只在纵向切句子区间
    expect(rect.left).toBe(0.08)
    expect(rect.width).toBe(0.84)
    expect(rect.height).toBeLessThan(0.22)

    // 没有同页块信息（证据不足）时，普通高度的宽段落同样不拆栏
    const fallbackHighlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'single-column-paragraph-no-evidence',
        text: 'Alpha first sentence. Beta second sentence.',
        rects: [{ left: 0.08, top: 0.2, width: 0.84, height: 0.22 }]
      }),
      hoverSentenceIndex: 0,
      translationSentenceCount: 2
    })
    expect(fallbackHighlight?.rects[0]?.width).toBe(0.84)
  })

  it('keeps sentence highlights inside the matching column for separated column rects', () => {
    const highlight = buildApproximateSemanticSentenceHighlight({
      block: createBlock({
        id: 'separated-columns',
        text: 'One. Two. Three. Four. Five. Six. Seven. Eight.',
        rects: [
          { left: 0.08, top: 0.18, width: 0.38, height: 0.32 },
          { left: 0.54, top: 0.18, width: 0.38, height: 0.32 }
        ]
      }),
      hoverSentenceIndex: 5,
      translationSentenceCount: 8
    })

    const rect = highlight?.rects[0]
    expect(highlight?.sentenceIndex).toBe(5)
    expect(highlight?.text).toBe('Six.')
    expect(highlight?.rects).toHaveLength(1)
    expect(rect).toBeDefined()
    if (!rect) {
      throw new Error('Expected a sentence highlight rect')
    }

    expect(rect.left).toBeGreaterThan(0.5)
    expect(rect.width).toBeLessThan(0.4)
  })
})
