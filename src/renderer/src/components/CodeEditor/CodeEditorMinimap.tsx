import type { EditorView } from '@codemirror/view'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

const MINIMAP_WIDTH = 118
const MINIMAP_HORIZONTAL_PADDING = 7
const MINIMAP_LINE_HEIGHT = 3
const MINIMAP_FONT_SIZE = 3
const MINIMAP_CHAR_WIDTH = 1.55
const MINIMAP_BLOCK_CHAR_WIDTH = 1.35
const MINIMAP_MAX_DRAWN_COLUMNS = 92
const MINIMAP_SLIDER_MIN_HEIGHT = 24

type MinimapTokenKind = 'comment' | 'default' | 'keyword' | 'number' | 'operator' | 'string' | 'type' | 'whitespace'

interface CodeEditorMinimapProps {
  editorView: EditorView | null
  value: string
}

interface MinimapDimensions {
  height: number
  width: number
}

interface MinimapScrollMetrics {
  clientHeight: number
  scrollHeight: number
  scrollTop: number
}

interface MinimapRenderMetrics {
  lineHeight: number
  lineStep: number
}

interface MinimapVisibleLineRange {
  endLineNumber: number
  startLineNumber: number
}

interface MinimapPalette {
  background: string
  comment: string
  default: string
  keyword: string
  number: string
  operator: string
  slider: string
  sliderActive: string
  sliderHover: string
  shadow: string
  string: string
  type: string
}

interface MinimapTokenSegment {
  kind: MinimapTokenKind
  text: string
}

const KEYWORDS = new Set([
  'abstract',
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'def',
  'default',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'interface',
  'let',
  'new',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'switch',
  'throw',
  'try',
  'type',
  'var',
  'while',
  'yield'
])

const TYPE_WORDS = new Set([
  'Array',
  'BigInt',
  'Boolean',
  'Date',
  'Error',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Record',
  'Set',
  'String',
  'boolean',
  'float',
  'int',
  'number',
  'string',
  'unknown',
  'void'
])

const EMPTY_DIMENSIONS: MinimapDimensions = {
  height: 0,
  width: MINIMAP_WIDTH
}

const EMPTY_SCROLL_METRICS: MinimapScrollMetrics = {
  clientHeight: 1,
  scrollHeight: 1,
  scrollTop: 0
}

const minimapContainerStyle: CSSProperties = {
  position: 'relative',
  flex: `0 0 ${MINIMAP_WIDTH}px`,
  width: MINIMAP_WIDTH,
  height: '100%',
  overflow: 'hidden',
  background: 'color-mix(in srgb, var(--color-background) 92%, var(--color-background-soft) 8%)',
  contain: 'strict',
  cursor: 'pointer',
  touchAction: 'none',
  userSelect: 'none'
}

const minimapCanvasStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'block',
  width: '100%',
  height: '100%',
  opacity: 0.9
}

const minimapShadowStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  width: 6,
  pointerEvents: 'none',
  transition: 'opacity 100ms linear'
}

const viewportIndicatorBaseStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  border: 'none',
  borderRadius: 0,
  pointerEvents: 'none',
  transition: 'background 100ms linear, opacity 100ms linear'
}

function getDocumentLines(value: string): string[] {
  const normalized = value.replace(/\r\n/g, '\n')
  return normalized.length > 0 ? normalized.split('\n') : ['']
}

function getLeadingIndent(line: string): number {
  let indent = 0

  for (const char of line) {
    if (char === ' ') {
      indent += 1
      continue
    }
    if (char === '\t') {
      indent += 2
      continue
    }
    break
  }

  return indent
}

function getVisualLength(text: string): number {
  return text.replace(/\t/g, '  ').length
}

function isDarkTheme() {
  return document.body.getAttribute('theme-mode') === 'dark'
}

function getCanvasPalette(): MinimapPalette {
  return isDarkTheme()
    ? {
        background: 'rgba(30, 30, 30, 0.66)',
        comment: 'rgba(106, 153, 85, 0.82)',
        default: 'rgba(212, 212, 212, 0.48)',
        keyword: 'rgba(86, 156, 214, 0.86)',
        number: 'rgba(181, 206, 168, 0.78)',
        operator: 'rgba(212, 212, 212, 0.38)',
        shadow: 'linear-gradient(90deg, rgba(0, 0, 0, 0.22), transparent)',
        slider: 'rgba(121, 121, 121, 0.24)',
        sliderActive: 'rgba(121, 121, 121, 0.48)',
        sliderHover: 'rgba(121, 121, 121, 0.36)',
        string: 'rgba(206, 145, 120, 0.86)',
        type: 'rgba(78, 201, 176, 0.78)'
      }
    : {
        background: 'rgba(250, 250, 250, 0.84)',
        comment: 'rgba(0, 128, 0, 0.78)',
        default: 'rgba(30, 30, 30, 0.42)',
        keyword: 'rgba(0, 0, 255, 0.78)',
        number: 'rgba(9, 134, 88, 0.74)',
        operator: 'rgba(30, 30, 30, 0.3)',
        shadow: 'linear-gradient(90deg, rgba(0, 0, 0, 0.16), transparent)',
        slider: 'rgba(100, 100, 100, 0.22)',
        sliderActive: 'rgba(100, 100, 100, 0.44)',
        sliderHover: 'rgba(100, 100, 100, 0.34)',
        string: 'rgba(163, 21, 21, 0.82)',
        type: 'rgba(38, 127, 153, 0.76)'
      }
}

function getSegmentColor(segment: MinimapTokenSegment, palette: MinimapPalette): string {
  if (segment.kind === 'whitespace') {
    return palette.default
  }
  return palette[segment.kind]
}

function pushSegment(segments: MinimapTokenSegment[], kind: MinimapTokenKind, text: string): void {
  if (!text) return

  const previous = segments.at(-1)
  if (previous?.kind === kind) {
    previous.text += text
    return
  }

  segments.push({ kind, text })
}

function tokenizeMinimapLine(line: string): MinimapTokenSegment[] {
  const segments: MinimapTokenSegment[] = []
  let index = 0

  while (index < line.length) {
    const char = line[index]
    const rest = line.slice(index)

    if (char === ' ' || char === '\t') {
      const match = /^[\t ]+/.exec(rest)
      const text = match?.[0] ?? char
      pushSegment(segments, 'whitespace', text)
      index += text.length
      continue
    }

    if (rest.startsWith('//') || (char === '#' && line.slice(0, index).trim().length === 0)) {
      pushSegment(segments, 'comment', rest)
      break
    }

    if (rest.startsWith('/*')) {
      const endIndex = rest.indexOf('*/', 2)
      const text = endIndex >= 0 ? rest.slice(0, endIndex + 2) : rest
      pushSegment(segments, 'comment', text)
      index += text.length
      continue
    }

    if (char === '"' || char === "'" || char === '`') {
      let endIndex = index + 1
      while (endIndex < line.length) {
        if (line[endIndex] === '\\') {
          endIndex += 2
          continue
        }
        if (line[endIndex] === char) {
          endIndex += 1
          break
        }
        endIndex += 1
      }
      pushSegment(segments, 'string', line.slice(index, endIndex))
      index = endIndex
      continue
    }

    const numberMatch = /^\d+(?:\.\d+)?/.exec(rest)
    if (numberMatch) {
      pushSegment(segments, 'number', numberMatch[0])
      index += numberMatch[0].length
      continue
    }

    const wordMatch = /^[A-Za-z_$][\w$]*/.exec(rest)
    if (wordMatch) {
      const word = wordMatch[0]
      const kind = KEYWORDS.has(word) ? 'keyword' : TYPE_WORDS.has(word) || /^[A-Z]/.test(word) ? 'type' : 'default'
      pushSegment(segments, kind, word)
      index += word.length
      continue
    }

    pushSegment(segments, /[{}()[\].,;:+\-*/%=!<>|&?]/.test(char) ? 'operator' : 'default', char)
    index += 1
  }

  return segments
}

function chooseRepresentativeLine(lines: string[], start: number, end: number): string {
  for (let lineIndex = start; lineIndex < end; lineIndex += 1) {
    const line = lines[lineIndex] ?? ''
    if (line.trim()) {
      return line
    }
  }
  return lines[start] ?? ''
}

function getMinimapRenderMetrics(lineCount: number, minimapHeight: number): MinimapRenderMetrics {
  const safeLineCount = Math.max(lineCount, 1)
  const safeHeight = Math.max(1, minimapHeight)
  const lineStep = Math.max(1, Math.ceil((safeLineCount * MINIMAP_LINE_HEIGHT) / safeHeight))
  const lineHeight = Math.max(1, Math.min(MINIMAP_LINE_HEIGHT, safeHeight / Math.ceil(safeLineCount / lineStep)))

  return { lineHeight, lineStep }
}

function getMinimapRenderedContentHeight(
  lineCount: number,
  minimapHeight: number,
  renderMetrics: MinimapRenderMetrics
) {
  const renderedLineCount = Math.ceil(Math.max(lineCount, 1) / renderMetrics.lineStep)
  return Math.min(Math.max(0, minimapHeight), renderedLineCount * renderMetrics.lineHeight)
}

function getEstimatedEditorLineHeight(editorView: EditorView | null): number {
  const lineElement = editorView?.dom.querySelector('.cm-line')
  if (lineElement instanceof HTMLElement) {
    const lineHeight = lineElement.getBoundingClientRect().height
    if (Number.isFinite(lineHeight) && lineHeight > 0) {
      return lineHeight
    }
  }

  if (editorView?.dom) {
    const computedLineHeight = Number.parseFloat(getComputedStyle(editorView.dom).lineHeight)
    if (Number.isFinite(computedLineHeight) && computedLineHeight > 0) {
      return computedLineHeight
    }
  }

  return 20
}

function drawTextLine(
  context: CanvasRenderingContext2D,
  line: string,
  y: number,
  maxWidth: number,
  palette: MinimapPalette
) {
  const segments = tokenizeMinimapLine(line)
  let x = MINIMAP_HORIZONTAL_PADDING
  let drawnColumns = 0

  context.font = `${MINIMAP_FONT_SIZE}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
  context.textBaseline = 'top'

  for (const segment of segments) {
    if (drawnColumns >= MINIMAP_MAX_DRAWN_COLUMNS || x >= maxWidth) return

    const segmentColumns = Math.min(getVisualLength(segment.text), MINIMAP_MAX_DRAWN_COLUMNS - drawnColumns)
    const segmentWidth = segmentColumns * MINIMAP_CHAR_WIDTH

    if (segment.kind !== 'whitespace') {
      context.fillStyle = getSegmentColor(segment, palette)
      context.fillText(segment.text.slice(0, segmentColumns), x, y - 0.25)
    }

    x += segmentWidth
    drawnColumns += segmentColumns
  }
}

function drawBlockLine(
  context: CanvasRenderingContext2D,
  line: string,
  y: number,
  height: number,
  maxWidth: number,
  palette: MinimapPalette
) {
  const segments = tokenizeMinimapLine(line)
  let x = MINIMAP_HORIZONTAL_PADDING + Math.min(18, getLeadingIndent(line) * 0.55)
  let drawnColumns = 0

  for (const segment of segments) {
    if (drawnColumns >= MINIMAP_MAX_DRAWN_COLUMNS || x >= maxWidth) return

    const segmentColumns = Math.min(getVisualLength(segment.text), MINIMAP_MAX_DRAWN_COLUMNS - drawnColumns)
    const segmentWidth = Math.max(segment.kind === 'whitespace' ? 0 : 1.2, segmentColumns * MINIMAP_BLOCK_CHAR_WIDTH)

    if (segment.kind !== 'whitespace') {
      context.fillStyle = getSegmentColor(segment, palette)
      context.fillRect(x, y + 0.25, Math.min(segmentWidth, maxWidth - x), Math.max(0.8, height * 0.62))
    }

    x += segmentWidth
    drawnColumns += segmentColumns
  }
}

function drawMinimap(canvas: HTMLCanvasElement, lines: string[], dimensions: MinimapDimensions) {
  const context = canvas.getContext('2d')
  const { height, width } = dimensions

  if (!context || height <= 0 || width <= 0) return

  const pixelRatio = window.devicePixelRatio || 1
  const canvasWidth = Math.max(1, Math.round(width * pixelRatio))
  const canvasHeight = Math.max(1, Math.round(height * pixelRatio))

  if (canvas.width !== canvasWidth) {
    canvas.width = canvasWidth
  }
  if (canvas.height !== canvasHeight) {
    canvas.height = canvasHeight
  }

  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  context.clearRect(0, 0, width, height)

  const palette = getCanvasPalette()
  context.fillStyle = palette.background
  context.fillRect(0, 0, width, height)

  const lineCount = Math.max(lines.length, 1)
  const { lineHeight, lineStep } = getMinimapRenderMetrics(lineCount, height)
  const renderCharacters = lineStep <= 2 && lineHeight >= 2.4
  const maxWidth = width - MINIMAP_HORIZONTAL_PADDING

  for (let lineIndex = 0; lineIndex < lineCount; lineIndex += lineStep) {
    const groupEnd = Math.min(lineCount, lineIndex + lineStep)
    const line = chooseRepresentativeLine(lines, lineIndex, groupEnd)
    if (!line.trim()) continue

    const y = Math.floor(lineIndex / lineStep) * lineHeight
    if (y > height) break

    if (renderCharacters) {
      drawTextLine(context, line, y, maxWidth, palette)
    } else {
      drawBlockLine(context, line, y, lineHeight, maxWidth, palette)
    }
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function getScrollLineRange(
  editorView: EditorView | null,
  metrics: MinimapScrollMetrics,
  totalLineCount: number,
  estimatedVisibleLineCount: number
): MinimapVisibleLineRange {
  const safeLineCount = Math.max(totalLineCount, 1)

  if (editorView) {
    const doc = editorView.state.doc
    const startBlock = editorView.lineBlockAtHeight(metrics.scrollTop)
    const endBlock = editorView.lineBlockAtHeight(metrics.scrollTop + metrics.clientHeight)
    const startLineNumber = clamp(doc.lineAt(startBlock.from).number, 1, safeLineCount)
    const endLineNumber = clamp(
      doc.lineAt(endBlock.to > endBlock.from ? endBlock.to - 1 : endBlock.to).number,
      1,
      safeLineCount
    )

    return {
      endLineNumber: Math.max(startLineNumber, endLineNumber),
      startLineNumber
    }
  }

  const estimatedLineHeight = getEstimatedEditorLineHeight(editorView)
  const startLineNumber = clamp(Math.floor(metrics.scrollTop / estimatedLineHeight) + 1, 1, safeLineCount)
  const endLineNumber = clamp(startLineNumber + estimatedVisibleLineCount - 1, startLineNumber, safeLineCount)

  return { endLineNumber, startLineNumber }
}

function CodeEditorMinimap({ editorView, value }: CodeEditorMinimapProps) {
  const { t } = useTranslation()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const draggingRef = useRef(false)
  const [dimensions, setDimensions] = useState<MinimapDimensions>(EMPTY_DIMENSIONS)
  const [metrics, setMetrics] = useState<MinimapScrollMetrics>(EMPTY_SCROLL_METRICS)
  const [paletteVersion, setPaletteVersion] = useState(0)
  const [sliderActive, setSliderActive] = useState(false)
  const [sliderHovered, setSliderHovered] = useState(false)
  const lines = useMemo(() => getDocumentLines(value), [value])
  const minimapRenderMetrics = useMemo(
    () => getMinimapRenderMetrics(lines.length, dimensions.height),
    [dimensions.height, lines.length]
  )
  const palette = getCanvasPalette()

  const updateMetrics = useCallback(() => {
    const scrollDOM = editorView?.scrollDOM
    if (!scrollDOM) {
      setMetrics(EMPTY_SCROLL_METRICS)
      return
    }

    const nextMetrics = {
      clientHeight: Math.max(1, scrollDOM.clientHeight),
      scrollHeight: Math.max(1, scrollDOM.scrollHeight),
      scrollTop: Math.max(0, scrollDOM.scrollTop)
    }

    setMetrics((previous) => {
      if (
        previous.clientHeight === nextMetrics.clientHeight &&
        previous.scrollHeight === nextMetrics.scrollHeight &&
        previous.scrollTop === nextMetrics.scrollTop
      ) {
        return previous
      }
      return nextMetrics
    })
  }, [editorView])

  useEffect(() => {
    const element = containerRef.current
    if (!element) return

    const measure = () => {
      const rect = element.getBoundingClientRect()
      setDimensions((previous) => {
        const nextDimensions = {
          height: Math.max(0, rect.height),
          width: Math.max(1, rect.width || MINIMAP_WIDTH)
        }

        if (previous.height === nextDimensions.height && previous.width === nextDimensions.width) {
          return previous
        }
        return nextDimensions
      })
    }

    measure()

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }

    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(element)

    return () => resizeObserver.disconnect()
  }, [])

  useEffect(() => {
    if (!editorView?.scrollDOM) {
      updateMetrics()
      return
    }

    const scrollDOM = editorView.scrollDOM
    let animationFrame = 0
    const scheduleUpdate = () => {
      if (animationFrame) return
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = 0
        updateMetrics()
      })
    }

    updateMetrics()
    scrollDOM.addEventListener('scroll', scheduleUpdate, { passive: true })

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(scheduleUpdate)
      resizeObserver.observe(scrollDOM)
    }

    return () => {
      scrollDOM.removeEventListener('scroll', scheduleUpdate)
      resizeObserver?.disconnect()
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame)
      }
    }
  }, [editorView, updateMetrics])

  useEffect(() => {
    updateMetrics()
  }, [dimensions.height, lines, updateMetrics])

  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return

    const mutationObserver = new MutationObserver(() => {
      setPaletteVersion((version) => version + 1)
    })

    mutationObserver.observe(document.body, {
      attributeFilter: ['theme-mode', 'class', 'style'],
      attributes: true
    })

    return () => mutationObserver.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    drawMinimap(canvas, lines, dimensions)
  }, [dimensions, lines, paletteVersion])

  const scrollToClientY = useCallback(
    (clientY: number) => {
      const element = containerRef.current
      const scrollDOM = editorView?.scrollDOM

      if (!element || !scrollDOM) return

      const rect = element.getBoundingClientRect()
      if (rect.height <= 0) return

      const maxScrollTop = Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight)
      const renderedContentHeight = getMinimapRenderedContentHeight(
        lines.length,
        dimensions.height,
        minimapRenderMetrics
      )
      const targetY = clamp(clientY - rect.top, 0, Math.max(1, renderedContentHeight))
      const targetLineNumber = clamp(
        Math.floor((targetY / minimapRenderMetrics.lineHeight) * minimapRenderMetrics.lineStep) + 1,
        1,
        Math.max(lines.length, 1)
      )

      const targetLine = editorView.state.doc.line(targetLineNumber)
      const targetBlock = editorView.lineBlockAt(targetLine.from)
      scrollDOM.scrollTop = clamp(targetBlock.top - scrollDOM.clientHeight / 2, 0, maxScrollTop)
      updateMetrics()
    },
    [dimensions.height, editorView, lines.length, minimapRenderMetrics, updateMetrics]
  )

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return

      draggingRef.current = true
      setSliderActive(true)
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      scrollToClientY(event.clientY)
    },
    [scrollToClientY]
  )

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return
      event.preventDefault()
      scrollToClientY(event.clientY)
    },
    [scrollToClientY]
  )

  const handlePointerEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false
    setSliderActive(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const scrollDOM = editorView?.scrollDOM
      if (!scrollDOM) return

      const pageStep = Math.max(1, scrollDOM.clientHeight * 0.82)
      const lineStep = 48
      let nextScrollTop = scrollDOM.scrollTop

      if (event.key === 'ArrowUp') {
        nextScrollTop -= lineStep
      } else if (event.key === 'ArrowDown') {
        nextScrollTop += lineStep
      } else if (event.key === 'PageUp') {
        nextScrollTop -= pageStep
      } else if (event.key === 'PageDown') {
        nextScrollTop += pageStep
      } else if (event.key === 'Home') {
        nextScrollTop = 0
      } else if (event.key === 'End') {
        nextScrollTop = scrollDOM.scrollHeight - scrollDOM.clientHeight
      } else {
        return
      }

      event.preventDefault()
      scrollDOM.scrollTop = clamp(nextScrollTop, 0, Math.max(0, scrollDOM.scrollHeight - scrollDOM.clientHeight))
      updateMetrics()
    },
    [editorView, updateMetrics]
  )

  const maxScrollTop = Math.max(0, metrics.scrollHeight - metrics.clientHeight)
  const estimatedVisibleLineCount = clamp(
    Math.ceil(metrics.clientHeight / getEstimatedEditorLineHeight(editorView)),
    1,
    Math.max(lines.length, 1)
  )
  const visibleLineRange = getScrollLineRange(editorView, metrics, lines.length, estimatedVisibleLineCount)
  const visibleLineCount = clamp(
    Math.max(visibleLineRange.endLineNumber - visibleLineRange.startLineNumber + 1, estimatedVisibleLineCount),
    1,
    Math.max(lines.length, 1)
  )
  const renderedContentHeight = getMinimapRenderedContentHeight(lines.length, dimensions.height, minimapRenderMetrics)
  const sliderNeeded = dimensions.height > 0 && maxScrollTop > 1
  const viewportHeight = sliderNeeded
    ? clamp(
        (visibleLineCount / minimapRenderMetrics.lineStep) * minimapRenderMetrics.lineHeight,
        MINIMAP_SLIDER_MIN_HEIGHT,
        Math.max(MINIMAP_SLIDER_MIN_HEIGHT, renderedContentHeight)
      )
    : 0
  const maxViewportTop = Math.max(0, renderedContentHeight - viewportHeight)
  const viewportTop = sliderNeeded
    ? clamp(
        Math.floor((visibleLineRange.startLineNumber - 1) / minimapRenderMetrics.lineStep) *
          minimapRenderMetrics.lineHeight,
        0,
        maxViewportTop
      )
    : 0
  const sliderBackground = sliderActive ? palette.sliderActive : sliderHovered ? palette.sliderHover : palette.slider
  const sliderVisible = sliderNeeded && (sliderHovered || sliderActive)

  return (
    <div
      aria-label={t('codeMinimap.ariaLabel')}
      aria-orientation="vertical"
      aria-valuemax={Math.round(maxScrollTop)}
      aria-valuemin={0}
      aria-valuenow={Math.round(metrics.scrollTop)}
      className="code-editor-minimap"
      onKeyDown={handleKeyDown}
      onPointerCancel={handlePointerEnd}
      onPointerDown={handlePointerDown}
      onPointerEnter={() => setSliderHovered(true)}
      onPointerLeave={() => setSliderHovered(false)}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      ref={containerRef}
      role="scrollbar"
      style={minimapContainerStyle}
      tabIndex={0}>
      <canvas aria-hidden="true" ref={canvasRef} style={minimapCanvasStyle} />
      <div
        aria-hidden="true"
        className="code-editor-minimap-shadow"
        style={{
          ...minimapShadowStyle,
          background: palette.shadow,
          height: viewportHeight,
          opacity: sliderVisible ? 1 : 0,
          top: viewportTop
        }}
      />
      <div
        aria-hidden="true"
        className="code-editor-minimap-viewport"
        style={{
          ...viewportIndicatorBaseStyle,
          background: sliderBackground,
          display: sliderNeeded ? 'block' : 'none',
          height: viewportHeight,
          opacity: sliderVisible ? 1 : 0,
          top: viewportTop
        }}
      />
    </div>
  )
}

export default memo(CodeEditorMinimap)
