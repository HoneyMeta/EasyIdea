/**
 * Characterisation of the quick panel as the ResearchClaw mini window uses it: `open` with a title,
 * items, the '/' symbol, a trigger, a default index, a page size and an externally managed list;
 * the view reads what is typed into `.inputbar textarea`. Recorded on the code inherited from the fork.
 */
import i18n from '@renderer/i18n'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { domShape, texts } from '../../__tests__/helpers/domShape'

const scrolled = vi.hoisted(() => [] as Array<{ index: number; align?: string }>)

// The real list measures its scroller; jsdom has no layout, so every row is rendered here.
vi.mock('@renderer/components/VirtualList', () => ({
  DynamicVirtualList: ({ ref, list, children, scrollerStyle, size }: any) => {
    React.useImperativeHandle(ref, () => ({
      scrollToIndex: (index: number, options?: { align?: string }) => scrolled.push({ index, align: options?.align })
    }))
    return (
      <div data-testid="rows" data-size={String(size)} data-pointer={scrollerStyle?.pointerEvents}>
        {list.map((item: unknown, index: number) => (
          <div key={index}>{children(item, index)}</div>
        ))}
      </div>
    )
  }
}))
vi.mock('@renderer/hooks/useUserTheme', () => ({
  default: () => ({ colorPrimary: { alpha: () => ({ toString: () => 'rgba(0, 0, 0, 0.1)' }) } })
}))

import type { QuickPanelListItem, QuickPanelOpenOptions } from '..'
import { QuickPanelProvider, QuickPanelReservedSymbol, QuickPanelView, useQuickPanel } from '..'

type Controller = ReturnType<typeof useQuickPanel>

let panel: Controller
function Capture() {
  panel = useQuickPanel()
  return null
}

let textarea: HTMLTextAreaElement
const setInputText = vi.fn()

function mount() {
  return render(
    <div id="inputbar" className="inputbar">
      <QuickPanelProvider>
        <QuickPanelView setInputText={setInputText} />
        <Capture />
      </QuickPanelProvider>
    </div>
  )
}

/** Moves the composer's textarea under the rendered `.inputbar`, where the view looks for it. */
function attachTextarea(container: HTMLElement) {
  container.querySelector('.inputbar')!.appendChild(textarea)
}

function items(count: number, extra: (index: number) => Partial<QuickPanelListItem> = () => ({})) {
  return Array.from({ length: count }, (_, i) => ({
    label: `Item ${i + 1}`,
    description: `Desc ${i + 1}`,
    icon: '/',
    action: vi.fn(),
    ...extra(i)
  })) as Array<QuickPanelListItem & { action: ReturnType<typeof vi.fn> }>
}

function openPanel(options: Partial<QuickPanelOpenOptions> & { list: QuickPanelListItem[] }) {
  act(() => panel.open({ symbol: QuickPanelReservedSymbol.Root, title: 'Pick one', pageSize: 7, ...options }))
}

const root = () => screen.getByTestId('quick-panel')
const focusedText = () => texts(root(), '.focused').map((text) => text.replace(/^[/]/, ''))
// every row here has '/' as its icon, as in the mini window
const rowLabels = () => texts(screen.getByTestId('rows'), '[data-id]').map((text) => text.replace(/^[/]/, ''))
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  act(() => void window.dispatchEvent(event))
  return event
}
const release = (key: string, init: KeyboardEventInit = {}) =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, ...init })))

/** Types `value` into the composer with the caret at its end, then lets the 50 ms search debounce run. */
function type(value: string) {
  textarea.value = value
  textarea.setSelectionRange(value.length, value.length)
  act(() => void textarea.dispatchEvent(new Event('input', { bubbles: true })))
  act(() => void vi.advanceTimersByTime(60))
}

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  vi.useFakeTimers()
  scrolled.length = 0
  setInputText.mockReset()
  textarea = document.createElement('textarea')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('quick panel provider', () => {
  it('refuses to be used outside its provider', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => render(<Capture />)).toThrow('useQuickPanel must be used within a QuickPanelProvider')
    quiet.mockRestore()
  })

  it('starts hidden with nothing listed', () => {
    mount()
    expect(panel.isVisible).toBe(false)
    expect(panel.list).toEqual([])
    expect(panel.symbol).toBe('')
    expect(root().classList.contains('visible')).toBe(false)
  })

  it('keeps what open was given and forgets it 200 ms after closing', () => {
    mount()
    const list = items(2)
    const triggerInfo = { type: 'input' as const, position: 3, originalText: 'ab /' }
    openPanel({ list, defaultIndex: 1, pageSize: 9, triggerInfo, manageListExternally: true })
    expect(panel).toMatchObject({
      isVisible: true,
      symbol: '/',
      title: 'Pick one',
      list,
      defaultIndex: 1,
      pageSize: 9,
      triggerInfo,
      manageListExternally: true
    })
    act(() => panel.close('esc'))
    expect(panel.isVisible).toBe(false)
    expect(panel.manageListExternally).toBe(false)
    expect(panel.list).toBe(list)
    act(() => void vi.advanceTimersByTime(200))
    expect(panel).toMatchObject({ list: [], symbol: '', title: undefined, triggerInfo: undefined })
  })

  it('falls back to page size 7 and no default row', () => {
    mount()
    act(() => panel.open({ symbol: 'file', list: items(1) }))
    expect(panel.pageSize).toBe(7)
    expect(panel.defaultIndex).toBe(-1)
  })
})

describe('quick panel view', () => {
  it('renders the rows and the footer', () => {
    const view = mount()
    openPanel({
      list: [
        { label: 'Plain', description: 'one', icon: '/' },
        { label: 'Chosen', icon: '/', isSelected: true },
        { label: 'Folder', icon: '/', isMenu: true },
        { label: 'Locked', icon: '/', isMenu: true, disabled: true },
        { label: 'Tagged', icon: '/', suffix: 'current' }
      ]
    })
    expect(root().classList.contains('visible')).toBe(true)
    expect(domShape(view.container.querySelector('[data-testid="quick-panel"]'))).toMatchSnapshot()
  })

  it('sizes the list to the page size', () => {
    mount()
    openPanel({ list: items(20), pageSize: 5 })
    expect(screen.getByTestId('rows').dataset.size).toBe(String(5 * 31))
    openPanel({ list: items(2), pageSize: 5 })
    expect(screen.getByTestId('rows').dataset.size).toBe(String(2 * 31))
  })

  it('focuses the default row, clamped to the list', () => {
    mount()
    openPanel({ list: items(5) })
    expect(focusedText()).toEqual([])
    openPanel({ list: items(5), defaultIndex: 2, symbol: 'a' })
    expect(focusedText()).toEqual(['Item 3Desc 3'])
    openPanel({ list: items(3), defaultIndex: 10, symbol: 'b' })
    expect(focusedText()).toEqual(['Item 3Desc 3'])
    expect(scrolled.at(-1)).toEqual({ index: 2, align: 'center' })
  })

  it('moves the focus with the arrow and page keys', () => {
    mount()
    openPanel({ list: items(20) })
    const seen: string[] = []
    const step = (key: string, init?: KeyboardEventInit) => {
      press(key, init)
      seen.push(`${init?.ctrlKey ? 'Ctrl+' : ''}${key} -> ${focusedText()[0]?.split('Desc')[0]}`)
    }
    step('ArrowDown')
    step('ArrowUp')
    step('ArrowUp')
    step('ArrowDown')
    step('ArrowDown')
    step('PageDown')
    step('PageDown')
    step('PageDown')
    step('PageDown')
    step('PageUp')
    step('PageUp')
    step('PageUp')
    step('PageUp')
    press('Control', { ctrlKey: true })
    step('ArrowDown', { ctrlKey: true })
    step('ArrowDown', { ctrlKey: true })
    step('ArrowDown', { ctrlKey: true })
    step('ArrowDown', { ctrlKey: true })
    step('ArrowUp', { ctrlKey: true })
    step('ArrowUp', { ctrlKey: true })
    release('Control')
    step('ArrowUp')
    expect(seen).toMatchSnapshot()
    expect(scrolled.at(-1)?.align).toBe('auto')
  })

  it('pages from nothing focused', () => {
    mount()
    openPanel({ list: items(20), pageSize: 6 })
    press('PageDown')
    expect(focusedText()[0]).toContain('Item 6')
    openPanel({ list: items(20), pageSize: 6, symbol: 'x' })
    press('PageUp')
    expect(focusedText()[0]).toContain('Item 15')
    openPanel({ list: items(20), pageSize: 6, symbol: 'y' })
    press('ArrowUp')
    expect(focusedText()[0]).toContain('Item 20')
  })

  it('stops the keys it handles from reaching the composer', () => {
    mount()
    openPanel({ list: items(3) })
    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']) expect(press(key).defaultPrevented).toBe(true)
    expect(press('ArrowLeft').defaultPrevented).toBe(false)
    expect(press('a').defaultPrevented).toBe(false)
  })

  it('runs the focused row on Enter and closes', () => {
    mount()
    const list = items(3)
    const triggerInfo = { type: 'button' as const }
    openPanel({ list, triggerInfo })
    press('ArrowDown')
    press('ArrowDown')
    const enter = press('Enter')
    expect(enter.defaultPrevented).toBe(true)
    expect(list[1].action).toHaveBeenCalledTimes(1)
    const options = list[1].action.mock.calls[0][0]
    expect(options.action).toBe('enter')
    expect(options.item).toBe(list[1])
    expect(options.searchText).toBe('')
    expect(options.context.triggerInfo).toBe(triggerInfo)
    expect(options.context.symbol).toBe('/')
    expect(panel.isVisible).toBe(false)
  })

  it('closes on Enter with nothing focused, and leaves modified Enter alone', () => {
    mount()
    const list = items(2)
    openPanel({ list })
    press('ArrowDown')
    expect(press('Enter', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(press('Enter', { ctrlKey: true }).defaultPrevented).toBe(true)
    expect(press('Enter', { altKey: true }).defaultPrevented).toBe(true)
    expect(list[0].action).not.toHaveBeenCalled()
    expect(panel.isVisible).toBe(true)

    openPanel({ list: items(2), symbol: 'other' })
    const enter = press('Enter')
    expect(enter.defaultPrevented).toBe(false)
    expect(panel.isVisible).toBe(false)
  })

  it('runs a clicked row, but not a disabled one', () => {
    mount()
    const list = items(3, (i) => ({ disabled: i === 0 }))
    openPanel({ list })
    fireEvent.click(screen.getByText('Item 1'))
    expect(list[0].action).not.toHaveBeenCalled()
    expect(panel.isVisible).toBe(true)
    fireEvent.click(screen.getByText('Item 3'))
    expect(list[2].action.mock.calls[0][0].action).toBe('click')
    expect(panel.isVisible).toBe(false)
  })

  it('closes on Escape and on a click outside the composer', () => {
    const view = mount()
    openPanel({ list: items(2) })
    press('Escape')
    expect(panel.isVisible).toBe(false)

    openPanel({ list: items(2) })
    fireEvent.click(view.container.querySelector('#inputbar')!)
    expect(panel.isVisible).toBe(true)
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    fireEvent.click(outside)
    expect(panel.isVisible).toBe(false)
  })

  it('opens menus, goes back with Ctrl+Left and forward with Ctrl+Right', () => {
    mount()
    const projects = items(3, (i) => ({ label: `Project ${i + 1}`, isMenu: true }))
    const files = items(2, (i) => ({ label: `File ${i + 1}` }))
    projects[1].action.mockImplementation(() => panel.open({ symbol: '/', title: 'Files', list: files, pageSize: 7 }))
    openPanel({ list: projects, title: 'Projects', manageListExternally: true })
    press('ArrowDown')
    press('ArrowDown')
    press('Enter')
    expect(projects[1].action).toHaveBeenCalledTimes(1)
    expect(panel.isVisible).toBe(true)
    expect(panel.title).toBe('Files')
    expect(rowLabels()).toEqual(['File 1Desc 1', 'File 2Desc 2'])

    press('Control', { ctrlKey: true })
    press('ArrowLeft', { ctrlKey: true })
    release('Control')
    expect(panel.title).toBe('Projects')
    expect(panel.defaultIndex).toBe(1)
    expect(focusedText()[0]).toContain('Project 2')

    press('Control', { ctrlKey: true })
    press('ArrowRight', { ctrlKey: true })
    release('Control')
    expect(projects[1].action).toHaveBeenCalledTimes(2)
    expect(projects[1].action.mock.calls[1][0].action).toBe('enter')
    expect(panel.title).toBe('Files')
  })

  it('filters by what follows the symbol in the composer', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({
      list: [
        { label: 'Alpha', icon: '/', filterText: 'first' },
        { label: 'Beta', description: 'alphabet', icon: '/' },
        { label: 'Gamma', icon: '/', filterText: 'third gal' },
        { label: '数据集', icon: '/' }
      ],
      defaultIndex: 0
    })
    expect(focusedText()[0]).toContain('Alpha')
    type('/al')
    expect(rowLabels()).toEqual(['Alpha', 'Betaalphabet', 'Gamma'])
    expect(focusedText()).toEqual([])
    type('/bet')
    expect(rowLabels()).toEqual(['Betaalphabet'])
    type('/sj')
    expect(rowLabels()).toEqual(['数据集'])
    type('note /GAM')
    expect(rowLabels()).toEqual(['Gamma'])
    type('/bt')
    expect(rowLabels()).toEqual(['Betaalphabet'])
    type('@bet')
    expect(rowLabels()).toEqual(['Betaalphabet'])
  })

  it('ranks the matches', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({
      list: [
        { label: 'my plot', icon: '/' },
        { label: 'zplotx', icon: '/' },
        { label: 'plot', icon: '/' },
        { label: 'plotting', icon: '/' },
        { label: 'p-l-o-t', icon: '/' },
        { label: 'x', icon: '/', filterText: 'plot', description: 'y' }
      ]
    })
    type('/plot')
    expect(rowLabels()).toMatchSnapshot()
  })

  it('collapses with a notice when nothing matches', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({ list: items(3) })
    type('/zzz')
    expect(screen.queryByTestId('rows')).toBeNull()
    expect(root().textContent).toContain('settings.quickPanel.noResult')
    const enter = press('Enter')
    expect(enter.defaultPrevented).toBe(false)
    expect(panel.isVisible).toBe(true)
  })

  it('does not filter a list it does not manage', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({ list: items(3), manageListExternally: true })
    type('/zzz')
    expect(rowLabels()).toHaveLength(3)
  })

  it('closes when the symbol is deleted and hands the text back', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({ list: items(3) })
    type('hello')
    expect(panel.isVisible).toBe(false)
    expect(setInputText).toHaveBeenCalledWith('hello')
  })

  it('removes the typed trigger from the composer after running a row', () => {
    const view = mount()
    attachTextarea(view.container)
    const list = items(3)
    openPanel({ list, triggerInfo: { type: 'input', position: 6 } })
    type('hello /ite')
    press('ArrowDown')
    press('Enter')
    expect(list[0].action.mock.calls[0][0].searchText).toBe('/ite')
    act(() => void vi.advanceTimersByTime(0))
    const update = setInputText.mock.calls.at(-1)?.[0]
    expect(typeof update).toBe('function')
    expect(update('hello /ite')).toBe('hello')
    expect(update('hello /other')).toBe('hello /other')
    act(() => void vi.advanceTimersByTime(0))
    expect(textarea.selectionStart).toBe(5)
  })

  it('leaves the composer alone when the trigger came from a button', () => {
    const view = mount()
    attachTextarea(view.container)
    const list = items(2)
    openPanel({ list, triggerInfo: { type: 'button' } })
    type('/ite')
    press('ArrowDown')
    press('Enter')
    act(() => void vi.advanceTimersByTime(10))
    expect(setInputText).not.toHaveBeenCalled()
  })

  it('shows the paging and menu hints when the footer is wide', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640)
    mount()
    openPanel({ list: items(2, (i) => ({ isMenu: i === 0 })) })
    const footer = screen.getByText('Pick one').parentElement!
    expect(domShape(footer)).toMatchSnapshot()
    width.mockRestore()
  })

  it('ignores typing while an input method is composing', () => {
    const view = mount()
    attachTextarea(view.container)
    openPanel({ list: items(3) })
    act(() => void textarea.dispatchEvent(new Event('compositionupdate', { bubbles: true })))
    type('/zzz')
    expect(rowLabels()).toHaveLength(3)
    textarea.value = '/item 2'
    textarea.setSelectionRange(7, 7)
    act(() => void textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })))
    act(() => void vi.advanceTimersByTime(60))
    expect(rowLabels()).toEqual(['Item 2Desc 2'])
  })

  it('lets the mouse in only after it moves', () => {
    mount()
    openPanel({ list: items(3) })
    expect(screen.getByTestId('rows').dataset.pointer).toBe('none')
    fireEvent.mouseMove(screen.getByTestId('rows'))
    expect(screen.getByTestId('rows').dataset.pointer).toBe('auto')
    press('ArrowDown')
    expect(screen.getByTestId('rows').dataset.pointer).toBe('none')
  })
})
