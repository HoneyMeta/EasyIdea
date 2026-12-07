import { screen } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toastPage, toastPosition } from '../toast'

describe('toastPage', () => {
  it('is a static page that shows the text escaped', () => {
    const url = toastPage('<b>已复制</b> & "ok"')
    expect(url.startsWith('data:text/html;charset=utf-8,')).toBe(true)
    const html = decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length))
    expect(html).toContain('&#60;b&#62;已复制&#60;/b&#62; &#38; &#34;ok&#34;')
    expect(html).not.toContain('<script')
  })
})

describe('toastPosition', () => {
  beforeEach(() => {
    const workArea = { x: -1920, y: 0, width: 1920, height: 1040 }
    ;(screen as any).getDisplayNearestPoint = vi.fn(() => ({ workArea }))
    ;(screen as any).getCursorScreenPoint = vi.fn(() => ({ x: -100, y: 500 }))
  })

  it('centres the note on the selection', () => {
    expect(toastPosition({ x: -1000, y: 200, width: 400, height: 200 })).toEqual({ x: -890, y: 274 })
  })

  it('keeps the note inside the work area of that display', () => {
    expect(toastPosition({ x: -1920, y: 1000, width: 10, height: 40 })).toEqual({ x: -1920, y: 988 })
  })

  it('uses the pointer when there is no selection', () => {
    expect(toastPosition(null)).toEqual({ x: -190, y: 474 })
  })
})
