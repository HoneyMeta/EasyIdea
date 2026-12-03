import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  searchPanelOpen,
  SearchQuery,
  setSearchQuery
} from '@codemirror/search'
import { CaretDown, CaretUp, X } from '@phosphor-icons/react'
import type { Extension } from '@uiw/react-codemirror'
import { EditorView, type Panel } from '@uiw/react-codemirror'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import styled, { css } from 'styled-components'

function computeMatchSummary(view: EditorView, query: SearchQuery) {
  if (!query.valid || !query.search) {
    return { activeIndex: 0, total: 0 }
  }

  const selection = view.state.selection.main
  const cursor = query.getCursor(view.state)
  let next = cursor.next()
  let total = 0
  let activeIndex = 0
  let fallbackIndex = 0

  while (!next.done) {
    total += 1

    if (next.value.from === selection.from && next.value.to === selection.to) {
      activeIndex = total
    }

    if (fallbackIndex === 0 && next.value.from >= selection.from) {
      fallbackIndex = total
    }

    next = cursor.next()
  }

  return {
    activeIndex: activeIndex || fallbackIndex || (total > 0 ? 1 : 0),
    total
  }
}

function updateSearchQuery(view: EditorView, partial: Partial<SearchQuery>, currentQuery: SearchQuery) {
  const nextQuery = new SearchQuery({
    search: partial.search ?? currentQuery.search,
    caseSensitive: partial.caseSensitive ?? currentQuery.caseSensitive,
    regexp: partial.regexp ?? currentQuery.regexp,
    wholeWord: partial.wholeWord ?? currentQuery.wholeWord,
    replace: partial.replace ?? currentQuery.replace,
    literal: partial.literal ?? currentQuery.literal
  })

  view.dispatch({ effects: setSearchQuery.of(nextQuery) })
}

interface CodeEditorSearchPanelProps {
  view: EditorView
  query: SearchQuery
}

function CodeEditorSearchPanel({ view, query }: CodeEditorSearchPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [matchSummary, setMatchSummary] = useState(() => computeMatchSummary(view, query))

  useEffect(() => {
    const runner = () => {
      setMatchSummary(computeMatchSummary(view, query))
    }

    const requestIdle =
      typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback.bind(window) : null
    const cancelIdle = typeof window.cancelIdleCallback === 'function' ? window.cancelIdleCallback.bind(window) : null

    if (requestIdle) {
      const callbackId = requestIdle(runner, { timeout: 150 })
      return () => cancelIdle?.(callbackId)
    }

    const timer = window.setTimeout(runner, 0)
    return () => window.clearTimeout(timer)
  }, [query, view, view.state])

  const countLabel = useMemo(
    () => `${matchSummary.activeIndex} of ${matchSummary.total}`,
    [matchSummary.activeIndex, matchSummary.total]
  )

  const goToPrevious = () => {
    findPrevious(view)
    view.focus()
  }

  const goToNext = () => {
    findNext(view)
    view.focus()
  }

  const closePanel = () => {
    closeSearchPanel(view)
    view.focus()
  }

  const mainFieldProps = { ['main-field']: 'true' } as Record<string, string>

  return (
    <SearchPanelRoot
      onKeyDown={(event) => {
        // Escape closes; Enter goes to the next match, Shift+Enter to the previous one
        const action =
          event.key === 'Escape'
            ? closePanel
            : event.key === 'Enter'
              ? event.shiftKey
                ? goToPrevious
                : goToNext
              : null
        if (!action) return
        event.preventDefault()
        action()
      }}>
      <SearchField
        {...mainFieldProps}
        ref={inputRef}
        value={query.search}
        onChange={(event) => updateSearchQuery(view, { search: event.target.value }, query)}
        placeholder="Find"
        autoComplete="off"
        spellCheck={false}
      />
      <Toolbar>
        <ToggleButton
          $active={query.caseSensitive}
          title="Match Case"
          type="button"
          onClick={() => updateSearchQuery(view, { caseSensitive: !query.caseSensitive }, query)}>
          Aa
        </ToggleButton>
        <ToggleButton
          $active={query.wholeWord}
          title="Match Whole Word"
          type="button"
          onClick={() => updateSearchQuery(view, { wholeWord: !query.wholeWord }, query)}>
          ab
        </ToggleButton>
        <ToggleButton
          $active={query.regexp}
          title="Use Regular Expression"
          type="button"
          onClick={() => updateSearchQuery(view, { regexp: !query.regexp }, query)}>
          .*
        </ToggleButton>
      </Toolbar>
      <CountLabel>{countLabel}</CountLabel>
      <IconButton type="button" onClick={goToPrevious} title="Previous Match">
        <CaretUp size={14} />
      </IconButton>
      <IconButton type="button" onClick={goToNext} title="Next Match">
        <CaretDown size={14} />
      </IconButton>
      <Divider />
      <IconButton type="button" onClick={closePanel} title="Close">
        <X size={14} />
      </IconButton>
    </SearchPanelRoot>
  )
}

function createCodeEditorSearchPanel(view: EditorView): Panel {
  const dom = document.createElement('div')
  const root = createRoot(dom)

  const render = () => {
    root.render(<CodeEditorSearchPanel view={view} query={getSearchQuery(view.state)} />)
  }

  render()

  return {
    dom,
    top: true,
    update() {
      render()
    },
    destroy() {
      root.unmount()
    }
  }
}

export function createCodeEditorSearchExtensions(): Extension[] {
  return [
    search({
      top: true,
      createPanel: createCodeEditorSearchPanel
    }),
    EditorView.theme({
      '.cm-panels-top': {
        justifyContent: 'flex-end',
        padding: '8px 12px 0',
        border: 'none',
        background: 'transparent'
      },
      '.cm-panels.cm-panels-top': { borderBottom: 'none' },
      '.cm-searchMatch': {
        backgroundColor: 'rgba(255, 186, 124, 0.38)',
        border: 'none'
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: 'rgba(255, 186, 124, 0.75)'
      }
    })
  ]
}

export function openCodeEditorSearchPanel(view: EditorView | null | undefined) {
  if (!view) {
    return
  }

  if (searchPanelOpen(view.state)) {
    closeSearchPanel(view)
    view.focus()
    return
  }

  openSearchPanel(view)

  const focusField = () => {
    const input = view.dom.querySelector<HTMLInputElement>('[main-field="true"]')
    if (!input) {
      return false
    }
    input.focus()
    input.select()
    return true
  }

  // the panel renders through React: give it a frame, or two
  requestAnimationFrame(() => focusField() || requestAnimationFrame(focusField))
}

const SearchPanelRoot = styled.div`
  display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 6px 8px;
  border: 1px solid var(--color-border); border-radius: 10px;
  background: color-mix(in srgb, var(--color-background) 94%, rgba(255, 255, 255, 0.04) 6%);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.12);
`

const SearchField = styled.input`
  width: 220px; height: 28px; padding: 0 10px; border: none; border-radius: 6px; outline: none;
  background: var(--color-background-soft); color: var(--color-text); font-size: 12px;
  &::placeholder { color: var(--color-text-3); }
`

const Toolbar = styled.div`
  display: inline-flex; align-items: center; gap: 4px;
`

/** The square buttons of the panel: 28px, borderless, highlighted on hover. */
const panelButton = css`
  display: inline-flex; align-items: center; justify-content: center;
  height: 28px; border: none; border-radius: 6px; cursor: pointer;
  &:hover { background: var(--color-background-soft); color: var(--color-text); }
`

const ToggleButton = styled.button<{ $active: boolean }>`
  ${panelButton}
  min-width: 28px; padding: 0 8px; font-size: 12px; font-weight: 600;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-3)')};
`

const CountLabel = styled.div`
  min-width: 54px; text-align: center; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--color-text-2);
`

const IconButton = styled.button`
  ${panelButton}
  width: 28px; background: transparent; color: var(--color-text-3);
`

const Divider = styled.div`
  width: 1px; height: 16px; background: var(--color-border);
`
