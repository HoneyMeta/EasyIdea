/**
 * Characterisation of the inline editor for a sent user message (chat, module chats, mini window):
 * the text area and its settings, focus and caret on open, sizing between the row limits, Escape,
 * the send shortcut, the buttons and how submitting is guarded. Recorded on the code inherited
 * from the fork.
 */
import i18n from '@renderer/i18n'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  settings: { enableSpellCheck: true, fontSize: 14, messageFont: 'system', sendMessageShortcut: 'Enter' }
}))

vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => hoisted.settings }))

import InlineUserMessageEditor from '../InlineUserMessageEditor'

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  vi.useFakeTimers()
  hoisted.settings = { enableSpellCheck: true, fontSize: 14, messageFont: 'system', sendMessageShortcut: 'Enter' }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const textarea = () => screen.getByLabelText('inlineMessageEditor.ariaLabel') as HTMLTextAreaElement
const button = (label: string) => screen.getByText(label).closest('button') as HTMLButtonElement

function open(props: Partial<Parameters<typeof InlineUserMessageEditor>[0]> = {}) {
  const handlers = { onCancel: vi.fn(), onSubmit: vi.fn<(value: string) => Promise<undefined>>(async () => undefined) }
  const view = render(<InlineUserMessageEditor initialValue="Hello there" {...handlers} {...props} />)
  act(() => void vi.runAllTimers())
  return { ...view, ...handlers }
}

describe('InlineUserMessageEditor', () => {
  it('shows the message in a focused text area with the caret at the end', () => {
    const { container } = open({ placeholder: 'Edit…', className: 'outer' })
    const area = textarea()
    expect([area.value, area.placeholder, area.getAttribute('spellcheck'), area.disabled]).toEqual([
      'Hello there',
      'Edit…',
      'true',
      false
    ])
    expect([area.style.fontFamily, area.style.fontSize]).toEqual(['var(--font-family)', '14px'])
    expect(document.activeElement).toBe(area)
    expect([area.selectionStart, area.selectionEnd]).toEqual([11, 11])
    expect((container.firstElementChild as HTMLElement).className.split(' ')).toContain('outer')
    expect([button('common.cancel').disabled, button('inlineMessageEditor.send').disabled]).toEqual([false, false])
  })

  it('uses the serif font and the spell check setting', () => {
    hoisted.settings = { enableSpellCheck: false, fontSize: 16, messageFont: 'serif', sendMessageShortcut: 'Enter' }
    open()
    expect([textarea().style.fontFamily, textarea().style.fontSize, textarea().getAttribute('spellcheck')]).toEqual([
      'var(--font-family-serif)',
      '16px',
      'false'
    ])
  })

  it('sizes the text area between the row limits', () => {
    open({ minRows: 2, maxRows: 4 })
    const area = textarea()
    // jsdom reports the unitless line height of the styles (1.5, read as 1.5px) and a scroll height of 0
    expect(area.style.height).toMatch(/^\d+(\.\d+)?px$/)
    const minHeight = Number.parseFloat(area.style.height)
    Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 500 })
    fireEvent.change(area, { target: { value: 'a\nb\nc\nd\ne\nf' } })
    const maxHeight = Number.parseFloat(area.style.height)
    expect(area.style.overflowY).toBe('auto')
    expect(Math.round((maxHeight - minHeight) * 100) / 100).toBe(1.5 * 2)
    Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 1 })
    fireEvent.change(area, { target: { value: 'a' } })
    expect([Number.parseFloat(area.style.height), area.style.overflowY]).toEqual([minHeight, 'hidden'])
  })

  it('cancels with Escape and with the cancel button', () => {
    const { onCancel } = open()
    fireEvent.keyDown(textarea(), { key: 'Escape' })
    fireEvent.click(button('common.cancel'))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('sends the edited text with the send shortcut or the send button', async () => {
    const { onSubmit } = open()
    fireEvent.change(textarea(), { target: { value: 'Changed text' } })
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter' }))
    expect(onSubmit).toHaveBeenLastCalledWith('Changed text')
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter', shiftKey: true }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter', isComposing: true }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    await act(async () => void fireEvent.click(button('inlineMessageEditor.send')))
    expect(onSubmit).toHaveBeenCalledTimes(2)
  })

  it('honours another send shortcut', async () => {
    hoisted.settings = { ...hoisted.settings, sendMessageShortcut: 'Ctrl+Enter' }
    const { onSubmit } = open()
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter' }))
    expect(onSubmit).not.toHaveBeenCalled()
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter', ctrlKey: true }))
    expect(onSubmit).toHaveBeenCalledWith('Hello there')
  })

  it('does not send blank text, while submitting or when disabled, and keeps a failed send quiet', async () => {
    const blank = open({ initialValue: '   ' })
    expect(button('inlineMessageEditor.send').disabled).toBe(true)
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter' }))
    expect(blank.onSubmit).not.toHaveBeenCalled()
    cleanup()

    const busy = open({ submitting: true })
    expect([textarea().disabled, button('common.cancel').disabled]).toEqual([true, true])
    expect(button('inlineMessageEditor.sending').disabled).toBe(true)
    await act(async () => void fireEvent.keyDown(textarea(), { key: 'Enter' }))
    expect(busy.onSubmit).not.toHaveBeenCalled()
    cleanup()

    const off = open({ disabled: true })
    await act(async () => void fireEvent.click(button('inlineMessageEditor.send')))
    expect(off.onSubmit).not.toHaveBeenCalled()
    expect([
      textarea().disabled,
      button('common.cancel').disabled,
      button('inlineMessageEditor.send').disabled
    ]).toEqual([true, false, true])
    cleanup()

    const failing = open({ onSubmit: vi.fn(async () => Promise.reject(new Error('nope'))) })
    await act(async () => void fireEvent.click(button('inlineMessageEditor.send')))
    expect(failing.container.isConnected).toBe(true)
  })

  it('takes a new initial value', () => {
    const { rerender, onCancel, onSubmit } = open()
    fireEvent.change(textarea(), { target: { value: 'draft' } })
    rerender(<InlineUserMessageEditor initialValue="From elsewhere" onCancel={onCancel} onSubmit={onSubmit} />)
    expect(textarea().value).toBe('From elsewhere')
  })
})
