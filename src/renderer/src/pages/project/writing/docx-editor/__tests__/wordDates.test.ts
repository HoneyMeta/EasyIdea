/**
 * The editor writes w:date like Word and WPS: local wall-clock time with a `Z` (UTC+8 here), for
 * comments, replies and tracked typing.
 */
import './nodeTextCodec'

import { openDocx } from '@shared/docx-engine'
import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import { TextSelection } from '@tiptap/pm/state'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { buildPackage, destroyMounted, mountEditor } from './mounted'

const INSTANT = Date.UTC(2026, 10, 23, 11, 12, 46) // 19:12:46 in Shanghai
const LOCAL = '2026-11-23T19:12:46Z'

let previousTz: string | undefined
beforeAll(() => {
  previousTz = process.env.TZ
  process.env.TZ = 'Asia/Shanghai'
})
afterAll(() => {
  if (previousTz === undefined) delete process.env.TZ
  else process.env.TZ = previousTz
})
afterEach(() => {
  destroyMounted()
  vi.useRealTimers()
})

describe('w:date written by the editor', () => {
  it('comments, replies and tracked typing carry local wall-clock time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(INSTANT)
    const { controller, view, save, posIn } = mountEditor(
      buildPackage([p(r('第一段文字'), '00000001'), p(r('第二段'), '00000002'), SECT].join(''))
    )
    const from = posIn('00000001')
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 2)))
    const id = controller.addComment('请核对')
    expect(id).toBeTruthy()
    controller.replyComment(id as string, '已核对')
    expect(controller.listComments().map((comment) => comment.date)).toEqual([LOCAL, LOCAL])

    controller.setTrackChanges(true)
    view.dispatch(view.state.tr.insertText('新增', posIn('00000002', 3)))
    const saved = openDocx(await save())
    const comments = saved.pkg.getText('word/comments.xml')
    expect(comments.match(/w:date="[^"]+"/g)).toEqual([`w:date="${LOCAL}"`, `w:date="${LOCAL}"`])
    expect(saved.pkg.getText(saved.mainPart)).toContain(`<w:ins w:id="`)
    expect(saved.pkg.getText(saved.mainPart)).toMatch(new RegExp(`<w:ins [^>]*w:date="${LOCAL}"`))
    expect(`${comments}${saved.pkg.getText(saved.mainPart)}`).not.toContain('T11:12:46Z')
  })
})
