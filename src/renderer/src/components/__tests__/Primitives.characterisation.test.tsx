/**
 * Characterisation of the small shared components, with the props their callers pass: Selector,
 * HorizontalScrollContainer, Scrollbar, ListItem, CustomCollapse, ContextMenu, DividerWithText,
 * IndicatorLight, Spinner, ExpandableText, ErrorBoundary, ConfirmDialog, the tooltip icons,
 * OpenAIAlert, SkeletonSpan, ActionIconButton, CollapsibleSearchBar, PageLoading and
 * MarkdownEditor. Recorded on the code inherited from the fork.
 */
import i18n from '@renderer/i18n'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import OpenAIAlert from '../Alert/OpenAIAlert'
import { ActionIconButton } from '../Buttons'
import CollapsibleSearchBar from '../CollapsibleSearchBar'
import ConfirmDialog from '../ConfirmDialog'
import ContextMenu from '../ContextMenu'
import CustomCollapse from '../CustomCollapse'
import DividerWithText from '../DividerWithText'
import { ErrorBoundary } from '../ErrorBoundary'
import ExpandableText from '../ExpandableText'
import HorizontalScrollContainer from '../HorizontalScrollContainer'
import IndicatorLight from '../IndicatorLight'
import ListItem from '../ListItem'
import MarkdownEditor from '../MarkdownEditor'
import PageLoading from '../PageLoading'
import Scrollbar from '../Scrollbar'
import Selector from '../Selector'
import { SkeletonSpan } from '../Skeleton/InlineSkeleton'
import Spinner from '../Spinner'
import { HelpTooltip, InfoTooltip, WarnTooltip } from '../TooltipIcons'
import { domShape, texts } from './helpers/domShape'

const observed = vi.hoisted(() => [] as Array<() => void>)

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        observed.push(callback)
      }
      observe() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ''
  localStorage.clear()
})

const style = (element: Element) => window.getComputedStyle(element)

describe('Selector', () => {
  const options = [
    { label: 'English', value: 'en-US' },
    { label: '中文', value: 'zh-CN' }
  ]

  it('shows the label of the value and changes it from the menu', async () => {
    const onChange = vi.fn()
    const view = render(<Selector size={14} value="zh-CN" onChange={onChange} options={options} />)
    const trigger = view.container.firstElementChild!
    expect(domShape(trigger)).toMatchSnapshot()
    expect(style(trigger).fontSize).toBe('14px')
    fireEvent.click(trigger)
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['English', '中文'])
    expect(items.map((item) => item.querySelector('svg') !== null)).toEqual([false, true])
    fireEvent.click(items[0])
    expect(onChange).toHaveBeenCalledWith('en-US')
  })

  it('falls back to no label for an unknown value', () => {
    const view = render(<Selector value="xx" onChange={vi.fn()} options={options} />)
    expect(view.container.firstElementChild!.textContent).toBe('')
    expect(style(view.container.firstElementChild!).fontSize).toBe('13px')
  })
})

describe('HorizontalScrollContainer', () => {
  function sized(element: HTMLElement, sizes: { scrollWidth: number; clientWidth: number; scrollLeft?: number }) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: sizes.scrollWidth })
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: sizes.clientWidth })
    Object.defineProperty(element, 'scrollLeft', { configurable: true, value: sizes.scrollLeft ?? 0, writable: true })
  }

  it('offers a scroll button while the content overflows', () => {
    const view = render(
      <HorizontalScrollContainer dependencies={[1]} gap="6px" className="tab-scroll-container">
        <span>one</span>
        <span>two</span>
      </HorizontalScrollContainer>
    )
    const outer = view.container.firstElementChild as HTMLElement
    const content = outer.firstElementChild as HTMLElement
    expect(outer.className).toContain('tab-scroll-container')
    expect(outer.querySelector('.scroll-right-button')).toBeNull()

    sized(content, { scrollWidth: 500, clientWidth: 200 })
    Object.defineProperty(outer, 'clientWidth', { configurable: true, value: 200 })
    act(() => observed.at(-1)!())
    const button = outer.querySelector('.scroll-right-button') as HTMLElement
    expect(button).not.toBeNull()
    content.scrollBy = vi.fn()
    fireEvent.click(button)
    expect(content.scrollBy).toHaveBeenCalledWith({ left: 200, behavior: 'smooth' })

    sized(content, { scrollWidth: 500, clientWidth: 200, scrollLeft: 300 })
    act(() => void content.dispatchEvent(new Event('scroll')))
    expect(outer.querySelector('.scroll-right-button')).toBeNull()
    expect(domShape(outer)).toMatchSnapshot()
  })
})

describe('Scrollbar', () => {
  it('passes its attributes on and reports scrolls', () => {
    const onScroll = vi.fn()
    const ref = { current: null as HTMLDivElement | null }
    const view = render(
      <Scrollbar ref={ref} className="list" style={{ height: 40 }} data-x="1" onScroll={onScroll}>
        <p>content</p>
      </Scrollbar>
    )
    const scroller = view.container.firstElementChild as HTMLElement
    expect(ref.current).toBe(scroller)
    expect(domShape(scroller)).toMatchSnapshot()
    expect(scroller.style.height).toBe('40px')
    fireEvent.scroll(scroller)
    fireEvent.scroll(scroller)
    expect(onScroll).toHaveBeenCalledTimes(2)
  })
})

describe('ListItem', () => {
  it('shows icon, title, subtitle and right content', () => {
    const onClick = vi.fn()
    const view = render(
      <ListItem
        active
        title="MCP Servers"
        subtitle="3 running"
        icon={<i data-icon />}
        rightContent={<b>›</b>}
        onClick={onClick}
      />
    )
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    fireEvent.click(view.container.firstElementChild!)
    expect(onClick).toHaveBeenCalled()
  })
})

describe('CustomCollapse', () => {
  it('starts open, folds on click and reports the open panels', () => {
    const onChange = vi.fn()
    const view = render(
      <CustomCollapse label="Models" extra={<span>3</span>} onChange={onChange} style={{ marginTop: 4 }}>
        <p>body</p>
      </CustomCollapse>
    )
    const header = view.container.querySelector('.ant-collapse-header') as HTMLElement
    expect(header.style.borderTopLeftRadius).toBe('2px')
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    fireEvent.click(header)
    expect(onChange).toHaveBeenLastCalledWith([])
    expect((view.container.querySelector('.ant-collapse-header') as HTMLElement).style.borderRadius).toBe('2px')
  })

  it('can start folded', () => {
    const view = render(
      <CustomCollapse label="L" extra={null} defaultActiveKey={[]} styles={{ body: { padding: 2 } }}>
        <p>body</p>
      </CustomCollapse>
    )
    expect(view.container.querySelector('.ant-collapse-item-active')).toBeNull()
  })
})

describe('ContextMenu', () => {
  it('offers copy and quote for the selection, without code line numbers', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const quote = vi.fn()
    ;(window as any).api = { quoteToMainWindow: quote }
    ;(window as any).toast = { success: vi.fn(), error: vi.fn() }
    const view = render(
      <ContextMenu>
        <div data-testid="area">
          <div className="line">
            <span className="line-number">1</span>
            <span>const a = 1</span>
          </div>
          <div className="line">
            <span className="line-number">2</span>
            <span>const b = 2</span>
          </div>
        </div>
      </ContextMenu>
    )
    const area = screen.getByTestId('area')
    const range = document.createRange()
    range.selectNodeContents(area)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    fireEvent.contextMenu(area)
    const items = await screen.findAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual(['common.copy', 'chat.message.quote'])
    fireEvent.click(items[0])
    expect(writeText).toHaveBeenCalledWith('const a = 1\nconst b = 2')
    view.unmount()
  })
})

describe('presentational pieces', () => {
  it('render as before', () => {
    const shapes = {
      divider: render(<DividerWithText text="Servers" style={{ margin: 4 }} />).container.firstElementChild,
      light: render(<IndicatorLight color="green" />).container.firstElementChild,
      spinner: render(<Spinner text="Searching" />).container.firstElementChild,
      skeleton: render(<SkeletonSpan width="120px" />).container.firstElementChild,
      button: render(
        <ActionIconButton active onClick={vi.fn()}>
          <i className="icon" />
        </ActionIconButton>
      ).container.firstElementChild,
      help: render(<HelpTooltip title="help" />).container.firstElementChild,
      info: render(<InfoTooltip title="info" iconSize={16} />).container.firstElementChild,
      warn: render(<WarnTooltip title="warn" />).container.firstElementChild
    }
    expect(
      Object.fromEntries(Object.entries(shapes).map(([name, element]) => [name, domShape(element)]))
    ).toMatchSnapshot()
    expect(style(shapes.light!).backgroundColor).toBe('rgb(34, 197, 94)')
    expect(style(shapes.light!).width).toBe('8px')
  })

  it('IndicatorLight follows its size, shadow and animation flags', () => {
    const light = render(<IndicatorLight color="#ff0000" size={6} shadow={false} animation={false} />).container
      .firstElementChild!
    expect([style(light).width, style(light).boxShadow, style(light).animation]).toEqual(['6px', 'none', 'none'])
  })
})

describe('ExpandableText', () => {
  it('folds long text into one line until expanded', () => {
    const view = render(<ExpandableText text="A long model description" />)
    expect(texts(view.container, 'button')).toEqual(['common.expand'])
    fireEvent.click(screen.getByText('common.expand'))
    expect(texts(view.container, 'button')).toEqual(['common.collapse'])
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
  })
})

describe('ErrorBoundary', () => {
  it('shows the error with devtools and reload buttons', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const toggle = vi.fn()
    const reload = vi.fn()
    ;(window as any).api = { devTools: { toggle }, reload }
    const Broken = () => {
      throw new Error('boom')
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    )
    expect(screen.getByText('error.boundary.default.message')).toBeInTheDocument()
    fireEvent.click(screen.getByText('error.boundary.default.devtools'))
    fireEvent.click(screen.getByText('error.boundary.default.reload'))
    expect(toggle).toHaveBeenCalled()
    expect(reload).toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('uses a given fallback', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const Broken = () => {
      throw new Error('boom')
    }
    render(
      <ErrorBoundary fallbackComponent={({ error }) => <p>fallback {(error as Error).message}</p>}>
        <Broken />
      </ErrorBoundary>
    )
    expect(screen.getByText('fallback boom')).toBeInTheDocument()
    quiet.mockRestore()
  })
})

describe('ConfirmDialog', () => {
  it('asks at the given point and answers', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(<ConfirmDialog x={10} y={20} message="Paste as file?" onConfirm={onConfirm} onCancel={onCancel} />)
    expect(domShape(Array.from(document.body.children).filter((el) => !el.matches('div:empty')))).toMatchSnapshot()
    const [cancel, confirm] = Array.from(document.body.querySelectorAll('button'))
    fireEvent.click(confirm)
    fireEvent.click(cancel)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('OpenAIAlert', () => {
  it('stays closed once dismissed', () => {
    const view = render(<OpenAIAlert />)
    expect(view.container.textContent).toBe('settings.provider.openai.alert')
    localStorage.setItem('openai_alert_closed', '1')
    cleanup()
    expect(render(<OpenAIAlert />).container.innerHTML).toBe('')
  })
})

describe('CollapsibleSearchBar', () => {
  it('opens from its icon, searches, and closes when cleared', () => {
    const onSearch = vi.fn()
    const view = render(<CollapsibleSearchBar onSearch={onSearch} />)
    const input = view.container.querySelector('input')!
    // the last icon is the one that opens the bar (the other one sits in the input)
    fireEvent.click(Array.from(view.container.querySelectorAll('svg')).at(-1)!)
    fireEvent.change(input, { target: { value: 'fetch' } })
    expect(onSearch).toHaveBeenLastCalledWith('fetch')
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onSearch).toHaveBeenLastCalledWith('')
    expect(input.placeholder).toBe('common.search')
  })
})

describe('PageLoading', () => {
  it('adds the long-wait hint after six seconds', () => {
    vi.useFakeTimers()
    const view = render(<PageLoading />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    const hint = screen.getByText('common.loading_long_hint')
    expect(style(hint).opacity).toBe('0')
    act(() => void vi.advanceTimersByTime(6000))
    expect(style(screen.getByText('common.loading_long_hint')).opacity).toBe('1')
  })
})

describe('MarkdownEditor', () => {
  it('edits markdown next to its preview', () => {
    const onChange = vi.fn()
    const view = render(<MarkdownEditor value="**bold**" onChange={onChange} height="200px" />)
    expect(view.container.querySelector('strong')?.textContent).toBe('bold')
    const textarea = view.container.querySelector('textarea')!
    expect(textarea.placeholder).toBe('markdownEditor.placeholder')
    fireEvent.change(textarea, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(view.container.querySelector('.markdown')?.textContent).toBe(
      'settings.provider.notes.markdown_editor_default_value'
    )
    expect((view.container.firstElementChild as HTMLElement).style.height).toBe('200px')
    view.rerender(<MarkdownEditor value="# Title" onChange={onChange} placeholder="Write" />)
    expect(view.container.querySelector('h1')?.textContent).toBe('Title')
    expect(view.container.querySelector('textarea')!.placeholder).toBe('Write')
  })
})
