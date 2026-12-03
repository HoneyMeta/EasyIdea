import { describe, expect, it } from 'vitest'

import type { OpenCodeMessagePart } from '../../../plan-mode/openCodeMessageParts'
import { foldInternalNarrationParts, isLikelyInternalNarration, splitLeadingNarration } from '../narration'

const text = (id: string, value: string): OpenCodeMessagePart => ({ id, type: 'text', text: value })
const tool = (id: string): OpenCodeMessagePart => ({
  id,
  type: 'tool',
  toolCallId: id,
  toolName: 'references_add',
  status: 'done'
})

describe('isLikelyInternalNarration', () => {
  it('recognizes English self-talk but not answers, code, or short labels', () => {
    expect(
      isLikelyInternalNarration("I realize that there's no need to further verify the chart before saving it.")
    ).toBe(true)
    expect(
      isLikelyInternalNarration('**Checking the result** The tool returned a valid draw.io file for the item.')
    ).toBe(true)
    expect(isLikelyInternalNarration('已经把图写回画布，下一步可以调整配色。')).toBe(false)
    expect(isLikelyInternalNarration('```python\nprint("I will")\n```')).toBe(false)
    expect(isLikelyInternalNarration('Deep Residual Learning')).toBe(false)
  })
})

describe('splitLeadingNarration', () => {
  it('splits a leading bold header plus English narration from the Chinese answer', () => {
    const input = [
      '**Verifying output**',
      "I realize that there's no need to further verify the figure, so I'll summarize now.",
      '图已保存到图表模块，主要问题：标签偏小。'
    ].join('\n\n')
    expect(splitLeadingNarration(input)).toEqual({
      narration:
        "**Verifying output**\n\nI realize that there's no need to further verify the figure, so I'll summarize now.",
      rest: '图已保存到图表模块，主要问题：标签偏小。'
    })
  })
})

describe('foldInternalNarrationParts', () => {
  it('folds English narration into a reasoning part in a Chinese UI', () => {
    const parts = [
      text('t1', 'Let me check whether the reference was already added before trying again with the DOI.'),
      tool('tool1'),
      text(
        't2',
        "**Summarizing**\n\nI'll now tell the user what happened with the download.\n\n文献已加入文献库，PDF 下载失败。"
      )
    ]
    const folded = foldInternalNarrationParts(parts, 'zh-CN')
    expect(folded.map((part) => part.type)).toEqual(['reasoning', 'tool', 'reasoning', 'text'])
    expect((folded[3] as { text: string }).text).toBe('文献已加入文献库，PDF 下载失败。')
  })

  it('keeps an all-English final answer and leaves the English UI untouched', () => {
    const parts = [tool('tool1'), text('t1', "I've added the reference to your library and attached the PDF for you.")]
    expect(foldInternalNarrationParts(parts, 'zh-CN')).toEqual(parts)
    const english = [text('t1', 'Let me check the file first before editing anything in it.'), tool('tool1')]
    expect(foldInternalNarrationParts(english, 'en-US')).toEqual(english)
  })
})
