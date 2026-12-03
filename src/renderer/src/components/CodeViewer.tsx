import { loggerService } from '@logger'
import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import { useCodeHighlight } from '@renderer/hooks/useCodeHighlight'
import { useSettings } from '@renderer/hooks/useSettings'
import { getReactStyleFromToken } from '@renderer/utils/shiki'
import { uuid } from '@renderer/utils/uuid'
import { useVirtualizer } from '@tanstack/react-virtual'
import { debounce } from 'lodash'
import type { CSSProperties, RefObject } from 'react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ThemedToken } from 'shiki/core'
import styled from 'styled-components'

const logger = loggerService.withContext('CodeViewer')

/** Rows rendered beyond the visible ones, above and below. */
const OVERSCAN = 20
/** Highlighting follows the rendered rows; it may lag a little while a reply streams in. */
const HIGHLIGHT_DELAY_MS = 300
const SELECTION_DELAY_MS = 100

/** A position in the code: row index and character offset in that row. */
interface CodePoint {
  line: number
  offset: number
}

interface CodeRange {
  from: CodePoint
  to: CodePoint
}

/**
 * Where a DOM selection boundary falls in the code. The row is the nearest element with a data-index; a
 * boundary on a line number counts as no position (the number is not part of the code). Within a text node
 * the offset counts the characters of the row before it; an element boundary counts the first `offset`
 * characters of the element's text.
 */
function codePointAt(node: Node, offset: number): CodePoint | null {
  let row: Element | null = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  while (row && !row.hasAttribute('data-index')) {
    if (row.classList?.contains('line-number')) {
      row = null
      break
    }
    row = row.parentElement
  }
  if (!row) {
    logger.warn('Could not find data-index element', { nodeName: node.nodeName, nodeType: node.nodeType })
    return null
  }

  const line = Number.parseInt(row.getAttribute('data-index') || '0', 10)
  if (node.nodeType === Node.ELEMENT_NODE) {
    return { line, offset: ((node as Element).textContent ?? '').slice(0, offset).length }
  }
  if (node.nodeType !== Node.TEXT_NODE) return { line, offset: 0 }

  let before = 0
  const texts = document.createTreeWalker(row.querySelector('.line-content') ?? row, NodeFilter.SHOW_TEXT)
  for (let text = texts.nextNode(); text; text = texts.nextNode()) {
    if (text === node) return { line, offset: before + offset }
    before += text.textContent?.length ?? 0
  }
  return { line, offset: before }
}

/** The text of the code from one point to another, rows joined with newlines. */
function codeBetween(lines: string[], { from, to }: CodeRange): string {
  const picked: string[] = []
  for (let line = from.line; line <= to.line; line++) {
    const text = lines[line] || ''
    picked.push(text.slice(line === from.line ? from.offset : 0, line === to.line ? to.offset : undefined))
  }
  return picked.join('\n')
}

/**
 * Selections inside the viewer, in code positions. The virtual list drops rows that scroll out of view, so a
 * long selection is remembered (on scroll) by row and offset; a folded viewer copies the remembered range from
 * the code itself, and asks to unfold when a selection spans rows.
 */
function useCodeSelection(
  scrollerRef: RefObject<HTMLDivElement | null>,
  lines: string[],
  expanded: boolean,
  askToUnfold?: () => void
) {
  const remembered = useRef<CodeRange | null>(null)

  /** The selection when it is not empty and lies in this viewer, else null. */
  const ownSelection = useCallback((): Selection | null => {
    const { current: scroller } = scrollerRef
    const found = window.getSelection()
    if (!scroller || !found || found.rangeCount === 0 || found.isCollapsed) return null
    return scroller.contains(found.getRangeAt(0).commonAncestorContainer) ? found : null
  }, [scrollerRef])

  const current = useCallback((): CodeRange | null => {
    const own = ownSelection()
    if (!own) return null
    const { startContainer, startOffset, endContainer, endOffset } = own.getRangeAt(0)
    const from = codePointAt(startContainer, startOffset)
    const to = codePointAt(endContainer, endOffset)
    if (from && to) return { from, to }
    logger.warn('saveSelection failed', { hasStart: Boolean(from), hasEnd: Boolean(to) })
    return null
  }, [ownSelection])

  const rememberOnScroll = useCallback(() => {
    const range = current()
    if (range) remembered.current = range
  }, [current])

  // copying from a folded viewer: the rows of the selection may not all be rendered
  useEffect(() => {
    const { current: scroller } = scrollerRef
    if (!scroller) return
    const onCopy = (event: ClipboardEvent) => {
      if (expanded || !ownSelection()) return
      const range = remembered.current ?? current()
      const { clipboardData } = event
      if (!range) return
      if (!clipboardData) return logger.warn('No clipboard data on the copy event; the browser copies the selection')
      clipboardData.setData('text/plain', codeBetween(lines, range))
      event.preventDefault()
    }
    scroller.addEventListener('copy', onCopy)
    return () => scroller.removeEventListener('copy', onCopy)
  }, [scrollerRef, ownSelection, current, expanded, lines])

  useEffect(() => {
    const onSelectionChange = debounce(() => {
      if (!ownSelection()) {
        remembered.current = null
        return
      }
      if (expanded || !askToUnfold) return
      const range = current()
      if (range && range.to.line > range.from.line) askToUnfold()
    }, SELECTION_DELAY_MS)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange)
      onSelectionChange.cancel()
    }
  }, [ownSelection, current, expanded, askToUnfold])

  return rememberOnScroll
}

interface ViewerProps {
  value: string
  /** Code language; case-insensitive, Shiki aliases work (c#, objective-c++, ...). */
  language: string
  /** Called with the scroll height when it may have changed. */
  onHeightChange?(scrollHeight: number): void
  /** Maximum height while folded. */
  maxHeight?: number | string
  /** Line numbers; the app setting when left out. */
  options?: { lineNumbers?: boolean }
  /** Added to the `code-viewer` class. */
  className?: string
  /** Folded views scroll inside maxHeight; unfolded ones show every row. @default true */
  expanded?: boolean
  /** @default true */
  wrapped?: boolean
  /** Called when a folded view gets a selection over several rows. */
  onRequestExpand?(): void
}

/**
 * Read-only highlighted code with Shiki, for code blocks while they stream in and for tool and error details.
 * Rows render through a virtual list and are highlighted as they come into view, so pages with many long
 * blocks stay responsive.
 */
const CodeViewer = memo(function CodeViewer({
  value,
  language,
  onHeightChange,
  maxHeight,
  options,
  className,
  expanded = true,
  wrapped = true,
  onRequestExpand
}: ViewerProps) {
  const settings = useSettings()
  const codeStyle = useCodeStyle()
  const themeRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [viewerId] = useState(() => `${Date.now()}-${uuid()}`)

  const fontSize = settings.fontSize - 1
  const rowHeight = Math.round(fontSize * 1.6)
  const numbered = options?.lineNumbers ?? settings.codeShowLineNumbers
  const lines = useMemo(() => (typeof value === 'string' ? value.trimEnd().split('\n') : []), [value])
  const gutter = numbered ? Math.max(String(lines.length).length, 1) : 0

  // the theme's class and colours (and the scrollbar colour of a dark or light theme) go on the outer element
  useLayoutEffect(() => {
    let current = true
    const dark = codeStyle.isShikiThemeDark
    codeStyle.getShikiPreProperties(language).then((pre) => {
      const element = themeRef.current
      if (!current || !element) return
      element.className = `${pre.class || 'shiki'} code-viewer ${className ?? ''}`
      element.classList.add(dark ? 'shiki-dark' : 'shiki-light')
      if (pre.style) element.style.cssText += `${pre.style}`
    })
    return () => {
      current = false
    }
  }, [codeStyle.getShikiPreProperties, codeStyle.isShikiThemeDark, language, className])

  const list = useVirtualizer({
    count: lines.length,
    getScrollElement: useCallback(() => scrollerRef.current, []),
    getItemKey: useCallback((index: number) => `${viewerId}-${index}`, [viewerId]),
    estimateSize: useCallback(() => rowHeight, [rowHeight]),
    overscan: OVERSCAN
  })
  const rows = list.getVirtualItems()

  const { tokenLines, highlightLines } = useCodeHighlight({ rawLines: lines, language, callerId: viewerId })
  const highlightSoon = useMemo(() => debounce(highlightLines, HIGHLIGHT_DELAY_MS), [highlightLines])
  useEffect(() => {
    if (rows.length > 0 && themeRef.current) highlightSoon(rows[rows.length - 1].index + 1)
  }, [rows, highlightSoon])

  const rememberSelection = useCodeSelection(scrollerRef, lines, expanded, onRequestExpand)

  const lineCount = lines.length
  useLayoutEffect(() => void onHeightChange?.(scrollerRef.current?.scrollHeight ?? 0), [lineCount, onHeightChange])

  // the order of the style properties is kept as it was: the inline style text does not change
  const folded = !expanded
  const scrollerStyle = {
    '--gutter-width': `${gutter}ch`,
    fontSize,
    maxHeight: folded ? maxHeight : undefined,
    overflowY: folded ? 'auto' : 'hidden'
  } as CSSProperties

  return (
    <div ref={themeRef}>
      <Scroller
        ref={scrollerRef}
        className="shiki-scroller"
        $wrapped={wrapped}
        $expanded={expanded}
        $rowHeight={rowHeight}
        style={scrollerStyle}
        onScroll={rememberSelection}>
        <div className="shiki-list" style={{ height: `${list.getTotalSize()}px`, width: '100%', position: 'relative' }}>
          <div style={{ ...ROWS_AT_TOP, transform: `translateY(${rows[0]?.start ?? 0}px)` }}>
            {rows.map((row) => (
              <div key={row.key} data-index={row.index} ref={list.measureElement}>
                <CodeRow
                  text={lines[row.index]}
                  tokens={tokenLines[row.index]}
                  number={numbered ? row.index + 1 : null}
                />
              </div>
            ))}
          </div>
        </div>
      </Scroller>
    </div>
  )
})

/** The rendered rows are moved down to where the first of them belongs. */
const ROWS_AT_TOP = { position: 'absolute', top: 0, left: 0, width: '100%' } as const

/** Text Shiki has not reached yet: shown faint in the surrounding colour. */
const UNHIGHLIGHTED = { color: 'inherit', bgColor: 'inherit', htmlStyle: { opacity: '0.35' } }

/**
 * The tokens of a row, completed with the rest of its text while highlighting lags behind; an empty row gets
 * an empty token so it keeps its height.
 */
function rowTokens(text: string, tokens: ThemedToken[] = []): ThemedToken[] {
  if (text.length === 0) return [{ content: '', offset: 0, ...UNHIGHLIGHTED }]
  const covered = tokens.reduce((length, token) => length + token.content.length, 0)
  if (covered >= text.length) return tokens
  return [...tokens, { content: text.slice(covered), offset: covered, ...UNHIGHLIGHTED }]
}

interface CodeRowProps {
  text: string
  tokens?: ThemedToken[]
  /** Line number to show, or null. */
  number: number | null
}

const CodeRow = memo(function CodeRow({ text, tokens, number }: CodeRowProps) {
  const shown = useMemo(() => rowTokens(text, tokens), [text, tokens])
  return (
    <div className="line">
      {number !== null && <span className="line-number">{number}</span>}
      <span className="line-content">
        {shown.map((token, at) => (
          <span key={at} style={getReactStyleFromToken(token)}>
            {token.content}
          </span>
        ))}
      </span>
    </div>
  )
})

// padding on the right lives in .line-content, so wrapped rows keep it
const Scroller = styled.div<{ $wrapped: boolean; $expanded: boolean; $rowHeight: number }>`
  position: relative; display: block; overflow-x: auto;
  padding: 0.5em 0 0.5em 1em; border-radius: inherit;

  .line {
    display: flex; align-items: flex-start; width: 100%;
    line-height: ${({ $rowHeight }) => $rowHeight}px;
    /* containment keeps scrolling smooth with wrapped rows, will-change with long unwrapped ones */
    contain: ${({ $wrapped }) => ($wrapped ? 'content' : 'none')};
    will-change: ${({ $wrapped, $expanded }) => (!$wrapped && !$expanded ? 'transform' : 'auto')};
  }
  .line .line-number {
    flex-shrink: 0; width: var(--gutter-width, 1.2ch); margin-right: 1rem; overflow: hidden;
    text-align: right; opacity: 0.35; user-select: none; font-family: inherit; font-variant-numeric: tabular-nums;
  }
  .line .line-content { flex: 1; padding-right: 1em; white-space: pre; }
  .line .line-content * {
    white-space: ${({ $wrapped }) => ($wrapped ? 'pre-wrap' : 'pre')};
    overflow-wrap: ${({ $wrapped }) => ($wrapped ? 'break-word' : 'normal')};
  }
`

export default CodeViewer
