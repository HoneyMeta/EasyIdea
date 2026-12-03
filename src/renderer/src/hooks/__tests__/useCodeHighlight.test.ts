import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const style = vi.hoisted(() => ({
  activeShikiTheme: 'one-light',
  highlightStreamingCode: vi.fn(),
  cleanupTokenizers: vi.fn()
}))

vi.mock('@renderer/context/CodeStyleProvider', () => ({ useCodeStyle: () => style }))

import { useCodeHighlight } from '../useCodeHighlight'

const token = (content: string) => ({ content, offset: 0 })
const lines = (...texts: string[]) => texts.map((text) => [token(text)])

beforeEach(() => {
  style.activeShikiTheme = 'one-light'
  style.highlightStreamingCode.mockReset()
  style.cleanupTokenizers.mockReset()
})

const mount = (rawLines: string[]) =>
  renderHook((props: { rawLines: string[] }) => useCodeHighlight({ ...props, language: 'ts', callerId: 'block' }), {
    initialProps: { rawLines }
  })

describe('useCodeHighlight', () => {
  it('sends the code so far and replaces or patches the token lines it gets back', async () => {
    style.highlightStreamingCode
      .mockResolvedValueOnce({ lines: lines('a', 'b'), recall: -1 })
      .mockResolvedValueOnce({ lines: lines('b2', 'c'), recall: 1 })
    const hook = mount(['a', 'b  ', ''])
    await act(() => hook.result.current.highlightLines())
    expect(style.highlightStreamingCode).toHaveBeenCalledWith('a\nb', 'ts', 'block')
    expect(hook.result.current.tokenLines).toEqual(lines('a', 'b'))

    hook.rerender({ rawLines: ['a', 'b2', 'c'] })
    await act(() => hook.result.current.highlightLines())
    expect(hook.result.current.tokenLines).toEqual(lines('a', 'b2', 'c'))
  })

  it('highlights only the first lines when asked, never fewer than already shown', async () => {
    style.highlightStreamingCode.mockResolvedValue({ lines: lines('1', '2'), recall: -1 })
    const hook = mount(['1', '2', '3'])
    await act(() => hook.result.current.highlightLines(2))
    expect(style.highlightStreamingCode).toHaveBeenLastCalledWith('1\n2', 'ts', 'block')
    await act(() => hook.result.current.highlightLines(1))
    expect(style.highlightStreamingCode).toHaveBeenCalledTimes(1)
    await act(() => hook.result.current.highlightLines(10))
    expect(style.highlightStreamingCode).toHaveBeenLastCalledWith('1\n2\n3', 'ts', 'block')
  })

  it('keeps the lines when nothing changed', async () => {
    style.highlightStreamingCode
      .mockResolvedValueOnce({ lines: lines('x'), recall: -1 })
      .mockResolvedValueOnce({ lines: [], recall: 0 })
    const hook = mount(['x'])
    await act(() => hook.result.current.highlightLines())
    const before = hook.result.current.tokenLines
    await act(() => hook.result.current.highlightLines())
    expect(hook.result.current.tokenLines).toBe(before)
  })

  it('works through calls made while busy, ending with the latest code only', async () => {
    let finishFirst: (value: unknown) => void = () => {}
    style.highlightStreamingCode
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
      .mockResolvedValue({ lines: lines('v3'), recall: -1 })
    const hook = mount(['v1'])
    let first: Promise<void> = Promise.resolve()
    act(() => {
      first = hook.result.current.highlightLines()
    })
    hook.rerender({ rawLines: ['v2'] })
    await act(() => hook.result.current.highlightLines())
    hook.rerender({ rawLines: ['v3'] })
    await act(() => hook.result.current.highlightLines())
    await act(async () => {
      finishFirst({ lines: lines('v1'), recall: -1 })
      await first
    })
    expect(style.highlightStreamingCode.mock.calls.map((call) => call[0])).toEqual(['v1', 'v3'])
    expect(hook.result.current.tokenLines).toEqual(lines('v3'))
  })

  it('starts over when reset or when the code theme changes, and cleans up on unmount', async () => {
    style.highlightStreamingCode.mockResolvedValue({ lines: lines('q'), recall: -1 })
    const hook = mount(['q'])
    await act(() => hook.result.current.highlightLines())
    act(() => hook.result.current.resetHighlight())
    expect(style.cleanupTokenizers).toHaveBeenCalledWith('block')
    expect(hook.result.current.tokenLines).toEqual([])

    await act(() => hook.result.current.highlightLines())
    style.cleanupTokenizers.mockClear()
    style.activeShikiTheme = 'github-dark'
    hook.rerender({ rawLines: ['q'] })
    await waitFor(() => expect(hook.result.current.tokenLines).toEqual([]))
    expect(style.cleanupTokenizers).toHaveBeenCalledWith('block')

    style.cleanupTokenizers.mockClear()
    hook.unmount()
    expect(style.cleanupTokenizers).toHaveBeenCalledWith('block')
  })
})
