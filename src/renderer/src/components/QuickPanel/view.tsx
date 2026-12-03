/**
 * The quick panel above a composer: the rows of whatever panel was opened last, narrowed to what
 * is typed after the trigger symbol, with keyboard navigation (arrows, page keys, Ctrl/⌘ paging,
 * Ctrl/⌘ ←/→ through submenus) and a footer of key hints.
 *
 * It reads the panel from the provider and the typed text from `.inputbar textarea`; the only prop
 * is the composer's setter, used to take the typed trigger back out of the text.
 */
import { CaretRight, Check } from '@phosphor-icons/react'
import { DynamicVirtualList, type DynamicVirtualListRef } from '@renderer/components/VirtualList'
import { isMac } from '@renderer/config/constant'
import { useTimer } from '@renderer/hooks/useTimer'
import useUserTheme from '@renderer/hooks/useUserTheme'
import { classNames } from '@renderer/utils'
import { Flex } from 'antd'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { applyTriggerRemoval, composerTextarea, planTriggerRemoval, termOf, typedQuery } from './composer'
import { useQuickPanel } from './context'
import { narrowRows } from './matching'
import * as S from './styles'
import type { QuickPanelCloseAction, QuickPanelListItem, QuickPanelOpenOptions } from './types'

const SEARCH_DEBOUNCE_MS = 50
/** The footer shows the paging and submenu hints only from this width on. */
const WIDE_FOOTER_PX = 500
/** Closing for these reasons leaves the typed trigger in the composer. */
const KEEPS_TRIGGER = new Set(['outsideclick', 'esc', 'enter_empty', 'no_result'])
const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'])
const PAGING_KEY_LABEL = isMac ? '⌘' : 'Ctrl'
const rowHeight = () => S.ROW_HEIGHT

/** How the next highlight change scrolls: centred (opening), just into view (keys), or not at all. */
type ScrollIntent = 'center' | 'nearest' | 'none'

/** The row a navigation key moves the highlight to (-1: none). With `paging`, the arrows jump a page. */
function nextHighlight(key: string, at: number, count: number, pageSize: number, paging: boolean): number {
  if (count === 0) return -1
  const last = count - 1
  switch (key) {
    case 'ArrowUp':
      if (at <= 0) return last
      return paging ? Math.max(0, at - pageSize) : at - 1
    case 'ArrowDown':
      if (at < 0 || at === last) return 0
      return paging ? Math.min(last, at + pageSize) : at + 1
    case 'PageUp':
      return Math.max(0, (at < 0 ? count : at) - pageSize)
    case 'PageDown':
      return at < 0 ? Math.min(pageSize - 1, last) : Math.min(last, at + pageSize)
    default:
      return at
  }
}

/** One key hint of the footer: the keys, then what they do. */
function Hint({ keys, children }: { keys: ReactNode; children: ReactNode }) {
  return (
    <Flex align="center" gap={4}>
      {keys} {children}
    </Flex>
  )
}

/** The highlighted row, kept together with what it was chosen for so a new panel or search resets it. */
type Highlight = { opened: number; query: string; at: number }

interface Props {
  setInputText: Dispatch<SetStateAction<string>>
}

export function QuickPanelView({ setInputText }: Props) {
  const panel = useQuickPanel()
  const { t } = useTranslation()
  const accent = useUserTheme().colorPrimary
  const timers = useTimer()

  const [query, setQuery] = useState('')
  const [submenus, setSubmenus] = useState<QuickPanelOpenOptions[]>([])
  const [pagingHeld, setPagingHeld] = useState(false)
  const [pointerActive, setPointerActive] = useState(false)
  const [wideFooter, setWideFooter] = useState(false)

  const refs = {
    list: useRef<DynamicVirtualListRef | null>(null),
    body: useRef<HTMLDivElement | null>(null),
    footer: useRef<HTMLDivElement | null>(null)
  }
  const composing = useRef(false)
  const scrollIntent = useRef<ScrollIntent>('center')
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const term = termOf(query)
  const external = panel.manageListExternally
  const rows = useMemo(() => {
    if (!panel.isVisible && !panel.symbol) return []
    return external ? panel.list : narrowRows(panel.list, term)
  }, [panel.isVisible, panel.symbol, panel.list, external, term])

  // a new panel starts on its default row; a new search (of a list the panel filters) on none
  const [highlight, setHighlight] = useState<Highlight>({ opened: -1, query: '', at: -1 })
  if (highlight.opened !== panel.opened) {
    setHighlight({ opened: panel.opened, query, at: Math.min(panel.defaultIndex, rows.length - 1) })
  } else if (!external && highlight.query !== query) {
    setHighlight({ opened: panel.opened, query, at: -1 })
  }
  const at = Math.min(highlight.at, rows.length - 1)
  const moveTo = (next: number) => setHighlight((now) => ({ ...now, at: next }))

  const folded = !external && term.length > 0 && rows.length === 0

  /** Takes the typed trigger out of the composer: the whole of it, or only what follows the symbol. */
  const removeTrigger = useCallback(
    (withSymbol: boolean) => {
      const textarea = composerTextarea()
      const plan = textarea && planTriggerRemoval(textarea, withSymbol)
      if (!plan) return
      const typed = query
      setInputText((current) => {
        const text = current ?? ''
        const next = applyTriggerRemoval(text, plan, typed)
        if (next === text) return text
        const caret = Math.min(Math.max(plan.from, 0), text.length)
        const putCaret = () => {
          const input = composerTextarea()
          input?.focus()
          input?.setSelectionRange(caret, caret)
        }
        timers.setTimeoutTimer('quickpanel_focus', putCaret, 0)
        return next
      })
      setQuery('')
    },
    [query, setInputText, timers]
  )

  const closePanel = useCallback(
    (reason: QuickPanelCloseAction) => {
      panel.close(reason)
      setSubmenus([])
      scrollIntent.current = 'center'
      const textarea = composerTextarea()
      // the symbol was deleted: hand the composer its text as it now reads
      if (reason === 'delete-symbol') return textarea && setInputText(textarea.value)
      if (reason && !KEEPS_TRIGGER.has(reason) && panel.triggerInfo?.type === 'input') {
        timers.setTimeoutTimer('quickpanel_deferred_clear', () => removeTrigger(true), 0)
      }
    },
    [panel, removeTrigger, setInputText, timers]
  )

  /** Runs a row; a submenu row keeps this panel to come back to, any other row closes it. */
  const runRow = useCallback(
    (row: QuickPanelListItem, reason: QuickPanelCloseAction) => {
      if (row.disabled) return
      row.action?.({ context: panel, action: reason, item: row, searchText: query })
      if (!row.isMenu) return closePanel(reason)
      const { title, list, symbol, pageSize } = panel
      setSubmenus((stack) => [...stack, { title, list, symbol, pageSize, defaultIndex: at }])
      removeTrigger(false)
    },
    [panel, query, at, removeTrigger, closePanel]
  )

  // what was typed after the trigger symbol, read from the composer while the panel is open
  useEffect(() => {
    const textarea = panel.isVisible ? composerTextarea() : null
    if (!textarea) return
    const onInput = (event: Event) => {
      if (composing.current) return
      const typed = typedQuery(event.target as HTMLTextAreaElement)
      if (typed === null) return closePanel('delete-symbol')
      if (searchTimer.current) clearTimeout(searchTimer.current)
      searchTimer.current = setTimeout(() => setQuery(typed), SEARCH_DEBOUNCE_MS)
    }
    const listeners: Array<[string, (event: Event) => void]> = [
      ['input', onInput],
      ['compositionupdate', () => void (composing.current = true)],
      [
        'compositionend',
        (event) => {
          composing.current = false
          onInput(event)
        }
      ]
    ]
    for (const [name, listener] of listeners) textarea.addEventListener(name, listener)
    return () => {
      for (const [name, listener] of listeners) textarea.removeEventListener(name, listener)
    }
  }, [panel.isVisible, closePanel])

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    },
    []
  )

  // the search is forgotten once the closed panel has slid away
  useEffect(() => {
    if (panel.isVisible) return
    const forget = setTimeout(() => setQuery(''), 200)
    return () => clearTimeout(forget)
  }, [panel.isVisible])

  useLayoutEffect(() => {
    if (at < 0 || scrollIntent.current === 'none' || !refs.list.current) return
    refs.list.current.scrollToIndex(at, { align: scrollIntent.current === 'nearest' ? 'auto' : 'center' })
    scrollIntent.current = 'none'
  }, [at, refs.list])

  // keys and clicks are taken from the whole window while the panel is open; the handlers read the
  // current render through a ref so they are registered once per opening
  const onKeyDown = (event: KeyboardEvent) => {
    const held = isMac ? event.metaKey : event.ctrlKey
    if (held) setPagingHeld(true)
    const paging = pagingHeld || held
    const swallow = () => {
      event.preventDefault()
      event.stopPropagation()
      setPointerActive(false)
    }

    if (MOVE_KEYS.has(event.key)) {
      swallow()
      scrollIntent.current = 'nearest'
      moveTo(nextHighlight(event.key, at, rows.length, panel.pageSize, paging && event.key.startsWith('Arrow')))
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (!paging) return
      swallow()
      const back = event.key === 'ArrowLeft'
      const previous = submenus.at(-1)
      if (back ? !previous : !rows[at]?.isMenu) return
      scrollIntent.current = 'center'
      removeTrigger(false)
      if (!back) return runRow(rows[at], 'enter')
      setSubmenus(submenus.slice(0, -1))
      panel.open(previous!)
    } else if (event.key === 'Enter' || event.key === 'NumpadEnter') {
      // composing text, or nothing left to choose: the composer gets the key (to send, for one)
      if (composing.current || (term.length > 0 && rows.length === 0)) return
      const modified = event.ctrlKey || event.metaKey || event.altKey
      if (event.shiftKey && !modified) return setPointerActive(false)
      if (modified) return swallow()
      if (!rows[at]) return closePanel('enter_empty')
      swallow()
      runRow(rows[at], 'enter')
    } else if (event.key === 'Escape') {
      swallow()
      closePanel('esc')
    }
  }
  const onKeyUp = (event: KeyboardEvent) => {
    if (!(isMac ? event.metaKey : event.ctrlKey)) setPagingHeld(false)
  }
  const onWindowClick = (event: MouseEvent) => {
    const clicked = event.target as HTMLElement
    if (clicked.closest('#inputbar') || refs.body.current?.contains(clicked) !== false) return
    closePanel('outsideclick')
  }
  const handlers = useRef({ onKeyDown, onKeyUp, onWindowClick })
  useLayoutEffect(() => {
    handlers.current = { onKeyDown, onKeyUp, onWindowClick }
  })

  useEffect(() => {
    if (!panel.isVisible) return
    const bindings = [
      ['keydown', (event: Event) => handlers.current.onKeyDown(event as KeyboardEvent)],
      ['keyup', (event: Event) => handlers.current.onKeyUp(event as KeyboardEvent)],
      ['click', (event: Event) => handlers.current.onWindowClick(event as MouseEvent)]
    ] as const
    for (const [name, listener] of bindings) window.addEventListener(name, listener, true)
    return () => {
      for (const [name, listener] of bindings) window.removeEventListener(name, listener, true)
    }
  }, [panel.isVisible])

  useEffect(() => {
    const footer = refs.footer.current
    if (!panel.isVisible || !footer) return
    const measure = () => setWideFooter(footer.clientWidth >= WIDE_FOOTER_PX)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [panel.isVisible, refs.footer])

  const renderRow = useCallback(
    (row: QuickPanelListItem, index: number) => (
      <S.Row
        className={classNames({ focused: index === at, selected: row.isSelected, disabled: row.disabled })}
        data-id={index}
        onClick={(event) => {
          event.stopPropagation()
          runRow(row, 'click')
        }}>
        <S.RowStart>
          <S.RowIcon>{row.icon}</S.RowIcon>
          <S.RowLabel>{row.label}</S.RowLabel>
        </S.RowStart>
        <S.RowEnd>
          {row.description && <S.RowDescription>{row.description}</S.RowDescription>}
          <S.RowMark>
            {row.suffix || (row.isSelected ? <Check /> : row.isMenu && !row.disabled && <CaretRight />)}
          </S.RowMark>
        </S.RowEnd>
      </S.Row>
    ),
    [at, runRow]
  )

  const pagingKey = (
    <span style={{ color: `var(${pagingHeld ? '--color-primary' : '--color-text-3'})` }}>{PAGING_KEY_LABEL}</span>
  )
  const hasSubmenus = submenus.length > 0 || rows.some((row) => row.isMenu)

  return (
    <S.Frame
      className={panel.isVisible ? 'visible' : ''}
      data-testid="quick-panel"
      $rows={panel.pageSize}
      $folded={folded}
      $tint={accent.alpha(0.15).toString()}
      $tintStrong={accent.alpha(0.2).toString()}>
      <S.Body
        ref={refs.body}
        onMouseMove={() => {
          scrollIntent.current = 'center'
          if (!pointerActive) setPointerActive(true)
        }}>
        {folded ? (
          <S.Empty>{t('settings.quickPanel.noResult', 'No results')}</S.Empty>
        ) : (
          <DynamicVirtualList
            ref={refs.list}
            list={rows}
            size={Math.min(panel.pageSize, rows.length) * S.ROW_HEIGHT}
            estimateSize={rowHeight}
            overscan={5}
            scrollerStyle={{ pointerEvents: pointerActive ? 'auto' : 'none' }}>
            {renderRow}
          </DynamicVirtualList>
        )}
        <S.Footer ref={refs.footer}>
          <S.FooterTitle>{panel.title || ''}</S.FooterTitle>
          <S.FooterHints>
            <span>ESC {t('settings.quickPanel.close')}</span>
            <Hint keys="▲▼">{t('settings.quickPanel.select')}</Hint>
            {wideFooter && <Hint keys={<>{pagingKey}+ ▲▼</>}>{t('settings.quickPanel.page')}</Hint>}
            {wideFooter && hasSubmenus && (
              <Hint keys={<>{pagingKey}+ ◀︎▶︎</>}>
                {t('settings.quickPanel.back')}/{t('settings.quickPanel.forward')}
              </Hint>
            )}
            <Hint keys="↩︎">{t('settings.quickPanel.confirm')}</Hint>
          </S.FooterHints>
        </S.Footer>
      </S.Body>
    </S.Frame>
  )
}
