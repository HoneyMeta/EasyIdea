/**
 * N1: a native triple click selects from the paragraph start to offset 0 of the next paragraph. Every
 * place where a selection becomes an anchor (chat context, AI targets, comments, AI proposals) must
 * treat that as the one paragraph, or save_revision fails with docx_save_revision_multi_paragraph.
 */
import './nodeTextCodec'

import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import { TextSelection } from '@tiptap/pm/state'
import { afterEach, describe, expect, it } from 'vitest'

import { clampToTextBlocks } from '../controller'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

afterEach(() => destroyMounted())

const FIRST = '这是第一段需要润色的文字，共有若干个字符。'
const BODY = [p(r(FIRST), '00000001'), p(r('第二段'), '00000002'), p(r('第三段'), '00000003'), SECT].join('')

describe('selections ending at the start of the next block', () => {
  const bytes = buildPackage(BODY)

  function tripleClick(mounted: ReturnType<typeof mountEditor>) {
    const { view, posIn } = mounted
    const from = posIn('00000001', 0)
    const to = posIn('00000002', 0)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
    return { from, to }
  }

  it('clamps to the paragraph whose text is covered', () => {
    const mounted = mountEditor(bytes)
    const { from, to } = tripleClick(mounted)
    const doc = mounted.view.state.doc
    const clamped = clampToTextBlocks(doc, from, to)
    expect(clamped.from).toBe(from)
    expect(clamped.to).toBe(from + FIRST.length)
    // the mirror case (Shift+Down from the end of a paragraph) starts in the next paragraph
    const end = mounted.posIn('00000001', FIRST.length)
    const third = mounted.posIn('00000003', 0)
    expect(clampToTextBlocks(doc, end, third)).toEqual({ from: mounted.posIn('00000002', 0), to: third - 2 })
    // a real two-paragraph selection is left alone
    expect(clampToTextBlocks(doc, from + 1, mounted.posIn('00000002', 1))).toEqual({
      from: from + 1,
      to: mounted.posIn('00000002', 1)
    })
  })

  it('chat context, AI target and AI proposal stay inside one paragraph', () => {
    const mounted = mountEditor(bytes)
    const { controller } = mounted
    tripleClick(mounted)
    const context = controller.getSelectionContext()
    expect(context?.text).toBe(FIRST)
    expect(context?.paraIds).toEqual(['00000001'])
    expect((context?.range.end ?? 0) - (context?.range.start ?? 0)).toBe(FIRST.length)

    const target = controller.createTargetFromSelection({ kind: 'polish', persist: false }, context)
    expect(target?.text).toBe(FIRST)
    const proposal = controller.proposeReplacement({
      targetId: target?.id,
      sourceText: target?.text,
      replacementText: '这是第一段已经润色的文字，共有若干个字符。'
    })
    expect(proposal).toBeTruthy()
    expect(controller.lastError).toBeNull()
  })

  it('AI proposal on the raw selection and a comment work as well', () => {
    const mounted = mountEditor(bytes)
    const { controller } = mounted
    tripleClick(mounted)
    expect(() => controller.proposeReplacement({ replacementText: `${FIRST}！` })).not.toThrow()

    tripleClick(mounted)
    const commentId = controller.addComment('请核对')
    expect(commentId).toBeTruthy()
    const range = controller.commentRanges().get(commentId as string)
    expect(range).toBeTruthy()
    const $from = mounted.view.state.doc.resolve((range?.from ?? 0) + 1)
    const $to = mounted.view.state.doc.resolve((range?.to ?? 0) - 1)
    expect($from.sameParent($to)).toBe(true)
  })

  it('a persistent target from a plain-text range that includes the paragraph break', () => {
    const mounted = mountEditor(bytes)
    const target = mounted.controller.createTargetFromRange(
      { start: 0, end: FIRST.length + 1 },
      { kind: 'ai_rate', persist: false }
    )
    expect(target?.text).toBe(FIRST)
  })
})
