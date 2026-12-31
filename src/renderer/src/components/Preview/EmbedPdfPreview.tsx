import type { PluginBatchRegistrations } from '@embedpdf/core'
import { EmbedPDF, useDocumentState } from '@embedpdf/core/react'
import { usePdfiumEngine } from '@embedpdf/engines/react'
import type {
  PdfHighlightAnnoObject,
  PdfStrikeOutAnnoObject,
  PdfUnderlineAnnoObject,
  Position,
  Rect
} from '@embedpdf/models'
import { PdfAnnotationSubtype, PdfBlendMode, PdfErrorCode } from '@embedpdf/models'
import pdfiumWasmUrl from '@embedpdf/pdfium/pdfium.wasm?url'
import {
  AnnotationLayer as EmbedPdfAnnotationLayer,
  AnnotationPluginPackage,
  type AnnotationSelectionMenuProps,
  type AnnotationTool,
  type BoxedAnnotationRenderer,
  createRenderer,
  type GroupSelectionMenuProps,
  useAnnotationCapability
} from '@embedpdf/plugin-annotation/react'
import { CapturePluginPackage, MarqueeCapture } from '@embedpdf/plugin-capture/react'
import { CommandsPluginPackage } from '@embedpdf/plugin-commands/react'
import { DocumentManagerPluginPackage } from '@embedpdf/plugin-document-manager/react'
import { ExportPluginPackage } from '@embedpdf/plugin-export/react'
import { FullscreenPluginPackage } from '@embedpdf/plugin-fullscreen/react'
import { HistoryPluginPackage, useHistoryCapability } from '@embedpdf/plugin-history/react'
import { I18nPluginPackage } from '@embedpdf/plugin-i18n/react'
import {
  GlobalPointerProvider,
  InteractionManagerPluginPackage,
  PagePointerProvider,
  useInteractionManagerCapability,
  usePointerHandlers
} from '@embedpdf/plugin-interaction-manager/react'
import { PanPluginPackage } from '@embedpdf/plugin-pan/react'
import { PrintPluginPackage } from '@embedpdf/plugin-print/react'
import { RenderLayer, RenderPluginPackage } from '@embedpdf/plugin-render/react'
import { Rotate, RotatePluginPackage } from '@embedpdf/plugin-rotate/react'
import type { PageVisibilityMetrics } from '@embedpdf/plugin-scroll'
import { Scroller, ScrollPluginPackage, useScroll } from '@embedpdf/plugin-scroll/react'
import { SearchLayer, SearchPluginPackage } from '@embedpdf/plugin-search/react'
import type { FormattedSelection } from '@embedpdf/plugin-selection'
import { SelectionPluginPackage, useSelectionCapability, useSelectionPlugin } from '@embedpdf/plugin-selection/react'
import { SpreadMode, SpreadPluginPackage } from '@embedpdf/plugin-spread/react'
import { ThumbnailPluginPackage } from '@embedpdf/plugin-thumbnail/react'
import { TilingLayer, TilingPluginPackage } from '@embedpdf/plugin-tiling/react'
import { Viewport, ViewportPluginPackage } from '@embedpdf/plugin-viewport/react'
import { MarqueeZoom, useZoom, ZoomGestureWrapper, ZoomMode, ZoomPluginPackage } from '@embedpdf/plugin-zoom/react'
import { loggerService } from '@logger'
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsClockwise,
  ArrowsOut,
  ArrowSquareOut,
  ArrowUpRight,
  BookmarkSimple,
  CaretLeft,
  CaretRight,
  ChatCircleText,
  Circle,
  Cursor,
  Flag,
  HighlighterCircle,
  Lightbulb,
  LineSegment,
  Minus,
  PencilSimpleLine,
  Plus,
  Question,
  Rectangle,
  Star,
  TextStrikethrough,
  TextT,
  TextUnderline,
  Trash,
  X
} from '@phosphor-icons/react'
import { renderReadingNoteMarkdownHtml } from '@renderer/components/Notes/readingNoteMarkdown'
import { Button, Input, InputNumber, Popover, Space, Spin, Tooltip } from 'antd'
import type {
  CSSProperties,
  ElementType,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  RefObject,
  SyntheticEvent as ReactSyntheticEvent,
  WheelEvent as ReactWheelEvent
} from 'react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { parseEmbedPdfAnnotationsJson, serializeEmbedPdfAnnotations } from './embedPdfAnnotationPersistence'
import {
  buildPdfPreviewClickPayload,
  buildPdfPreviewSelectionPayload,
  buildViewportSyncPayload,
  normalizePdfPreviewSource,
  toArrayBuffer
} from './embedPdfPreviewAdapters'
import {
  clearPdfViewerSelection,
  contractPdfSelectionVisualRect,
  type ContractSelectionVisualRectOptions
} from './embedPdfSelectionUtils'
import { computeSmoothWheelZoom } from './embedPdfZoomUtils'
import { arePdfFallbackFontsPreloaded, PDF_FONT_FALLBACK, preloadPdfFallbackFonts } from './pdfFontFallback'
import type {
  PdfAiChangeRecord,
  PdfAnnotationRecord,
  PdfPreviewClickPayload,
  PdfPreviewNavigationTarget,
  PdfPreviewSelectionPayload,
  PdfPreviewSentenceHighlight,
  PdfReadingNoteBadgePatch,
  PdfReadingNoteMarker,
  PdfSemanticActionItem,
  PdfSemanticBlockRecord
} from './pdfPreviewTypes'
import { repairPdfBytes } from './pdfRepair'
import { findSemanticBlockAtPosition } from './pdfSemanticInteraction'

const logger = loggerService.withContext('EmbedPdfPreview')
const MIN_SCALE = 0.6
const MAX_SCALE = 2.8

const PDF_LOADING_TEXT = '\u6b63\u5728\u52a0\u8f7d PDF...'
const PDF_LOAD_FAILED_TEXT = '\u52a0\u8f7d PDF \u5931\u8d25'
const FIT_MODE_RESIZE_DEBOUNCE_MS = 120
const VIEWPORT_SYNC_DEBOUNCE_MS = 220
const VIEWPORT_SYNC_STEP_RATIO = 0.75
const VIEWPORT_SYNC_MIN_STEP = 120
const SEMANTIC_BLOCK_CLICK_DISTANCE_THRESHOLD = 10
const SELECTION_MENU_VIEWPORT_MARGIN = 16
const SELECTION_MENU_VERTICAL_OFFSET = 14
const SELECTION_MENU_ESTIMATED_HEIGHT = 52
const ANNOTATION_SYNC_DEBOUNCE_MS = 650
const DEFAULT_ANNOTATION_AUTHOR = 'EasyIdea'
const DEFAULT_ANNOTATION_COLORS = ['#FFCD45', '#E44234', '#2563EB', '#16A34A', '#9333EA', '#111827']
const DEFAULT_ANNOTATION_STROKE_WIDTH = 3
const TEXT_MARKUP_HIGHLIGHT_OPACITY = 0.26
const TEXT_MARKUP_LINE_OPACITY = 0.82
const TEXT_MARKUP_LINE_THICKNESS_PX = 1.5
const TEXT_MARKUP_HIGHLIGHT_HEIGHT_RATIO = 0.42
const TEXT_MARKUP_HIGHLIGHT_MIN_HEIGHT_PX = 4
const TEXT_MARKUP_HIGHLIGHT_MAX_HEIGHT_PX = 10
const TEXT_MARKUP_HIGHLIGHT_VERTICAL_OFFSET_RATIO = 0.08
const TEXT_MARKUP_TALL_SEGMENT_ROW_STEP_PX = 18
const TEXT_MARKUP_TALL_SEGMENT_MIN_ROW_GAP_PX = 4
const TEXT_MARKUP_UNDERLINE_OFFSET_PX = 1.35
const LITERATURE_ANNOTATION_SELECTION_VISUAL_OPTIONS: ContractSelectionVisualRectOptions = {
  heightRatio: 0.24,
  maxHeightPx: 8.5,
  minHeightPx: 3.5,
  verticalOffsetRatio: 0.08
}
const LITERATURE_MANUAL_SELECTION_VISUAL_OPTIONS: ContractSelectionVisualRectOptions = {
  heightRatio: 0.56,
  maxHeightPx: 18,
  minHeightPx: 9,
  verticalOffsetRatio: 0.05
}
const DEFAULT_SELECTION_VISUAL_OPTIONS: ContractSelectionVisualRectOptions = {}
const TEXT_SELECTION_HIGHLIGHT_BACKGROUND = 'rgba(14, 165, 233, 0.3)'
const TEXT_SELECTION_HIGHLIGHT_RING = 'rgba(2, 132, 199, 0.34)'

const INTERACTIVE_OVERLAY_TARGET_SELECTOR = [
  'textarea',
  'input',
  'button',
  '[data-no-interaction]',
  '[role="textbox"]',
  '[contenteditable]:not([contenteditable="false"])',
  '.ant-input',
  '.ant-input-textarea',
  '.ant-btn'
].join(', ')

type InspectorTone = 'annotation' | 'ai' | 'detail' | 'text' | 'neutral'
type SelectionMenuPlacement = 'top' | 'bottom'
type PdfAnnotationToolId =
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'freeText'
  | 'ink'
  | 'square'
  | 'circle'
  | 'line'
  | 'lineArrow'
type ReadingNoteBadgePosition = NonNullable<PdfReadingNoteMarker['badge']['position']>
type SemanticHighlightMode = 'selected' | 'hovered' | 'navigation'

interface ReadingNoteMarkerConnectorPoints {
  start: ReadingNoteBadgePosition
  end: ReadingNoteBadgePosition
}

interface PdfAnnotationToolbarItem {
  id: PdfAnnotationToolId
  label: string
  icon: ElementType
}

const ANNOTATION_TOOL_ITEMS: PdfAnnotationToolbarItem[] = [
  { id: 'highlight', label: 'preview.annotation.tool.highlight', icon: HighlighterCircle },
  { id: 'underline', label: 'preview.annotation.tool.underline', icon: TextUnderline },
  { id: 'strikeout', label: 'preview.annotation.tool.strikeout', icon: TextStrikethrough },
  { id: 'freeText', label: 'preview.annotation.tool.freeText', icon: TextT },
  { id: 'ink', label: 'preview.annotation.tool.ink', icon: PencilSimpleLine },
  { id: 'square', label: 'preview.annotation.tool.square', icon: Rectangle },
  { id: 'circle', label: 'preview.annotation.tool.circle', icon: Circle },
  { id: 'line', label: 'preview.annotation.tool.line', icon: LineSegment },
  { id: 'lineArrow', label: 'preview.annotation.tool.lineArrow', icon: ArrowUpRight }
]

interface PdfPreviewViewState extends PdfPreviewClickPayload {
  zoomLevel: number
}

export interface PdfPreviewProps {
  fileUrl: string
  annotations?: PdfAnnotationRecord[]
  aiChanges?: PdfAiChangeRecord[]
  semanticBlocks?: PdfSemanticBlockRecord[]
  sentenceHighlight?: PdfPreviewSentenceHighlight | null
  targetViewLocation?: PdfPreviewNavigationTarget | null
  targetViewLocationToken?: number
  selectedSemanticBlockId?: string | null
  selectedSemanticBlockIds?: string[]
  navigatedSemanticBlockIds?: string[]
  onPageClick?: (payload: PdfPreviewClickPayload) => void
  onSelectionSync?: (payload: PdfPreviewClickPayload) => void
  onViewportSync?: (payload: PdfPreviewClickPayload) => void
  onSelectionAction?: (payload: PdfPreviewSelectionPayload) => void | Promise<void>
  onSelectionMenuAction?: (actionKey: string, payload: PdfPreviewSelectionPayload) => void | Promise<void>
  onSemanticBlockSelect?: (block: PdfSemanticBlockRecord, options?: { append?: boolean }) => void
  onSemanticAction?: (actionKey: string, block: PdfSemanticBlockRecord) => void | Promise<void>
  onHoveredSemanticBlockChange?: (blockId: string | null) => void
  onAddAnnotation?: (payload: PdfPreviewSelectionPayload, comment: string) => void | Promise<void>
  onAddAnnotationComment?: (annotationId: string, comment: string) => void | Promise<void>
  onUpdateAnnotationComment?: (annotationId: string, commentId: string, content: string) => void | Promise<void>
  onDeleteAnnotationComment?: (annotationId: string, commentId: string) => void | Promise<void>
  onDeleteAiChange?: (changeId: string) => void | Promise<void>
  onApplyAnnotations?: () => void | Promise<void>
  semanticActionItems?: PdfSemanticActionItem[]
  selectionMenuItems?: PdfSemanticActionItem[]
  selectionActionLabel?: string
  addAnnotationLabel?: string
  applyAnnotationsLabel?: string
  applyAnnotationsDisabled?: boolean
  showZoomUsageHint?: boolean
  showStandaloneButton?: boolean
  onOpenStandalone?: () => void
  standaloneOpenTooltip?: string
  showAnnotationToolbar?: boolean
  annotationsJson?: string | null
  onAnnotationsJsonChange?: (json: string) => void | Promise<void>
  annotationAuthor?: string
  readingNoteMarkers?: PdfReadingNoteMarker[]
  onReadingNoteMarkerOpen?: (noteId: string) => void
  onReadingNoteMarkerEdit?: (noteId: string, patch: PdfReadingNoteBadgePatch) => void | Promise<void>
  onReadingNoteMarkerDelete?: (noteId: string) => void
  toolbarPlacement?: 'internal' | 'external' | 'hidden'
  externalToolbarContainer?: HTMLElement | null
  semanticInteractionsEnabled?: boolean
  floatingTranslationEnabled?: boolean
  onClose?: () => void
  closeTooltip?: string
  viewerMode?: 'embedded' | 'standalone'
}

interface ContextMenuState {
  clientX: number
  clientY: number
  placement: SelectionMenuPlacement
  payload: PdfPreviewSelectionPayload
}

interface OverlayInspectorState {
  kind: 'annotation' | 'aiChange'
  id: string
}

interface PdfPreviewDocumentContentProps extends PdfPreviewProps {
  documentId: string
  initialError?: string | null
  repairInProgress?: boolean
  repairedFromDamage?: boolean
  onDocumentOpenFailed?: (errorCode?: PdfErrorCode) => void
  onSubmitPassword?: (password: string) => void
  initialViewState?: PdfPreviewViewState | null
  initialViewStateToken?: number
  onViewStateChange?: (state: PdfPreviewViewState) => void
}

interface PdfPageSurfaceProps {
  documentId: string
  pageIndex: number
  pageNumber: number
  pageWidth: number
  pageHeight: number
  annotations: PdfAnnotationRecord[]
  aiChanges: PdfAiChangeRecord[]
  readingNoteMarkers: PdfReadingNoteMarker[]
  semanticBlocks: PdfSemanticBlockRecord[]
  sentenceHighlight?: PdfPreviewSentenceHighlight | null
  selectedSemanticBlockId?: string | null
  selectedSemanticBlockIds?: string[]
  navigatedSemanticBlockIds?: string[]
  hoveredSemanticBlockId?: string | null
  semanticActionItems: PdfSemanticActionItem[]
  aiChangeBadgeNumbers: Map<string, number>
  hasSelection: boolean
  selectionGuardRef: RefObject<{ hasSelection: boolean; isSelecting: boolean }>
  enableMarqueeZoom: boolean
  disableSemanticInteractions: boolean
  renderAnnotationSelectionMenu: (props: AnnotationSelectionMenuProps) => ReactElement | null
  renderAnnotationGroupSelectionMenu: (props: GroupSelectionMenuProps) => ReactElement | null
  annotationRenderers?: BoxedAnnotationRenderer[]
  compactTextSelectionVisuals?: boolean
  wrapTextSelectionVisuals?: boolean
  onPageClick?: (payload: PdfPreviewClickPayload) => void
  onSemanticBlockSelect?: (block: PdfSemanticBlockRecord, options?: { append?: boolean }) => void
  onHoveredSemanticBlockChange?: (blockId: string | null) => void
  onSemanticAction?: (actionKey: string, block: PdfSemanticBlockRecord) => void | Promise<void>
  onOpenAnnotationInspector: (annotationId: string) => void
  onOpenAiChangeInspector: (changeId: string) => void
  onReadingNoteMarkerOpen?: (noteId: string) => void
  onReadingNoteMarkerEdit?: (noteId: string, patch: PdfReadingNoteBadgePatch) => void | Promise<void>
  onReadingNoteMarkerDelete?: (noteId: string) => void
  onReadingNoteMarkerDragChange?: (dragging: boolean) => void
  onOverlayMouseDown: (event: ReactMouseEvent<HTMLElement>) => void
}

function isInteractiveOverlayTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest(INTERACTIVE_OVERLAY_TARGET_SELECTOR))
}

function resolveTone(tone: InspectorTone) {
  switch (tone) {
    case 'annotation':
      return {
        background: 'rgba(245, 158, 11, 0.12)',
        border: 'rgba(245, 158, 11, 0.28)',
        color: 'var(--color-text-1)'
      }
    case 'ai':
      return {
        background: 'rgba(34, 197, 94, 0.12)',
        border: 'rgba(34, 197, 94, 0.28)',
        color: 'var(--color-text-1)'
      }
    case 'detail':
      return {
        background: 'rgba(59, 130, 246, 0.12)',
        border: 'rgba(59, 130, 246, 0.28)',
        color: 'var(--color-text-1)'
      }
    case 'text':
      return {
        background: 'var(--color-background-soft)',
        border: 'var(--color-border)',
        color: 'var(--color-text-1)'
      }
    case 'neutral':
    default:
      return {
        background: 'var(--color-background-soft)',
        border: 'var(--color-border)',
        color: 'var(--color-text-2)'
      }
  }
}

function resolveSemanticBlockColors(label: string, emphasis: SemanticHighlightMode) {
  const selected = emphasis === 'selected'
  if (emphasis === 'navigation') {
    return {
      border: 'rgba(47, 143, 70, 0.92)',
      background: 'rgba(47, 143, 70, 0.12)',
      shadow: '0 0 0 2px rgba(47, 143, 70, 0.16), 0 10px 28px rgba(47, 143, 70, 0.16)'
    }
  }

  if (label === 'image' || label === 'chart') {
    return {
      border: selected ? 'rgba(16, 185, 129, 0.95)' : 'rgba(16, 185, 129, 0.58)',
      background: selected ? 'rgba(16, 185, 129, 0.2)' : 'rgba(16, 185, 129, 0.12)',
      shadow: selected ? '0 0 0 2px rgba(16, 185, 129, 0.2)' : 'none'
    }
  }

  if (label === 'table') {
    return {
      border: selected ? 'rgba(245, 158, 11, 0.95)' : 'rgba(245, 158, 11, 0.58)',
      background: selected ? 'rgba(245, 158, 11, 0.2)' : 'rgba(245, 158, 11, 0.12)',
      shadow: selected ? '0 0 0 2px rgba(245, 158, 11, 0.18)' : 'none'
    }
  }

  if (label === 'display_formula') {
    return {
      border: selected ? 'rgba(59, 130, 246, 0.95)' : 'rgba(59, 130, 246, 0.52)',
      background: selected ? 'rgba(59, 130, 246, 0.18)' : 'rgba(59, 130, 246, 0.1)',
      shadow: selected ? '0 0 0 2px rgba(59, 130, 246, 0.14)' : 'none'
    }
  }

  return {
    border: selected ? 'rgba(139, 92, 246, 0.92)' : 'rgba(139, 92, 246, 0.48)',
    background: selected ? 'rgba(139, 92, 246, 0.16)' : 'rgba(139, 92, 246, 0.08)',
    shadow: selected ? '0 0 0 2px rgba(139, 92, 246, 0.12)' : 'none'
  }
}

function resolveReadingNoteBadgeIcon(icon: string) {
  const iconProps = { size: 13, weight: 'fill' as const }
  switch (String(icon || '').trim()) {
    case 'star':
      return <Star {...iconProps} />
    case 'question':
      return <Question {...iconProps} />
    case 'idea':
      return <Lightbulb {...iconProps} />
    case 'flag':
      return <Flag {...iconProps} />
    case 'bookmark':
      return <BookmarkSimple {...iconProps} />
    case 'comment':
      return <ChatCircleText {...iconProps} />
    case 'note':
    default:
      return <ChatCircleText {...iconProps} />
  }
}

function sanitizeReadingNoteMarkdownHtml(markdown: string): string {
  return renderReadingNoteMarkdownHtml(markdown)
}

function clampReadingNoteBadgeXCoordinate(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function clampReadingNoteBadgeYCoordinate(value: number): number {
  return Math.max(0.01, Math.min(0.99, value))
}

function clampReadingNoteBadgePosition(position: ReadingNoteBadgePosition): ReadingNoteBadgePosition {
  return {
    x: clampReadingNoteBadgeXCoordinate(position.x),
    y: clampReadingNoteBadgeYCoordinate(position.y)
  }
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function resolveReadingNoteBadgeSide(position: ReadingNoteBadgePosition): 'left' | 'right' {
  return position.x < 0.5 ? 'left' : 'right'
}

function resolveReadingNoteBadgeDefaultPosition(rect: PdfReadingNoteMarker['rects'][number]): ReadingNoteBadgePosition {
  const rectCenterX = rect.left + rect.width / 2
  const side = rectCenterX < 0.5 ? 'left' : 'right'
  const x = side === 'left' ? rect.left : rect.left + rect.width
  return {
    x: clampReadingNoteBadgeXCoordinate(x),
    y: clampReadingNoteBadgeYCoordinate(Math.max(rect.top, 0.02))
  }
}

function buildReadingNoteMarkerConnectorPoints(
  position: ReadingNoteBadgePosition,
  rects: PdfReadingNoteMarker['rects']
): ReadingNoteMarkerConnectorPoints | null {
  let nearest: { x: number; y: number; distance: number } | null = null

  for (const rect of rects) {
    if (rect.width <= 0 && rect.height <= 0) {
      continue
    }

    const x = clampNumber(position.x, rect.left, rect.left + rect.width)
    const y = clampNumber(position.y, rect.top, rect.top + rect.height)
    const distance = (position.x - x) ** 2 + (position.y - y) ** 2

    if (!nearest || distance < nearest.distance) {
      nearest = { x, y, distance }
    }
  }

  if (!nearest) {
    return null
  }

  return {
    start: {
      x: clampReadingNoteBadgeXCoordinate(position.x),
      y: clampReadingNoteBadgeYCoordinate(position.y)
    },
    end: {
      x: clampReadingNoteBadgeXCoordinate(nearest.x),
      y: clampReadingNoteBadgeYCoordinate(nearest.y)
    }
  }
}

function getMostVisibleMetric(metrics: PageVisibilityMetrics[]): PageVisibilityMetrics | null {
  if (!metrics.length) {
    return null
  }

  return (
    [...metrics].sort((left, right) => {
      if (left.visiblePercentage !== right.visiblePercentage) {
        return right.visiblePercentage - left.visiblePercentage
      }
      return left.pageNumber - right.pageNumber
    })[0] ?? null
  )
}

function buildViewportSyncFingerprint(metric: PageVisibilityMetrics | null): string | null {
  if (!metric) {
    return null
  }

  const centerY = metric.original.pageY + metric.original.visibleHeight / 2
  const stepSize = Math.max(metric.original.visibleHeight * VIEWPORT_SYNC_STEP_RATIO, VIEWPORT_SYNC_MIN_STEP)
  return `${metric.pageNumber}:${Math.round(centerY / stepSize)}`
}

function forceViewerRepaint(target: HTMLElement | null) {
  if (!target) {
    return
  }

  const previousDisplay = target.style.display
  target.style.display = 'none'
  void target.offsetHeight
  target.style.display = previousDisplay

  document.body.getBoundingClientRect()
  window.dispatchEvent(new Event('resize'))
  window.requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'))
  })
}

function clampSelectionMenuCoordinate(value: number, viewportSize: number) {
  const max = Math.max(SELECTION_MENU_VIEWPORT_MARGIN, viewportSize - SELECTION_MENU_VIEWPORT_MARGIN)
  return Math.min(Math.max(value, SELECTION_MENU_VIEWPORT_MARGIN), max)
}

function buildSelectionMenuAnchorFromPoint(clientX: number, clientY: number, placement: SelectionMenuPlacement) {
  return {
    clientX: clampSelectionMenuCoordinate(clientX, window.innerWidth),
    clientY: clampSelectionMenuCoordinate(clientY, window.innerHeight),
    placement
  }
}

function buildSelectionMenuAnchorFromPayload(
  payload: PdfPreviewSelectionPayload,
  viewerElement: HTMLElement | null
): Omit<ContextMenuState, 'payload'> | null {
  if (!viewerElement || payload.rects.length === 0) {
    return null
  }

  const pageElement = viewerElement.querySelector<HTMLElement>(`[data-pdf-page-number="${payload.pageNumber}"]`)
  if (!pageElement) {
    return null
  }

  const pageRect = pageElement.getBoundingClientRect()
  if (pageRect.width <= 0 || pageRect.height <= 0) {
    return null
  }

  const bounds = payload.rects.reduce(
    (result, rect) => ({
      left: Math.min(result.left, rect.left),
      top: Math.min(result.top, rect.top),
      right: Math.max(result.right, rect.left + rect.width),
      bottom: Math.max(result.bottom, rect.top + rect.height)
    }),
    {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY
    }
  )

  const selectionLeft = pageRect.left + bounds.left * pageRect.width
  const selectionRight = pageRect.left + bounds.right * pageRect.width
  const selectionTop = pageRect.top + bounds.top * pageRect.height
  const selectionBottom = pageRect.top + bounds.bottom * pageRect.height

  const shouldOpenBelow =
    selectionTop < SELECTION_MENU_VIEWPORT_MARGIN + SELECTION_MENU_ESTIMATED_HEIGHT &&
    selectionBottom + SELECTION_MENU_ESTIMATED_HEIGHT + SELECTION_MENU_VERTICAL_OFFSET <
      window.innerHeight - SELECTION_MENU_VIEWPORT_MARGIN

  return buildSelectionMenuAnchorFromPoint(
    (selectionLeft + selectionRight) / 2,
    shouldOpenBelow ? selectionBottom : selectionTop,
    shouldOpenBelow ? 'bottom' : 'top'
  )
}

function hasNativeTextSelection() {
  const selection = window.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim())
}

function resolveAnnotationMarkupColor(annotation: { strokeColor?: string; color?: string }, fallback: string) {
  return annotation.strokeColor || annotation.color || fallback
}

function isPdfTextMarkupAnnotationType(type: PdfAnnotationSubtype) {
  return (
    type === PdfAnnotationSubtype.HIGHLIGHT ||
    type === PdfAnnotationSubtype.UNDERLINE ||
    type === PdfAnnotationSubtype.STRIKEOUT ||
    type === PdfAnnotationSubtype.SQUIGGLY
  )
}

function getTextMarkupLineCount(annotation: { contents?: string; custom?: { text?: unknown } }) {
  const text = typeof annotation.custom?.text === 'string' ? annotation.custom.text : annotation.contents
  return String(text || '')
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim()).length
}

function resolveSingleTextMarkupVisualBand(segmentHeight: number, scale: number, lineThickness: number) {
  const minHeight = Math.max(lineThickness, TEXT_MARKUP_HIGHLIGHT_MIN_HEIGHT_PX * scale)
  const maxHeight = Math.max(minHeight, TEXT_MARKUP_HIGHLIGHT_MAX_HEIGHT_PX * scale)
  const height = Math.min(
    segmentHeight,
    Math.min(Math.max(segmentHeight * TEXT_MARKUP_HIGHLIGHT_HEIGHT_RATIO, minHeight), maxHeight)
  )
  const maxTop = Math.max(segmentHeight - height, 0)
  const centeredTop = Math.max((segmentHeight - height) / 2, 0)
  const offsetTop = centeredTop + segmentHeight * TEXT_MARKUP_HIGHLIGHT_VERTICAL_OFFSET_RATIO

  return {
    top: Math.min(Math.max(offsetTop, 0), maxTop),
    height
  }
}

function resolveTextMarkupVisualBands(segmentHeight: number, scale: number, lineThickness: number, lineCountHint = 0) {
  if (segmentHeight <= 0) {
    return []
  }

  const singleBand = resolveSingleTextMarkupVisualBand(segmentHeight, scale, lineThickness)
  const rowStep = Math.max(
    singleBand.height + TEXT_MARKUP_TALL_SEGMENT_MIN_ROW_GAP_PX * scale,
    TEXT_MARKUP_TALL_SEGMENT_ROW_STEP_PX * scale
  )
  const isAbnormallyTallSegment = segmentHeight >= rowStep * 2.8

  if (lineCountHint <= 1 && !isAbnormallyTallSegment) {
    return [singleBand]
  }

  const maxRowsByStep = Math.max(1, Math.floor(Math.max(segmentHeight - singleBand.height, 0) / rowStep) + 1)
  const maxRowsByGap = Math.max(
    1,
    Math.floor(
      (segmentHeight + TEXT_MARKUP_TALL_SEGMENT_MIN_ROW_GAP_PX * scale) /
        (singleBand.height + TEXT_MARKUP_TALL_SEGMENT_MIN_ROW_GAP_PX * scale)
    )
  )
  const rowCount = Math.min(Math.max(lineCountHint || maxRowsByStep, 1), maxRowsByStep, maxRowsByGap, 12)

  if (rowCount < 2) {
    return [singleBand]
  }

  const rowStride = Math.min(rowStep, Math.max((segmentHeight - singleBand.height) / (rowCount - 1), 0))
  const totalHeight = singleBand.height + rowStride * (rowCount - 1)
  const topStart = Math.max((segmentHeight - totalHeight) / 2, 0)

  return Array.from({ length: rowCount }, (_, rowIndex) => ({
    top: Math.min(topStart + rowStride * rowIndex, Math.max(segmentHeight - singleBand.height, 0)),
    height: singleBand.height
  }))
}

function resolveTextMarkupLineTop(
  band: { top: number; height: number },
  segmentHeight: number,
  lineThickness: number,
  scale: number,
  placement: 'underline' | 'strikeout'
) {
  const rawTop =
    placement === 'underline'
      ? band.top + Math.max(band.height - lineThickness, 0) + TEXT_MARKUP_UNDERLINE_OFFSET_PX * scale
      : band.top + band.height * 0.52 - lineThickness / 2

  return Math.min(Math.max(rawTop, 0), Math.max(segmentHeight - lineThickness, 0))
}

function renderTextMarkupHitArea(
  annotation: {
    segmentRects: Rect[]
    rect?: Rect
    strokeColor?: string
    color?: string
    contents?: string
    custom?: { text?: unknown }
  },
  options: {
    scale: number
    onClick?: (event: ReactMouseEvent<HTMLDivElement>) => void
    appearanceActive?: boolean
    fallbackColor: string
    opacity: number
    linePlacement?: 'underline' | 'strikeout'
  }
) {
  const resolvedColor = resolveAnnotationMarkupColor(annotation, options.fallbackColor)
  const rect = annotation.rect
  const lineThickness = Math.max(1, TEXT_MARKUP_LINE_THICKNESS_PX * options.scale)
  const lineCountHint = annotation.segmentRects.length === 1 ? getTextMarkupLineCount(annotation) : 0

  return (
    <>
      {annotation.segmentRects.map((segmentRect, index) => {
        const segmentHeight = Math.max(segmentRect.size.height * options.scale, 0)
        const visualBands = resolveTextMarkupVisualBands(segmentHeight, options.scale, lineThickness, lineCountHint)
        const linePlacement = options.linePlacement
        const baseStyle: CSSProperties = {
          position: 'absolute',
          left: (rect ? segmentRect.origin.x - rect.origin.x : segmentRect.origin.x) * options.scale,
          top: (rect ? segmentRect.origin.y - rect.origin.y : segmentRect.origin.y) * options.scale,
          width: segmentRect.size.width * options.scale,
          height: segmentRect.size.height * options.scale,
          background: 'transparent',
          pointerEvents: options.onClick ? 'auto' : 'none',
          cursor: options.onClick ? 'pointer' : 'default',
          zIndex: options.onClick ? 1 : 0
        }

        if (!linePlacement) {
          return (
            <div key={index} onPointerDown={options.onClick} style={{ ...baseStyle, overflow: 'hidden' }}>
              {!options.appearanceActive &&
                visualBands.map((band, bandIndex) => (
                  <div
                    key={bandIndex}
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: band.top,
                      width: '100%',
                      height: band.height,
                      background: resolvedColor,
                      opacity: options.opacity,
                      pointerEvents: 'none'
                    }}
                  />
                ))}
            </div>
          )
        }

        return (
          <div key={index} onPointerDown={options.onClick} style={baseStyle}>
            {!options.appearanceActive &&
              visualBands.map((band, bandIndex) => (
                <div
                  key={bandIndex}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: resolveTextMarkupLineTop(band, segmentHeight, lineThickness, options.scale, linePlacement),
                    width: '100%',
                    height: lineThickness,
                    background: resolvedColor,
                    opacity: options.opacity,
                    pointerEvents: 'none'
                  }}
                />
              ))}
          </div>
        )
      })}
    </>
  )
}

let pdfTextMarkupRenderers: BoxedAnnotationRenderer[] | null = null

function getPdfTextMarkupRenderers(): BoxedAnnotationRenderer[] {
  if (pdfTextMarkupRenderers) {
    return pdfTextMarkupRenderers
  }

  pdfTextMarkupRenderers = [
    createRenderer<PdfHighlightAnnoObject>({
      id: 'highlight',
      matches: (annotation): annotation is PdfHighlightAnnoObject => annotation.type === PdfAnnotationSubtype.HIGHLIGHT,
      render: ({ currentObject, scale, onClick, appearanceActive }) =>
        renderTextMarkupHitArea(currentObject, {
          scale,
          onClick,
          appearanceActive,
          fallbackColor: DEFAULT_ANNOTATION_COLORS[0],
          opacity: Math.min(currentObject.opacity ?? TEXT_MARKUP_HIGHLIGHT_OPACITY, TEXT_MARKUP_HIGHLIGHT_OPACITY)
        }),
      zIndex: 0,
      interactionDefaults: { isDraggable: false, isResizable: false, isRotatable: false },
      defaultBlendMode: PdfBlendMode.Multiply,
      useAppearanceStream: false
    }),
    createRenderer<PdfUnderlineAnnoObject>({
      id: 'underline',
      matches: (annotation): annotation is PdfUnderlineAnnoObject => annotation.type === PdfAnnotationSubtype.UNDERLINE,
      render: ({ currentObject, scale, onClick, appearanceActive }) =>
        renderTextMarkupHitArea(currentObject, {
          scale,
          onClick,
          appearanceActive,
          fallbackColor: '#E44234',
          opacity: Math.min(currentObject.opacity ?? TEXT_MARKUP_LINE_OPACITY, TEXT_MARKUP_LINE_OPACITY),
          linePlacement: 'underline'
        }),
      zIndex: 0,
      interactionDefaults: { isDraggable: false, isResizable: false, isRotatable: false },
      useAppearanceStream: false
    }),
    createRenderer<PdfStrikeOutAnnoObject>({
      id: 'strikeout',
      matches: (annotation): annotation is PdfStrikeOutAnnoObject => annotation.type === PdfAnnotationSubtype.STRIKEOUT,
      render: ({ currentObject, scale, onClick, appearanceActive }) =>
        renderTextMarkupHitArea(currentObject, {
          scale,
          onClick,
          appearanceActive,
          fallbackColor: '#E44234',
          opacity: Math.min(currentObject.opacity ?? TEXT_MARKUP_LINE_OPACITY, TEXT_MARKUP_LINE_OPACITY),
          linePlacement: 'strikeout'
        }),
      zIndex: 0,
      interactionDefaults: { isDraggable: false, isResizable: false, isRotatable: false },
      useAppearanceStream: false
    })
  ]

  return pdfTextMarkupRenderers
}

function buildAnnotationToolDefaultsPatch(toolId: string, color: string, strokeWidth: number) {
  const safeStrokeWidth = Math.max(1, Math.min(24, strokeWidth))

  switch (toolId) {
    case 'highlight':
      return { strokeColor: color, color, opacity: TEXT_MARKUP_HIGHLIGHT_OPACITY, blendMode: PdfBlendMode.Multiply }
    case 'underline':
    case 'strikeout':
      return { strokeColor: color, color, opacity: TEXT_MARKUP_LINE_OPACITY }
    case 'freeText':
      return { fontColor: color, strokeColor: color }
    case 'ink':
      return { strokeColor: color, color, strokeWidth: safeStrokeWidth }
    case 'square':
    case 'circle':
    case 'line':
    case 'lineArrow':
      return { strokeColor: color, strokeWidth: safeStrokeWidth }
    default:
      return { strokeColor: color, color, strokeWidth: safeStrokeWidth }
  }
}

function getAnnotationToolColor(tool: AnnotationTool | null, fallback: string) {
  const defaults = (tool?.defaults || {}) as Record<string, unknown>
  const color =
    typeof defaults.strokeColor === 'string'
      ? defaults.strokeColor
      : typeof defaults.color === 'string'
        ? defaults.color
        : typeof defaults.fontColor === 'string'
          ? defaults.fontColor
          : null

  return color || fallback
}

function LoadingShell({ message }: { message: string }) {
  return (
    <Wrapper>
      <Viewer>
        <LoadingWrap>
          <Spin size="small" />
          <span>{message}</span>
        </LoadingWrap>
      </Viewer>
    </Wrapper>
  )
}

function ErrorShell({ message }: { message: string }) {
  return (
    <Wrapper>
      <Viewer>
        <ErrorText>{message}</ErrorText>
      </Viewer>
    </Wrapper>
  )
}

const PdfPreview = memo(
  ({
    fileUrl,
    annotations = [],
    aiChanges = [],
    semanticBlocks = [],
    sentenceHighlight,
    targetViewLocation,
    targetViewLocationToken,
    selectedSemanticBlockId,
    selectedSemanticBlockIds,
    navigatedSemanticBlockIds,
    onPageClick,
    onSelectionSync,
    onViewportSync,
    onSelectionAction,
    onSelectionMenuAction,
    onSemanticBlockSelect,
    onSemanticAction,
    onHoveredSemanticBlockChange,
    onAddAnnotation,
    onAddAnnotationComment,
    onUpdateAnnotationComment,
    onDeleteAnnotationComment,
    onDeleteAiChange,
    onApplyAnnotations,
    semanticActionItems = [],
    selectionMenuItems = [],
    selectionActionLabel,
    addAnnotationLabel,
    applyAnnotationsLabel,
    applyAnnotationsDisabled,
    showZoomUsageHint = false,
    showStandaloneButton = false,
    onOpenStandalone,
    standaloneOpenTooltip,
    showAnnotationToolbar = false,
    annotationsJson,
    onAnnotationsJsonChange,
    annotationAuthor = DEFAULT_ANNOTATION_AUTHOR,
    readingNoteMarkers = [],
    onReadingNoteMarkerOpen,
    onReadingNoteMarkerEdit,
    onReadingNoteMarkerDelete,
    toolbarPlacement = 'internal',
    externalToolbarContainer = null,
    semanticInteractionsEnabled = true,
    floatingTranslationEnabled = true,
    onClose,
    closeTooltip,
    viewerMode = 'embedded'
  }: PdfPreviewProps) => {
    const { t } = useTranslation()
    const source = useMemo(() => normalizePdfPreviewSource(fileUrl), [fileUrl])
    const previousSourceUrlRef = useRef(source.normalizedUrl)
    const preservedViewStateRef = useRef<PdfPreviewViewState | null>(null)
    const [documentRevision, setDocumentRevision] = useState(0)
    const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null)
    const [loadFailure, setLoadFailure] = useState<{ message: string; noAccess: boolean } | null>(null)
    const [pdfPassword, setPdfPassword] = useState<string | null>(null)
    const [repairInProgress, setRepairInProgress] = useState(false)
    const [repairedFromDamage, setRepairedFromDamage] = useState(false)
    const loadGenerationRef = useRef(0)
    const repairAttemptedGenerationRef = useRef<number | null>(null)
    const [fallbackFontsReady, setFallbackFontsReady] = useState(arePdfFallbackFontsPreloaded)
    const {
      engine,
      isLoading: engineLoading,
      error: engineError
    } = usePdfiumEngine({
      wasmUrl: pdfiumWasmUrl,
      worker: false,
      fontFallback: PDF_FONT_FALLBACK
    })

    useEffect(() => {
      if (fallbackFontsReady) {
        return
      }
      let cancelled = false
      void preloadPdfFallbackFonts().then(() => {
        if (!cancelled) {
          setFallbackFontsReady(true)
        }
      })
      return () => {
        cancelled = true
      }
    }, [fallbackFontsReady])

    const handleViewStateChange = useCallback((state: PdfPreviewViewState) => {
      preservedViewStateRef.current = state
    }, [])

    const handleDocumentOpenFailed = useCallback(
      (errorCode?: PdfErrorCode) => {
        // Password errors go to the in-viewer prompt; encrypted files must never be "repaired"
        // (pdf-lib cannot decrypt, the copy would render blank).
        const generation = loadGenerationRef.current
        if (!pdfBuffer || errorCode === PdfErrorCode.Password || repairAttemptedGenerationRef.current === generation) {
          return
        }
        repairAttemptedGenerationRef.current = generation
        setRepairInProgress(true)
        void repairPdfBytes(pdfBuffer)
          .then((repaired) => {
            if (!repaired || loadGenerationRef.current !== generation) {
              return
            }
            logger.info('Opened damaged PDF from a structurally repaired copy', {
              fileName: source.fileName,
              errorCode
            })
            setRepairedFromDamage(true)
            setPdfBuffer(repaired)
            setDocumentRevision((value) => value + 1)
          })
          .finally(() => setRepairInProgress(false))
      },
      [pdfBuffer, source.fileName]
    )

    const handleSubmitPassword = useCallback((password: string) => {
      setPdfPassword(password)
      setDocumentRevision((value) => value + 1)
    }, [])

    useEffect(() => {
      let cancelled = false
      const previousSourceUrl = previousSourceUrlRef.current
      const pathChanged = previousSourceUrl !== source.normalizedUrl
      previousSourceUrlRef.current = source.normalizedUrl
      setLoadFailure(null)
      loadGenerationRef.current += 1
      setRepairedFromDamage(false)
      if (pathChanged) {
        setPdfPassword(null)
      }

      if (!source.normalizedUrl) {
        preservedViewStateRef.current = null
        setPdfBuffer(null)
        return () => {
          cancelled = true
        }
      }

      if (pathChanged) {
        preservedViewStateRef.current = null
        setPdfBuffer(null)
      }

      window.api.fs
        .read(source.normalizedUrl)
        .then((data) => {
          if (cancelled) {
            return
          }
          setPdfBuffer(toArrayBuffer(data as ArrayBuffer | Uint8Array))
          setDocumentRevision((value) => value + 1)
        })
        .catch((error) => {
          if (cancelled) {
            return
          }
          if (pathChanged) {
            setPdfBuffer(null)
          }
          const message = String(error?.message || '')
          setLoadFailure({ message, noAccess: /ENOENT|EACCES|EPERM|EISDIR/.test(message) })
        })

      return () => {
        cancelled = true
      }
    }, [fileUrl, source.normalizedUrl])

    // Worded here and not in the effect above, which would read the file again after a change of the UI language.
    let loadError: string | null = null
    if (loadFailure?.noAccess) {
      loadError = `${t('writing.pdf.openError.notFound')} (${loadFailure.message})`
    } else if (loadFailure) {
      loadError = loadFailure.message || t('writing.pdfLoadFailed', PDF_LOAD_FAILED_TEXT)
    }

    const plugins = useMemo(() => {
      if (!pdfBuffer) {
        return []
      }

      return [
        {
          package: DocumentManagerPluginPackage,
          config: {
            initialDocuments: [
              {
                buffer: pdfBuffer.slice(0),
                name: source.fileName,
                documentId: source.documentId,
                password: pdfPassword ?? undefined,
                autoActivate: true
              }
            ]
          }
        },
        { package: ViewportPluginPackage },
        {
          package: ScrollPluginPackage,
          config: {
            defaultPageGap: 12
          }
        },
        { package: RenderPluginPackage },
        { package: InteractionManagerPluginPackage },
        {
          package: PanPluginPackage,
          config: {
            defaultMode: 'never'
          }
        },
        {
          package: SpreadPluginPackage,
          config: {
            defaultSpreadMode: SpreadMode.None
          }
        },
        { package: RotatePluginPackage },
        { package: ExportPluginPackage },
        { package: PrintPluginPackage },
        {
          package: TilingPluginPackage,
          config: {
            tileSize: 768,
            overlapPx: 2.5,
            extraRings: 0
          }
        },
        {
          package: SelectionPluginPackage,
          config: {
            menuHeight: 48,
            toleranceFactor: 0.35,
            minSelectionDragDistance: 1
          }
        },
        {
          package: ZoomPluginPackage,
          config: {
            defaultZoomLevel: ZoomMode.FitWidth,
            minZoom: MIN_SCALE,
            maxZoom: MAX_SCALE
          }
        },
        { package: SearchPluginPackage },
        { package: CapturePluginPackage },
        { package: HistoryPluginPackage },
        {
          package: AnnotationPluginPackage,
          config: {
            annotationAuthor,
            autoCommit: true,
            selectAfterCreate: true,
            deactivateToolAfterCreate: false
          }
        },
        { package: FullscreenPluginPackage },
        {
          package: ThumbnailPluginPackage,
          config: {
            width: 120,
            paddingY: 10
          }
        },
        { package: CommandsPluginPackage },
        { package: I18nPluginPackage }
      ] as unknown as PluginBatchRegistrations
    }, [annotationAuthor, pdfBuffer, pdfPassword, source.documentId, source.fileName])

    if (engineError) {
      return <ErrorShell message={engineError.message || t('writing.pdfLoadFailed', PDF_LOAD_FAILED_TEXT)} />
    }

    if (engineLoading || !engine) {
      return <LoadingShell message={t('writing.pdfLoading', PDF_LOADING_TEXT)} />
    }

    if (loadError && !pdfBuffer) {
      return <ErrorShell message={loadError} />
    }

    // Wait for the bundled CJK fallback fonts: PDFium asks for them synchronously while rendering.
    if (!pdfBuffer || !fallbackFontsReady) {
      return <LoadingShell message={t('writing.pdfLoading', PDF_LOADING_TEXT)} />
    }

    return (
      <EmbedPDF key={`${source.documentId}:${documentRevision}`} engine={engine} plugins={plugins}>
        {({ activeDocumentId }) => (
          <PdfPreviewDocumentContent
            fileUrl={fileUrl}
            annotations={annotations}
            aiChanges={aiChanges}
            semanticBlocks={semanticBlocks}
            sentenceHighlight={sentenceHighlight}
            targetViewLocation={targetViewLocation}
            targetViewLocationToken={targetViewLocationToken}
            selectedSemanticBlockId={selectedSemanticBlockId}
            selectedSemanticBlockIds={selectedSemanticBlockIds}
            navigatedSemanticBlockIds={navigatedSemanticBlockIds}
            onPageClick={onPageClick}
            onSelectionSync={onSelectionSync}
            onViewportSync={onViewportSync}
            onSelectionAction={onSelectionAction}
            onSelectionMenuAction={onSelectionMenuAction}
            onSemanticBlockSelect={onSemanticBlockSelect}
            onSemanticAction={onSemanticAction}
            onHoveredSemanticBlockChange={onHoveredSemanticBlockChange}
            onAddAnnotation={onAddAnnotation}
            onAddAnnotationComment={onAddAnnotationComment}
            onUpdateAnnotationComment={onUpdateAnnotationComment}
            onDeleteAnnotationComment={onDeleteAnnotationComment}
            onDeleteAiChange={onDeleteAiChange}
            onApplyAnnotations={onApplyAnnotations}
            semanticActionItems={semanticActionItems}
            selectionMenuItems={selectionMenuItems}
            selectionActionLabel={selectionActionLabel}
            addAnnotationLabel={addAnnotationLabel}
            applyAnnotationsLabel={applyAnnotationsLabel}
            applyAnnotationsDisabled={applyAnnotationsDisabled}
            showZoomUsageHint={showZoomUsageHint}
            showStandaloneButton={showStandaloneButton}
            onOpenStandalone={onOpenStandalone}
            standaloneOpenTooltip={standaloneOpenTooltip}
            showAnnotationToolbar={showAnnotationToolbar}
            annotationsJson={annotationsJson}
            onAnnotationsJsonChange={onAnnotationsJsonChange}
            annotationAuthor={annotationAuthor}
            readingNoteMarkers={readingNoteMarkers}
            onReadingNoteMarkerOpen={onReadingNoteMarkerOpen}
            onReadingNoteMarkerEdit={onReadingNoteMarkerEdit}
            onReadingNoteMarkerDelete={onReadingNoteMarkerDelete}
            toolbarPlacement={toolbarPlacement}
            externalToolbarContainer={externalToolbarContainer}
            semanticInteractionsEnabled={semanticInteractionsEnabled}
            floatingTranslationEnabled={floatingTranslationEnabled}
            onClose={onClose}
            closeTooltip={closeTooltip}
            viewerMode={viewerMode}
            documentId={activeDocumentId ?? source.documentId}
            initialError={loadError}
            repairInProgress={repairInProgress}
            repairedFromDamage={repairedFromDamage}
            onDocumentOpenFailed={handleDocumentOpenFailed}
            onSubmitPassword={handleSubmitPassword}
            initialViewState={preservedViewStateRef.current}
            initialViewStateToken={documentRevision}
            onViewStateChange={handleViewStateChange}
          />
        )}
      </EmbedPDF>
    )
  }
)

function PdfPreviewDocumentContent({
  documentId,
  annotations = [],
  aiChanges = [],
  semanticBlocks = [],
  sentenceHighlight,
  selectedSemanticBlockId,
  selectedSemanticBlockIds,
  navigatedSemanticBlockIds,
  onPageClick,
  onSelectionSync,
  onViewportSync,
  onSelectionAction,
  onSelectionMenuAction,
  onSemanticBlockSelect,
  onSemanticAction,
  onHoveredSemanticBlockChange,
  onAddAnnotation,
  onAddAnnotationComment,
  onUpdateAnnotationComment,
  onDeleteAnnotationComment,
  onDeleteAiChange,
  onApplyAnnotations,
  semanticActionItems = [],
  selectionMenuItems = [],
  selectionActionLabel,
  addAnnotationLabel,
  applyAnnotationsLabel,
  applyAnnotationsDisabled,
  showZoomUsageHint = false,
  showStandaloneButton = false,
  onOpenStandalone,
  standaloneOpenTooltip,
  showAnnotationToolbar = false,
  annotationsJson,
  onAnnotationsJsonChange,
  readingNoteMarkers = [],
  onReadingNoteMarkerOpen,
  onReadingNoteMarkerEdit,
  onReadingNoteMarkerDelete,
  toolbarPlacement = 'internal',
  externalToolbarContainer = null,
  semanticInteractionsEnabled = true,
  floatingTranslationEnabled = true,
  onClose,
  closeTooltip,
  viewerMode = 'embedded',
  initialError,
  repairInProgress = false,
  repairedFromDamage = false,
  onDocumentOpenFailed,
  onSubmitPassword,
  initialViewState,
  initialViewStateToken,
  targetViewLocation,
  targetViewLocationToken,
  onViewStateChange
}: PdfPreviewDocumentContentProps) {
  const { t } = useTranslation()
  // Callers may pass their own wording; the defaults follow the UI language.
  const selectionActionText = selectionActionLabel ?? t('pdfPreview.addToChat')
  const addAnnotationText = addAnnotationLabel ?? t('pdfPreview.addAnnotation')
  const applyAnnotationsText = applyAnnotationsLabel ?? t('pdfPreview.applyAnnotationsWithAi')
  const standaloneOpenText = standaloneOpenTooltip ?? t('pdfPreview.openStandalone')
  const [passwordInput, setPasswordInput] = useState('')
  const viewerRef = useRef<HTMLDivElement | null>(null)
  const viewportSyncTimerRef = useRef<number | null>(null)
  const annotationSyncTimerRef = useRef<number | null>(null)
  const selectionRequestIdRef = useRef(0)
  const restoredViewTokenRef = useRef<number | null>(null)
  const navigationTokenRef = useRef<number | null>(null)
  const importedAnnotationsJsonRef = useRef<string | null>(null)
  const isHydratingAnnotationsRef = useRef(false)
  const viewerSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 })
  const resizeZoomTimerRef = useRef<number | null>(null)
  const viewportSyncFingerprintRef = useRef<string | null>(null)
  const fitResizeInitializedRef = useRef(false)
  const renderProbeTimerRef = useRef<number | null>(null)
  const renderRefreshFrameRef = useRef<number | null>(null)
  const renderRefreshDoneRef = useRef(false)
  const pageIndicatorTimerRef = useRef<number | null>(null)
  const annotationSelectionClearFrameRef = useRef<number | null>(null)
  const documentState = useDocumentState(documentId)
  const { state: scrollState, provides: scrollScope } = useScroll(documentId)
  const { state: zoomState, provides: zoomScope } = useZoom(documentId)
  const { provides: selectionCapability } = useSelectionCapability()
  const { provides: annotationCapability } = useAnnotationCapability()
  const { provides: historyCapability } = useHistoryCapability()
  const { provides: interactionCapability } = useInteractionManagerCapability()
  const selectionScope = useMemo(
    () => selectionCapability?.forDocument(documentId) ?? null,
    [selectionCapability, documentId]
  )
  const annotationScope = useMemo(
    () => annotationCapability?.forDocument(documentId) ?? null,
    [annotationCapability, documentId]
  )
  const historyScope = useMemo(
    () => historyCapability?.forDocument(documentId) ?? null,
    [historyCapability, documentId]
  )
  const pdfDocument = documentState?.document ?? null
  const currentScale = zoomState.currentZoomLevel || 1
  const currentPage = scrollState.currentPage || 1
  const totalPages = scrollState.totalPages || pdfDocument?.pages.length || 0
  const renderError = documentState?.status === 'error' ? documentState.error : initialError
  const openErrorCode = documentState?.status === 'error' ? documentState.errorCode : undefined
  const passwordRequired = openErrorCode === PdfErrorCode.Password
  const isLoaded = documentState?.status === 'loaded' && Boolean(pdfDocument)
  const isStandaloneViewer = viewerMode === 'standalone'
  const readableRenderError = useMemo(() => {
    if (!renderError) {
      return null
    }
    switch (openErrorCode) {
      case PdfErrorCode.WrongFormat:
      case PdfErrorCode.Unknown:
        return t('writing.pdf.openError.damaged')
      case PdfErrorCode.NotFound:
        return t('writing.pdf.openError.notFound')
      case PdfErrorCode.Security:
        return t('writing.pdf.openError.security')
      default:
        return renderError
    }
  }, [openErrorCode, renderError, t])

  useEffect(() => {
    if (documentState?.status === 'error') {
      onDocumentOpenFailed?.(documentState.errorCode)
    }
  }, [documentState?.errorCode, documentState?.status, onDocumentOpenFailed])

  const handlePasswordSubmit = useCallback(() => {
    if (passwordInput) {
      onSubmitPassword?.(passwordInput)
    }
  }, [onSubmitPassword, passwordInput])
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [latestSelectionPayload, setLatestSelectionPayload] = useState<PdfPreviewSelectionPayload | null>(null)
  const [annotationDraft, setAnnotationDraft] = useState<PdfPreviewSelectionPayload | null>(null)
  const [annotationInput, setAnnotationInput] = useState('')
  const [annotationSaving, setAnnotationSaving] = useState(false)
  const [activeInspector, setActiveInspector] = useState<OverlayInspectorState | null>(null)
  const [annotationCommentDrafts, setAnnotationCommentDrafts] = useState<Record<string, string>>({})
  const [newAnnotationComment, setNewAnnotationComment] = useState('')
  const [inspectorBusyKey, setInspectorBusyKey] = useState<string | null>(null)
  const [pageJumpValue, setPageJumpValue] = useState('1')
  const [hasRenderedPage, setHasRenderedPage] = useState(false)
  const [pageIndicatorVisible, setPageIndicatorVisible] = useState(false)
  const [hoveredSemanticBlockId, setHoveredSemanticBlockId] = useState<string | null>(null)
  const [isTextSelecting, setIsTextSelecting] = useState(false)
  const [hasTextSelection, setHasTextSelection] = useState(false)
  const [isMarkerDragging, setIsMarkerDragging] = useState(false)
  const [activeAnnotationToolId, setActiveAnnotationToolId] = useState<string | null>(null)
  const textSelectionStateRef = useRef({ hasSelection: false, isSelecting: false })

  const annotationsByPage = useMemo(
    () =>
      annotations.reduce<Record<number, PdfAnnotationRecord[]>>((groups, annotation) => {
        const pageAnnotations = groups[annotation.pageNumber] || []
        pageAnnotations.push(annotation)
        groups[annotation.pageNumber] = pageAnnotations
        return groups
      }, {}),
    [annotations]
  )
  const aiChangesByPage = useMemo(
    () =>
      aiChanges.reduce<Record<number, PdfAiChangeRecord[]>>((groups, change) => {
        const pageChanges = groups[change.pageNumber] || []
        pageChanges.push(change)
        groups[change.pageNumber] = pageChanges
        return groups
      }, {}),
    [aiChanges]
  )
  const semanticBlocksByPage = useMemo(
    () =>
      semanticBlocks.reduce<Record<number, PdfSemanticBlockRecord[]>>((groups, block) => {
        const pageBlocks = groups[block.pageNumber] || []
        pageBlocks.push(block)
        groups[block.pageNumber] = pageBlocks
        return groups
      }, {}),
    [semanticBlocks]
  )
  const readingNoteMarkersByPage = useMemo(
    () =>
      readingNoteMarkers.reduce<Record<number, PdfReadingNoteMarker[]>>((groups, marker) => {
        const pageMarkers = groups[marker.pageNumber] || []
        pageMarkers.push(marker)
        groups[marker.pageNumber] = pageMarkers
        return groups
      }, {}),
    [readingNoteMarkers]
  )

  const effectiveSelectedSemanticBlockIds = useMemo(() => {
    const rawIds =
      Array.isArray(selectedSemanticBlockIds) && selectedSemanticBlockIds.length > 0
        ? selectedSemanticBlockIds
        : selectedSemanticBlockId
          ? [selectedSemanticBlockId]
          : []
    return Array.from(new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean)))
  }, [selectedSemanticBlockId, selectedSemanticBlockIds])
  const effectiveNavigatedSemanticBlockIds = useMemo(() => {
    const explicitIds = Array.isArray(navigatedSemanticBlockIds) ? navigatedSemanticBlockIds : []
    const targetIds = Array.isArray(targetViewLocation?.highlightBlockIds) ? targetViewLocation.highlightBlockIds : []
    return Array.from(new Set([...explicitIds, ...targetIds].map((id) => String(id || '').trim()).filter(Boolean)))
  }, [navigatedSemanticBlockIds, targetViewLocation?.highlightBlockIds])
  const sortedAiChanges = useMemo(
    () =>
      [...aiChanges].sort((left, right) => {
        if (left.pageNumber !== right.pageNumber) {
          return left.pageNumber - right.pageNumber
        }
        const leftRect = left.rects[0]
        const rightRect = right.rects[0]
        if (leftRect && rightRect && leftRect.top !== rightRect.top) {
          return leftRect.top - rightRect.top
        }
        if (leftRect && rightRect && leftRect.left !== rightRect.left) {
          return leftRect.left - rightRect.left
        }
        return left.createdAt.localeCompare(right.createdAt)
      }),
    [aiChanges]
  )
  const aiChangeBadgeNumbers = useMemo(
    () => new Map(sortedAiChanges.map((change, index) => [change.id, index + 1])),
    [sortedAiChanges]
  )
  const annotationCommentCount = useMemo(
    () => annotations.reduce((total, annotation) => total + annotation.comments.length, 0),
    [annotations]
  )
  const suppressSemanticSelection =
    !semanticInteractionsEnabled ||
    isMarkerDragging ||
    isTextSelecting ||
    hasTextSelection ||
    Boolean(contextMenu) ||
    Boolean(activeAnnotationToolId)
  const activeAnnotation = useMemo(
    () =>
      activeInspector?.kind === 'annotation'
        ? annotations.find((annotation) => annotation.id === activeInspector.id) || null
        : null,
    [activeInspector, annotations]
  )
  const activeAiChange = useMemo(
    () =>
      activeInspector?.kind === 'aiChange'
        ? aiChanges.find((change) => change.id === activeInspector.id) || null
        : null,
    [activeInspector, aiChanges]
  )
  const disableApplyAnnotations =
    Boolean(applyAnnotationsDisabled) ||
    annotationCommentCount === 0 ||
    annotations.some((annotation) => annotation.applyState === 'applying') ||
    !onApplyAnnotations
  const isTextMarkupAnnotationToolActive = Boolean(
    activeAnnotationToolId &&
      (activeAnnotationToolId === 'highlight' ||
        activeAnnotationToolId === 'underline' ||
        activeAnnotationToolId === 'strikeout')
  )

  useEffect(() => {
    onHoveredSemanticBlockChange?.(suppressSemanticSelection ? null : hoveredSemanticBlockId)
  }, [hoveredSemanticBlockId, onHoveredSemanticBlockChange, suppressSemanticSelection])

  useEffect(() => {
    if (semanticInteractionsEnabled) {
      return
    }
    setHoveredSemanticBlockId(null)
  }, [semanticInteractionsEnabled])

  const showPageIndicatorTemporarily = useCallback(() => {
    if (!totalPages) {
      return
    }
    setPageIndicatorVisible(true)
    if (pageIndicatorTimerRef.current != null) {
      window.clearTimeout(pageIndicatorTimerRef.current)
    }
    pageIndicatorTimerRef.current = window.setTimeout(() => {
      pageIndicatorTimerRef.current = null
      setPageIndicatorVisible(false)
    }, 2400)
  }, [totalPages])

  useEffect(() => {
    return () => {
      if (pageIndicatorTimerRef.current != null) {
        window.clearTimeout(pageIndicatorTimerRef.current)
      }
    }
  }, [])

  const buildViewStateSnapshot = useCallback(
    (metric: PageVisibilityMetrics | null | undefined): PdfPreviewViewState | null => {
      const payload = buildViewportSyncPayload(metric)
      if (!payload) {
        return null
      }

      return {
        ...payload,
        zoomLevel: currentScale || 1
      }
    },
    [currentScale]
  )

  const refreshSelectionPayload = useCallback(
    async (emitSync = false) => {
      if (!selectionScope || !pdfDocument) {
        setLatestSelectionPayload(null)
        return null
      }

      if (!selectionScope.getState().selection) {
        setLatestSelectionPayload(null)
        return null
      }

      const requestId = selectionRequestIdRef.current + 1
      selectionRequestIdRef.current = requestId

      try {
        const [textLines, formattedSelection] = await Promise.all([
          selectionScope.getSelectedText().toPromise(),
          Promise.resolve(selectionScope.getFormattedSelection())
        ])

        if (selectionRequestIdRef.current !== requestId) {
          return null
        }

        const payload = buildPdfPreviewSelectionPayload({
          formattedSelection: formattedSelection as FormattedSelection[],
          textLines,
          pages: pdfDocument.pages
        })

        setLatestSelectionPayload(payload)
        if (payload && emitSync && onSelectionSync) {
          onSelectionSync({
            pageNumber: payload.pageNumber,
            x: payload.x,
            y: payload.y
          })
        }

        return payload
      } catch {
        if (selectionRequestIdRef.current === requestId) {
          setLatestSelectionPayload(null)
        }
        return null
      }
    },
    [onSelectionSync, pdfDocument, selectionScope]
  )

  const openSelectionMenu = useCallback(
    async (options?: {
      anchor?: Omit<ContextMenuState, 'payload'> | null
      emitSync?: boolean
      fallbackPayload?: PdfPreviewSelectionPayload | null
    }) => {
      const payload =
        (await refreshSelectionPayload(options?.emitSync)) ?? options?.fallbackPayload ?? latestSelectionPayload

      if (!payload?.text.trim()) {
        setContextMenu(null)
        return null
      }

      const anchor = options?.anchor ?? buildSelectionMenuAnchorFromPayload(payload, viewerRef.current)
      if (!anchor) {
        setContextMenu(null)
        return payload
      }

      setContextMenu({
        ...anchor,
        payload
      })

      return payload
    },
    [latestSelectionPayload, refreshSelectionPayload]
  )

  const clearSelectionUi = useCallback(
    (options?: { clearPdfSelection?: boolean }) => {
      selectionRequestIdRef.current += 1
      if (options?.clearPdfSelection !== false) {
        clearPdfViewerSelection(selectionScope)
      } else {
        window.getSelection()?.removeAllRanges()
      }

      textSelectionStateRef.current = { hasSelection: false, isSelecting: false }
      setContextMenu(null)
      setLatestSelectionPayload(null)
      setHoveredSemanticBlockId(null)
      setIsTextSelecting(false)
      setHasTextSelection(false)
    },
    [selectionScope]
  )

  useEffect(() => {
    if (!selectionCapability || !documentId) {
      return
    }

    selectionCapability.enableForMode(
      'pointerMode',
      {
        enableSelection: !isMarkerDragging,
        showSelectionRects: !isMarkerDragging,
        enableMarquee: false,
        showMarqueeRects: false
      },
      documentId
    )

    if (!isMarkerDragging) {
      return
    }

    clearSelectionUi()
    window.getSelection()?.removeAllRanges()
    setHoveredSemanticBlockId(null)
    return () => {
      selectionCapability.enableForMode(
        'pointerMode',
        {
          enableSelection: true,
          showSelectionRects: true,
          enableMarquee: false,
          showMarqueeRects: false
        },
        documentId
      )
    }
  }, [clearSelectionUi, documentId, isMarkerDragging, selectionCapability])

  useEffect(() => {
    if (!interactionCapability || !documentId) {
      return
    }

    const scope = interactionCapability.forDocument(documentId)
    if (isMarkerDragging) {
      scope.pause()
      clearSelectionUi()
      return () => {
        scope.resume()
      }
    }

    scope.resume()
    return
  }, [clearSelectionUi, documentId, interactionCapability, isMarkerDragging])

  useEffect(() => {
    if (!activeInspector) {
      return
    }

    if (activeInspector.kind === 'annotation' && !activeAnnotation) {
      setActiveInspector(null)
    }

    if (activeInspector.kind === 'aiChange' && !activeAiChange) {
      setActiveInspector(null)
    }
  }, [activeAiChange, activeAnnotation, activeInspector])

  useEffect(() => {
    if (!activeAnnotation) {
      setAnnotationCommentDrafts({})
      setNewAnnotationComment('')
      return
    }

    setAnnotationCommentDrafts(
      Object.fromEntries(activeAnnotation.comments.map((comment) => [comment.id, comment.content]))
    )
    setNewAnnotationComment('')
  }, [activeAnnotation])

  useEffect(() => {
    return () => {
      if (viewportSyncTimerRef.current) {
        window.clearTimeout(viewportSyncTimerRef.current)
      }
      if (annotationSyncTimerRef.current) {
        window.clearTimeout(annotationSyncTimerRef.current)
      }
      if (resizeZoomTimerRef.current) {
        window.clearTimeout(resizeZoomTimerRef.current)
      }
      if (renderProbeTimerRef.current) {
        window.clearInterval(renderProbeTimerRef.current)
      }
      if (renderRefreshFrameRef.current != null) {
        window.cancelAnimationFrame(renderRefreshFrameRef.current)
      }
      if (annotationSelectionClearFrameRef.current != null) {
        window.cancelAnimationFrame(annotationSelectionClearFrameRef.current)
      }
    }
  }, [])

  useEffect(() => {
    viewerSizeRef.current = { width: 0, height: 0 }
    viewportSyncFingerprintRef.current = null
    fitResizeInitializedRef.current = false
    renderRefreshDoneRef.current = false
    navigationTokenRef.current = null
    importedAnnotationsJsonRef.current = null
    isHydratingAnnotationsRef.current = false
    setHasRenderedPage(false)
    setHoveredSemanticBlockId(null)
    setActiveAnnotationToolId(null)

    if (annotationSyncTimerRef.current) {
      window.clearTimeout(annotationSyncTimerRef.current)
      annotationSyncTimerRef.current = null
    }
    if (renderProbeTimerRef.current) {
      window.clearInterval(renderProbeTimerRef.current)
      renderProbeTimerRef.current = null
    }
    if (renderRefreshFrameRef.current != null) {
      window.cancelAnimationFrame(renderRefreshFrameRef.current)
      renderRefreshFrameRef.current = null
    }
    if (annotationSelectionClearFrameRef.current != null) {
      window.cancelAnimationFrame(annotationSelectionClearFrameRef.current)
      annotationSelectionClearFrameRef.current = null
    }
  }, [documentId])

  useEffect(() => {
    if (!isLoaded || !zoomScope) {
      return
    }

    const viewerElement = viewerRef.current
    if (!viewerElement || typeof ResizeObserver === 'undefined') {
      return
    }

    const syncZoomLevel = (width: number, height: number) => {
      if (width <= 0 || height <= 0) {
        return
      }

      const previousSize = viewerSizeRef.current
      if (previousSize.width === width && previousSize.height === height) {
        return
      }

      viewerSizeRef.current = { width, height }
      if (!fitResizeInitializedRef.current) {
        fitResizeInitializedRef.current = true
        return
      }

      if (zoomState.zoomLevel !== ZoomMode.FitWidth && zoomState.zoomLevel !== ZoomMode.FitPage) {
        return
      }

      if (resizeZoomTimerRef.current) {
        window.clearTimeout(resizeZoomTimerRef.current)
      }

      resizeZoomTimerRef.current = window.setTimeout(() => {
        resizeZoomTimerRef.current = null
        zoomScope.requestZoom(zoomState.zoomLevel)
      }, FIT_MODE_RESIZE_DEBOUNCE_MS)
    }

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) {
        return
      }

      syncZoomLevel(entry.contentRect.width, entry.contentRect.height)
    })

    syncZoomLevel(viewerElement.clientWidth, viewerElement.clientHeight)
    resizeObserver.observe(viewerElement)

    return () => {
      resizeObserver.disconnect()
      if (resizeZoomTimerRef.current) {
        window.clearTimeout(resizeZoomTimerRef.current)
        resizeZoomTimerRef.current = null
      }
    }
  }, [documentId, isLoaded, zoomScope, zoomState.zoomLevel])

  useEffect(() => {
    if (!isLoaded || !pdfDocument || hasRenderedPage) {
      return
    }

    renderProbeTimerRef.current = window.setInterval(() => {
      const renderedImage = viewerRef.current?.querySelector('img')
      if (!(renderedImage instanceof HTMLImageElement)) {
        return
      }
      if (!renderedImage.complete || renderedImage.naturalWidth <= 0) {
        return
      }

      if (renderProbeTimerRef.current) {
        window.clearInterval(renderProbeTimerRef.current)
        renderProbeTimerRef.current = null
      }
      setHasRenderedPage(true)
    }, 250)

    return () => {
      if (renderProbeTimerRef.current) {
        window.clearInterval(renderProbeTimerRef.current)
        renderProbeTimerRef.current = null
      }
    }
  }, [documentId, hasRenderedPage, isLoaded, pdfDocument])

  useEffect(() => {
    if (!hasRenderedPage || renderRefreshDoneRef.current) {
      return
    }

    renderRefreshDoneRef.current = true
    renderRefreshFrameRef.current = window.requestAnimationFrame(() => {
      renderRefreshFrameRef.current = null
      forceViewerRepaint(viewerRef.current)
    })

    return () => {
      if (renderRefreshFrameRef.current != null) {
        window.cancelAnimationFrame(renderRefreshFrameRef.current)
        renderRefreshFrameRef.current = null
      }
    }
  }, [hasRenderedPage])

  useEffect(() => {
    if (!selectionScope) {
      textSelectionStateRef.current = { hasSelection: false, isSelecting: false }
      setLatestSelectionPayload(null)
      setIsTextSelecting(false)
      setHasTextSelection(false)
      return
    }

    const unsubscribeSelectionChange = selectionScope.onSelectionChange((selection) => {
      textSelectionStateRef.current.hasSelection = Boolean(selection)
      setHoveredSemanticBlockId(null)
      setHasTextSelection(Boolean(selection))
      if (!selection) {
        textSelectionStateRef.current.isSelecting = false
        setContextMenu(null)
        setIsTextSelecting(false)
      }
    })

    const unsubscribeBeginSelection = selectionScope.onBeginSelection(() => {
      textSelectionStateRef.current = { hasSelection: true, isSelecting: true }
      setHoveredSemanticBlockId(null)
      setContextMenu(null)
      setIsTextSelecting(true)
      setHasTextSelection(true)
    })

    const unsubscribeSelectionEnd = selectionScope.onEndSelection(() => {
      textSelectionStateRef.current.isSelecting = false
      setIsTextSelecting(false)
      if (!annotationScope?.getActiveTool()) {
        void openSelectionMenu({ emitSync: true })
      }
    })

    const unsubscribeEmptySpaceClick = selectionScope.onEmptySpaceClick(() => {
      clearSelectionUi()
    })

    return () => {
      unsubscribeSelectionChange?.()
      unsubscribeBeginSelection?.()
      unsubscribeSelectionEnd?.()
      unsubscribeEmptySpaceClick?.()
    }
  }, [annotationScope, clearSelectionUi, openSelectionMenu, selectionScope])

  useEffect(() => {
    if (!annotationScope) {
      setActiveAnnotationToolId(null)
      return
    }

    setActiveAnnotationToolId(annotationScope.getActiveTool()?.id ?? null)
    return annotationScope.onActiveToolChange((tool) => {
      const nextToolId = tool?.id ?? null
      setActiveAnnotationToolId(nextToolId)
      if (nextToolId) {
        clearSelectionUi()
        annotationScope.deselectAnnotation()
      }
    })
  }, [annotationScope, clearSelectionUi])

  useEffect(() => {
    if (!isLoaded || !annotationScope || annotationsJson === undefined) {
      return
    }

    const normalizedJson = String(annotationsJson || '').trim()
    if (importedAnnotationsJsonRef.current === normalizedJson) {
      return
    }

    const { items, error } = parseEmbedPdfAnnotationsJson(normalizedJson)
    if (error) {
      logger.warn('Failed to parse persisted PDF annotations; skipping import.', error)
    }

    importedAnnotationsJsonRef.current = normalizedJson
    isHydratingAnnotationsRef.current = true
    annotationScope.deleteAllAnnotations()
    if (items.length > 0) {
      annotationScope.importAnnotations(items)
    }

    const releaseHydrationTimer = window.setTimeout(() => {
      isHydratingAnnotationsRef.current = false
    }, 0)

    return () => {
      window.clearTimeout(releaseHydrationTimer)
      isHydratingAnnotationsRef.current = false
    }
  }, [annotationScope, annotationsJson, isLoaded])

  useEffect(() => {
    if (!showAnnotationToolbar || !annotationScope || !selectionScope) {
      return
    }

    return annotationScope.onAnnotationEvent((event) => {
      if (
        event.type !== 'create' ||
        event.committed ||
        isHydratingAnnotationsRef.current ||
        !isPdfTextMarkupAnnotationType(event.annotation.type)
      ) {
        return
      }

      if (annotationSelectionClearFrameRef.current != null) {
        window.cancelAnimationFrame(annotationSelectionClearFrameRef.current)
      }

      annotationSelectionClearFrameRef.current = window.requestAnimationFrame(() => {
        annotationSelectionClearFrameRef.current = null
        clearSelectionUi()
      })
    })
  }, [annotationScope, clearSelectionUi, selectionScope, showAnnotationToolbar])

  useEffect(() => {
    if (!annotationScope || !onAnnotationsJsonChange) {
      return
    }

    return annotationScope.onAnnotationEvent((event) => {
      if (event.type === 'loaded' || isHydratingAnnotationsRef.current) {
        return
      }

      if (annotationSyncTimerRef.current) {
        window.clearTimeout(annotationSyncTimerRef.current)
      }

      annotationSyncTimerRef.current = window.setTimeout(() => {
        annotationSyncTimerRef.current = null
        if (isHydratingAnnotationsRef.current) {
          return
        }

        annotationScope.exportAnnotations().wait(
          (items) => {
            const json = serializeEmbedPdfAnnotations(items)
            importedAnnotationsJsonRef.current = json
            void Promise.resolve(onAnnotationsJsonChange(json)).catch((error) => {
              logger.warn('Failed to persist PDF annotations.', error as Error)
            })
          },
          (error) => {
            logger.warn('Failed to export PDF annotations.', error)
          }
        )
      }, ANNOTATION_SYNC_DEBOUNCE_MS)
    })
  }, [annotationScope, onAnnotationsJsonChange])

  useEffect(() => {
    const viewerElement = viewerRef.current
    if (!viewerElement || !zoomScope || !isLoaded) {
      return
    }

    const handleWheel = (event: WheelEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || isInteractiveOverlayTarget(event.target)) {
        return
      }

      const currentZoom = zoomScope.getState().currentZoomLevel || currentScale || 1
      const nextZoom = computeSmoothWheelZoom({
        currentZoom,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        minZoom: MIN_SCALE,
        maxZoom: MAX_SCALE
      })

      event.preventDefault()
      event.stopPropagation()

      if (Math.abs(nextZoom - currentZoom) < 0.001) {
        return
      }

      const rect = viewerElement.getBoundingClientRect()
      zoomScope.requestZoom(nextZoom, {
        vx: event.clientX - rect.left,
        vy: event.clientY - rect.top
      })
    }

    viewerElement.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      viewerElement.removeEventListener('wheel', handleWheel)
    }
  }, [currentScale, isLoaded, zoomScope])

  useEffect(() => {
    if (!scrollScope || (!onViewportSync && !onViewStateChange)) {
      return
    }

    return scrollScope.onScroll((metrics) => {
      if (viewportSyncTimerRef.current) {
        window.clearTimeout(viewportSyncTimerRef.current)
      }

      viewportSyncTimerRef.current = window.setTimeout(() => {
        viewportSyncTimerRef.current = null
        const metric = getMostVisibleMetric(metrics.pageVisibilityMetrics)
        const viewState = buildViewStateSnapshot(metric)
        if (viewState && onViewStateChange) {
          onViewStateChange(viewState)
        }

        if (!onViewportSync) {
          return
        }

        const payload = buildViewportSyncPayload(metric)
        const fingerprint = buildViewportSyncFingerprint(metric)
        if (!payload || !fingerprint || viewportSyncFingerprintRef.current === fingerprint) {
          return
        }

        viewportSyncFingerprintRef.current = fingerprint
        onViewportSync(payload)
      }, VIEWPORT_SYNC_DEBOUNCE_MS)
    })
  }, [buildViewStateSnapshot, onViewStateChange, onViewportSync, scrollScope])

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearSelectionUi()
        setAnnotationDraft(null)
        setActiveInspector(null)
        annotationScope?.setActiveTool(null)
        annotationScope?.deselectAnnotation()
      }
    }

    window.addEventListener('keydown', handleEscape)
    return () => {
      window.removeEventListener('keydown', handleEscape)
    }
  }, [annotationScope, clearSelectionUi])

  useEffect(() => {
    if (!isStandaloneViewer) {
      return
    }

    setPageJumpValue(totalPages ? String(currentPage) : '')
  }, [currentPage, isStandaloneViewer, totalPages])

  useEffect(() => {
    if (!isLoaded || !scrollScope || !onViewStateChange) {
      return
    }

    const viewState = buildViewStateSnapshot(getMostVisibleMetric(scrollScope.getMetrics().pageVisibilityMetrics))
    if (viewState) {
      onViewStateChange(viewState)
    }
  }, [buildViewStateSnapshot, isLoaded, onViewStateChange, scrollScope])

  useEffect(() => {
    if (initialViewStateToken == null || !initialViewState || !isLoaded || !scrollScope || !zoomScope) {
      return
    }

    if (restoredViewTokenRef.current === initialViewStateToken) {
      return
    }

    restoredViewTokenRef.current = initialViewStateToken
    const targetZoomLevel = Math.min(Math.max(initialViewState.zoomLevel || 1, MIN_SCALE), MAX_SCALE)
    let frameId = window.requestAnimationFrame(() => {
      zoomScope.requestZoom(targetZoomLevel)
      frameId = window.requestAnimationFrame(() => {
        scrollScope.scrollToPage({
          pageNumber: initialViewState.pageNumber,
          pageCoordinates: { x: initialViewState.x, y: initialViewState.y },
          alignX: 50,
          alignY: 50,
          behavior: 'instant'
        })
      })
    })

    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [initialViewState, initialViewStateToken, isLoaded, scrollScope, zoomScope])

  useEffect(() => {
    if (targetViewLocationToken == null || !targetViewLocation || !isLoaded || !scrollScope || !pdfDocument) {
      return
    }

    if (navigationTokenRef.current === targetViewLocationToken) {
      return
    }

    const page = pdfDocument.pages[targetViewLocation.pageNumber - 1]
    if (!page) {
      return
    }

    navigationTokenRef.current = targetViewLocationToken
    const relativeX = Math.min(Math.max(targetViewLocation.relativeX ?? 0.5, 0), 1)
    const relativeY = Math.min(Math.max(targetViewLocation.relativeY ?? 0.2, 0), 1)
    const frameId = window.requestAnimationFrame(() => {
      scrollScope.scrollToPage({
        pageNumber: targetViewLocation.pageNumber,
        pageCoordinates: {
          x: page.size.width * relativeX,
          y: page.size.height * relativeY
        },
        alignX: targetViewLocation.alignX ?? 50,
        alignY: targetViewLocation.alignY ?? 28,
        behavior: targetViewLocation.behavior ?? 'smooth'
      })
    })

    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [isLoaded, pdfDocument, scrollScope, targetViewLocation, targetViewLocationToken])

  const handleZoomIn = useCallback(() => {
    zoomScope?.zoomIn()
  }, [zoomScope])

  const handleZoomOut = useCallback(() => {
    zoomScope?.zoomOut()
  }, [zoomScope])

  const handleReset = useCallback(() => {
    zoomScope?.requestZoom(1)
  }, [zoomScope])

  const handleFitWidth = useCallback(() => {
    zoomScope?.requestZoom(ZoomMode.FitWidth)
  }, [zoomScope])

  const handleFitPage = useCallback(() => {
    zoomScope?.requestZoom(ZoomMode.FitPage)
  }, [zoomScope])

  const handleToggleMarqueeZoom = useCallback(() => {
    zoomScope?.toggleMarqueeZoom()
  }, [zoomScope])

  const handleCommitPageJump = useCallback(() => {
    if (!scrollScope || !totalPages) {
      return
    }

    const parsedPageNumber = Number.parseInt(pageJumpValue, 10)
    const nextPageNumber = Number.isFinite(parsedPageNumber)
      ? Math.min(Math.max(parsedPageNumber, 1), totalPages)
      : currentPage

    setPageJumpValue(String(nextPageNumber))
    if (nextPageNumber !== currentPage) {
      scrollScope.scrollToPage({ pageNumber: nextPageNumber, behavior: 'smooth' })
    }
  }, [currentPage, pageJumpValue, scrollScope, totalPages])

  const handleViewerLoadCapture = useCallback((event: ReactSyntheticEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLImageElement) {
      setHasRenderedPage(true)
    }
  }, [])

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const isUndoRedoShortcut =
        (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z' && historyScope
      if (isUndoRedoShortcut && !isInteractiveOverlayTarget(event.target)) {
        event.preventDefault()
        event.stopPropagation()
        if (event.shiftKey) {
          historyScope.redo()
        } else {
          historyScope.undo()
        }
        return
      }

      if (!scrollScope || !totalPages) {
        return
      }

      const key = event.key
      if (key === 'PageDown' || key === 'ArrowDown' || key === 'ArrowRight') {
        event.preventDefault()
        scrollScope.scrollToNextPage('smooth')
      } else if (key === 'PageUp' || key === 'ArrowUp' || key === 'ArrowLeft') {
        event.preventDefault()
        scrollScope.scrollToPreviousPage('smooth')
      } else if (key === 'Home') {
        event.preventDefault()
        scrollScope.scrollToPage({ pageNumber: 1, behavior: 'smooth' })
      } else if (key === 'End') {
        event.preventDefault()
        scrollScope.scrollToPage({ pageNumber: totalPages, behavior: 'smooth' })
      }
    },
    [historyScope, scrollScope, totalPages]
  )

  useEffect(() => {
    if (!historyScope || !showAnnotationToolbar) {
      return
    }

    const handleWindowKeyDown = (event: KeyboardEvent) => {
      const viewerElement = viewerRef.current
      if (!viewerElement || !viewerElement.contains(document.activeElement)) {
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'z') {
        return
      }
      if (isInteractiveOverlayTarget(event.target)) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey) {
        historyScope.redo()
      } else {
        historyScope.undo()
      }
    }

    window.addEventListener('keydown', handleWindowKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown, true)
    }
  }, [historyScope, showAnnotationToolbar])

  const handlePointerDownCapture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (isMarkerDragging) {
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopImmediatePropagation()
        return
      }

      if (event.button === 2 && (selectionScope?.getState().selection || latestSelectionPayload)) {
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopImmediatePropagation()
        return
      }

      if (event.button === 0) {
        clearSelectionUi()
      }
    },
    [clearSelectionUi, isMarkerDragging, latestSelectionPayload, selectionScope]
  )

  const handleSelectionContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isInteractiveOverlayTarget(event.target)) {
        return
      }

      const hasSelection = Boolean(selectionScope?.getState().selection) || Boolean(latestSelectionPayload)
      if (!hasSelection) {
        setContextMenu(null)
        return
      }

      event.preventDefault()
      event.stopPropagation()
      void openSelectionMenu({
        anchor: buildSelectionMenuAnchorFromPoint(event.clientX, event.clientY, 'bottom'),
        emitSync: false
      })
    },
    [latestSelectionPayload, openSelectionMenu, selectionScope]
  )

  const handleRunSelectionAction = useCallback(async () => {
    if (!contextMenu || !onSelectionAction) {
      return
    }

    try {
      await onSelectionAction(contextMenu.payload)
    } finally {
      clearSelectionUi()
    }
  }, [clearSelectionUi, contextMenu, onSelectionAction])

  const handleSelectionMenuItemAction = useCallback(
    async (actionKey: string) => {
      if (!contextMenu || !onSelectionMenuAction) {
        return
      }

      try {
        await onSelectionMenuAction(actionKey, contextMenu.payload)
      } finally {
        clearSelectionUi()
      }
    },
    [clearSelectionUi, contextMenu, onSelectionMenuAction]
  )

  const handleCopySelection = useCallback(async () => {
    if (!contextMenu?.payload.text.trim()) {
      return
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(contextMenu.payload.text)
      } else {
        selectionScope?.copyToClipboard()
      }
      window.toast?.success?.(t('common.copied', '\u5df2\u590d\u5236'))
    } catch {
      window.toast?.error?.(t('common.copyFailed', '\u590d\u5236\u5931\u8d25'))
    } finally {
      clearSelectionUi()
    }
  }, [clearSelectionUi, contextMenu, selectionScope, t])

  const handleOpenAnnotationComposer = useCallback(() => {
    if (!contextMenu || !onAddAnnotation) {
      return
    }

    setAnnotationDraft(contextMenu.payload)
    setAnnotationInput('')
    clearSelectionUi()
  }, [clearSelectionUi, contextMenu, onAddAnnotation])

  const handleSubmitAnnotation = useCallback(async () => {
    if (!annotationDraft || !onAddAnnotation) {
      return
    }

    const comment = annotationInput.trim()
    if (!comment) {
      return
    }

    setAnnotationSaving(true)
    try {
      await onAddAnnotation(annotationDraft, comment)
      setAnnotationDraft(null)
      setAnnotationInput('')
      window.toast?.success?.('\u5df2\u6dfb\u52a0\u6279\u6ce8')
    } catch (error) {
      window.toast?.error?.(error instanceof Error ? error.message : '\u6dfb\u52a0\u6279\u6ce8\u5931\u8d25')
    } finally {
      setAnnotationSaving(false)
    }
  }, [annotationDraft, annotationInput, onAddAnnotation])

  const handleOpenAnnotationInspector = useCallback((annotationId: string) => {
    setContextMenu(null)
    setAnnotationDraft(null)
    setActiveInspector({ kind: 'annotation', id: annotationId })
  }, [])

  const handleOpenAiChangeInspector = useCallback((changeId: string) => {
    setContextMenu(null)
    setAnnotationDraft(null)
    setActiveInspector({ kind: 'aiChange', id: changeId })
  }, [])

  const handleOverlayMouseDown = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (isInteractiveOverlayTarget(event.target)) {
      event.stopPropagation()
      return
    }

    event.preventDefault()
    event.stopPropagation()
  }, [])

  const handleOverlayClick = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation()
  }, [])

  const handleDismissAnnotationDraft = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    event?.preventDefault()
    event?.stopPropagation()
    setAnnotationDraft(null)
  }, [])

  const handleDismissInspector = useCallback((event?: ReactMouseEvent<HTMLElement>) => {
    event?.preventDefault()
    event?.stopPropagation()
    setActiveInspector(null)
  }, [])

  const handleSaveAnnotationComment = useCallback(
    async (commentId: string) => {
      if (!activeAnnotation || !onUpdateAnnotationComment) {
        return
      }

      const nextContent = annotationCommentDrafts[commentId]?.trim()
      if (!nextContent) {
        return
      }

      setInspectorBusyKey(`save:${commentId}`)
      try {
        await onUpdateAnnotationComment(activeAnnotation.id, commentId, nextContent)
        window.toast?.success?.('\u5df2\u66f4\u65b0\u6279\u6ce8')
      } catch (error) {
        window.toast?.error?.(error instanceof Error ? error.message : '\u66f4\u65b0\u6279\u6ce8\u5931\u8d25')
      } finally {
        setInspectorBusyKey(null)
      }
    },
    [activeAnnotation, annotationCommentDrafts, onUpdateAnnotationComment]
  )

  const handleAddAnnotationCommentFromInspector = useCallback(async () => {
    if (!activeAnnotation || !onAddAnnotationComment) {
      return
    }

    const nextComment = newAnnotationComment.trim()
    if (!nextComment) {
      return
    }

    setInspectorBusyKey(`add:${activeAnnotation.id}`)
    try {
      await onAddAnnotationComment(activeAnnotation.id, nextComment)
      setNewAnnotationComment('')
      window.toast?.success?.('\u5df2\u6dfb\u52a0\u6279\u6ce8')
    } catch (error) {
      window.toast?.error?.(error instanceof Error ? error.message : '\u6dfb\u52a0\u6279\u6ce8\u5931\u8d25')
    } finally {
      setInspectorBusyKey(null)
    }
  }, [activeAnnotation, newAnnotationComment, onAddAnnotationComment])

  const handleDeleteAnnotationCommentFromInspector = useCallback(
    async (commentId: string) => {
      if (!activeAnnotation || !onDeleteAnnotationComment) {
        return
      }

      setInspectorBusyKey(`delete:${commentId}`)
      try {
        await onDeleteAnnotationComment(activeAnnotation.id, commentId)
        window.toast?.success?.('\u5df2\u5220\u9664\u6279\u6ce8')
      } catch (error) {
        window.toast?.error?.(error instanceof Error ? error.message : '\u5220\u9664\u6279\u6ce8\u5931\u8d25')
      } finally {
        setInspectorBusyKey(null)
      }
    },
    [activeAnnotation, onDeleteAnnotationComment]
  )

  const handleDeleteAiChangeFromInspector = useCallback(async () => {
    if (!activeAiChange || !onDeleteAiChange) {
      return
    }

    setInspectorBusyKey(`delete-ai:${activeAiChange.id}`)
    try {
      await onDeleteAiChange(activeAiChange.id)
      setActiveInspector(null)
      window.toast?.success?.('\u5df2\u5220\u9664 AI \u4fee\u6539\u6807\u8bb0')
    } catch (error) {
      window.toast?.error?.(
        error instanceof Error ? error.message : '\u5220\u9664 AI \u4fee\u6539\u6807\u8bb0\u5931\u8d25'
      )
    } finally {
      setInspectorBusyKey(null)
    }
  }, [activeAiChange, onDeleteAiChange])

  const renderAnnotationSelectionMenu = useCallback(
    (props: AnnotationSelectionMenuProps) => (
      <PdfAnnotationSelectionMenu {...props} documentId={documentId} container={viewerRef.current} />
    ),
    [documentId]
  )

  const renderAnnotationGroupSelectionMenu = useCallback(
    (props: GroupSelectionMenuProps) => (
      <PdfAnnotationGroupSelectionMenu {...props} documentId={documentId} container={viewerRef.current} />
    ),
    [documentId]
  )

  const toolbarNode =
    toolbarPlacement === 'hidden' ? null : (
      <Toolbar data-placement={toolbarPlacement}>
        <ToolbarLeft>
          <Space size={6}>
            {showZoomUsageHint ? (
              <Tooltip
                placement="bottom"
                title={
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div>
                      {t(
                        'writing.pdfZoomUsageHintLine1',
                        '1. \u6309\u4f4f Ctrl + \u6eda\u8f6e\u53ef\u4ee5\u653e\u7f29'
                      )}
                    </div>
                    <div>
                      {t(
                        'writing.pdfZoomUsageHintLine2',
                        '2. \u5212\u8bcd\u9009\u4e2d\u6587\u672c\u540e\u53ef\u4ee5\u4f7f\u7528 AI \u6279\u6ce8\u6216\u52a0\u5165Chat\u6765\u8fdb\u884c AI \u5904\u7406\u3002'
                      )}
                    </div>
                  </div>
                }>
                <Button
                  size="small"
                  aria-label={t('writing.pdfZoomUsageHint', '\u9884\u89c8\u63d0\u793a')}
                  style={{ fontWeight: 600 }}>
                  ?
                </Button>
              </Tooltip>
            ) : (
              <>
                <Tooltip title={t('writing.pdfZoomOut', '\u7f29\u5c0f')}>
                  <Button
                    size="small"
                    aria-label={t('writing.pdfZoomOut', '\u7f29\u5c0f')}
                    onClick={handleZoomOut}
                    disabled={currentScale <= MIN_SCALE || !isLoaded}
                    icon={<Minus size={14} />}
                  />
                </Tooltip>
                <Tooltip title={t('writing.pdfZoomIn', '\u653e\u5927')}>
                  <Button
                    size="small"
                    aria-label={t('writing.pdfZoomIn', '\u653e\u5927')}
                    onClick={handleZoomIn}
                    disabled={currentScale >= MAX_SCALE || !isLoaded}
                    icon={<Plus size={14} />}
                  />
                </Tooltip>
              </>
            )}
            <Tooltip title={t('writing.pdfResetView', '\u91cd\u7f6e\u89c6\u56fe')}>
              <Button
                size="small"
                aria-label={t('writing.pdfResetView', '\u91cd\u7f6e\u89c6\u56fe')}
                onClick={handleReset}
                disabled={!isLoaded}
                icon={<ArrowsClockwise size={14} />}
              />
            </Tooltip>
            <Button size="small" onClick={handleFitWidth} disabled={!isLoaded}>
              <ArrowsOut size={14} />
              <span style={{ marginLeft: 6 }}>{t('writing.pdfFitWidth', '\u9002\u914d\u5bbd\u5ea6')}</span>
            </Button>
            {isStandaloneViewer && (
              <>
                <Button size="small" onClick={handleFitPage} disabled={!isLoaded}>
                  {t('writing.pdfFitPage', '\u9002\u914d\u6574\u9875')}
                </Button>
                <Button
                  size="small"
                  type={zoomState.isMarqueeZoomActive ? 'primary' : 'default'}
                  onClick={handleToggleMarqueeZoom}
                  disabled={!isLoaded}>
                  {t('writing.pdfAreaZoom', '\u6846\u9009\u653e\u5927')}
                </Button>
              </>
            )}
            {onApplyAnnotations && (
              <Button size="small" onClick={() => void onApplyAnnotations()} disabled={disableApplyAnnotations}>
                {annotationCommentCount > 0
                  ? `${applyAnnotationsText} (${annotationCommentCount})`
                  : applyAnnotationsText}
              </Button>
            )}
          </Space>
          {showAnnotationToolbar && <PdfAnnotationToolbar documentId={documentId} disabled={!isLoaded} />}
        </ToolbarLeft>
        <ToolbarRight>
          {isStandaloneViewer && totalPages ? (
            <Input
              size="small"
              value={pageJumpValue}
              onChange={(event) => setPageJumpValue(event.target.value.replace(/[^\d]/g, ''))}
              onPressEnter={handleCommitPageJump}
              onBlur={handleCommitPageJump}
              style={{ width: 72, textAlign: 'center' }}
            />
          ) : null}
          {showStandaloneButton && onOpenStandalone && (
            <Tooltip title={standaloneOpenText}>
              <Button size="small" onClick={onOpenStandalone}>
                <ArrowSquareOut size={14} />
              </Button>
            </Tooltip>
          )}
          {onClose && (
            <Tooltip title={closeTooltip || t('common.close', '关闭')}>
              <Button size="small" type="text" icon={<X size={14} />} onClick={onClose} />
            </Tooltip>
          )}
        </ToolbarRight>
      </Toolbar>
    )
  const renderedToolbar =
    toolbarPlacement === 'external' && externalToolbarContainer && toolbarNode
      ? createPortal(toolbarNode, externalToolbarContainer)
      : toolbarPlacement === 'external'
        ? null
        : toolbarNode

  return (
    <Wrapper>
      {renderedToolbar}
      {repairedFromDamage && isLoaded ? <RepairedNotice>{t('writing.pdf.repaired')}</RepairedNotice> : null}
      <Viewer
        ref={viewerRef}
        tabIndex={0}
        data-pdf-viewer-root="true"
        data-marker-dragging={isMarkerDragging ? 'true' : undefined}
        onLoadCapture={handleViewerLoadCapture}
        onPointerDownCapture={handlePointerDownCapture}
        onContextMenuCapture={handleSelectionContextMenu}
        onScrollCapture={showPageIndicatorTemporarily}
        onWheelCapture={showPageIndicatorTemporarily}
        onKeyDown={handleKeyDown}
        onClick={() => viewerRef.current?.focus()}>
        {isLoaded && pdfDocument ? (
          <GlobalPointerProvider documentId={documentId}>
            <Viewport
              documentId={documentId}
              style={{ position: 'absolute', inset: 0, background: 'var(--color-background-soft)' }}>
              <ZoomGestureWrapper documentId={documentId} enableWheel={false}>
                <Scroller
                  documentId={documentId}
                  renderPage={({ pageIndex, pageNumber }) => (
                    <PdfPageSurface
                      documentId={documentId}
                      pageIndex={pageIndex}
                      pageNumber={pageNumber}
                      pageWidth={pdfDocument.pages[pageIndex]?.size.width || 1}
                      pageHeight={pdfDocument.pages[pageIndex]?.size.height || 1}
                      annotations={annotationsByPage[pageNumber] || []}
                      aiChanges={aiChangesByPage[pageNumber] || []}
                      readingNoteMarkers={readingNoteMarkersByPage[pageNumber] || []}
                      semanticBlocks={semanticBlocksByPage[pageNumber] || []}
                      sentenceHighlight={
                        floatingTranslationEnabled && sentenceHighlight?.pageNumber === pageNumber
                          ? sentenceHighlight
                          : null
                      }
                      selectedSemanticBlockId={suppressSemanticSelection ? null : selectedSemanticBlockId}
                      selectedSemanticBlockIds={suppressSemanticSelection ? [] : effectiveSelectedSemanticBlockIds}
                      navigatedSemanticBlockIds={suppressSemanticSelection ? [] : effectiveNavigatedSemanticBlockIds}
                      hoveredSemanticBlockId={suppressSemanticSelection ? null : hoveredSemanticBlockId}
                      semanticActionItems={semanticActionItems}
                      aiChangeBadgeNumbers={aiChangeBadgeNumbers}
                      hasSelection={hasTextSelection}
                      selectionGuardRef={textSelectionStateRef}
                      enableMarqueeZoom={isStandaloneViewer}
                      disableSemanticInteractions={!semanticInteractionsEnabled && !floatingTranslationEnabled}
                      renderAnnotationSelectionMenu={renderAnnotationSelectionMenu}
                      renderAnnotationGroupSelectionMenu={renderAnnotationGroupSelectionMenu}
                      annotationRenderers={showAnnotationToolbar ? getPdfTextMarkupRenderers() : undefined}
                      compactTextSelectionVisuals={isTextMarkupAnnotationToolActive}
                      wrapTextSelectionVisuals={showAnnotationToolbar && !isTextMarkupAnnotationToolActive}
                      onPageClick={onPageClick}
                      onSemanticBlockSelect={onSemanticBlockSelect}
                      onHoveredSemanticBlockChange={setHoveredSemanticBlockId}
                      onSemanticAction={onSemanticAction}
                      onOpenAnnotationInspector={handleOpenAnnotationInspector}
                      onOpenAiChangeInspector={handleOpenAiChangeInspector}
                      onReadingNoteMarkerOpen={onReadingNoteMarkerOpen}
                      onReadingNoteMarkerEdit={onReadingNoteMarkerEdit}
                      onReadingNoteMarkerDelete={onReadingNoteMarkerDelete}
                      onReadingNoteMarkerDragChange={setIsMarkerDragging}
                      onOverlayMouseDown={handleOverlayMouseDown}
                    />
                  )}
                />
              </ZoomGestureWrapper>
            </Viewport>
          </GlobalPointerProvider>
        ) : repairInProgress ? (
          <LoadingWrap>
            <Spin size="small" />
            <span>{t('writing.pdf.repairing')}</span>
          </LoadingWrap>
        ) : passwordRequired ? (
          <PasswordPrompt>
            <span>
              {documentState?.passwordProvided
                ? t('writing.pdf.password.incorrect')
                : t('writing.pdf.password.required')}
            </span>
            <Space.Compact>
              <Input.Password
                autoFocus
                size="small"
                value={passwordInput}
                placeholder={t('writing.pdf.password.placeholder')}
                onChange={(event) => setPasswordInput(event.target.value)}
                onPressEnter={handlePasswordSubmit}
              />
              <Button size="small" type="primary" disabled={!passwordInput} onClick={handlePasswordSubmit}>
                {t('writing.pdf.password.submit')}
              </Button>
            </Space.Compact>
          </PasswordPrompt>
        ) : renderError ? (
          <ErrorText title={renderError}>
            {readableRenderError || t('writing.pdfLoadFailed', PDF_LOAD_FAILED_TEXT)}
          </ErrorText>
        ) : (
          <LoadingWrap>
            <Spin size="small" />
            <span>{t('writing.pdfLoading', PDF_LOADING_TEXT)}</span>
          </LoadingWrap>
        )}
        {isLoaded && pdfDocument && !hasRenderedPage && (
          <RenderLoadingOverlay>
            <Spin size="small" />
            <span>{t('writing.pdfLoading', '正在渲染 PDF...')}</span>
          </RenderLoadingOverlay>
        )}
        {totalPages ? (
          <FloatingPageIndicator
            data-visible={pageIndicatorVisible ? 'true' : 'false'}
            onMouseEnter={() => {
              if (pageIndicatorTimerRef.current != null) {
                window.clearTimeout(pageIndicatorTimerRef.current)
                pageIndicatorTimerRef.current = null
              }
              setPageIndicatorVisible(true)
            }}
            onMouseLeave={showPageIndicatorTemporarily}>
            {t('writing.pdfPageIndicator', '{{page}} / {{count}}', {
              page: currentPage,
              count: totalPages
            })}
          </FloatingPageIndicator>
        ) : null}
      </Viewer>
      {contextMenu && (
        <SelectionMenu
          data-pdf-selection-menu="true"
          data-placement={contextMenu.placement}
          style={{ left: contextMenu.clientX, top: contextMenu.clientY }}>
          <SelectionMenuButton type="button" onClick={() => void handleCopySelection()}>
            {t('common.copy', '\u590d\u5236')}
          </SelectionMenuButton>
          {selectionMenuItems.map((item) => (
            <SelectionMenuButton
              key={`selection-menu-${item.key}`}
              type="button"
              onClick={() => void handleSelectionMenuItemAction(item.key)}>
              {item.label}
            </SelectionMenuButton>
          ))}
          {onSelectionAction && (
            <SelectionMenuButton type="button" onClick={() => void handleRunSelectionAction()}>
              {selectionActionText}
            </SelectionMenuButton>
          )}
          {onAddAnnotation && (
            <SelectionMenuButton type="button" onClick={handleOpenAnnotationComposer}>
              {addAnnotationText}
            </SelectionMenuButton>
          )}
        </SelectionMenu>
      )}
      {annotationDraft && (
        <DialogBackdrop onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
          <DialogCard onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
            <DialogHeader>
              <DialogTitle>{'\u52a0\u5165\u6279\u6ce8'}</DialogTitle>
              <DialogSubtitle>
                {'\u544a\u8bc9 AI \u8fd9\u6bb5\u5185\u5bb9\u5e94\u8be5\u5982\u4f55\u4fee\u6539\u3002'}
              </DialogSubtitle>
            </DialogHeader>
            <DialogSection>
              <SectionBadge $tone="text">{'\u5bf9\u5e94\u6587\u672c'}</SectionBadge>
              <ContentBlock $tone="text">{annotationDraft.text}</ContentBlock>
            </DialogSection>
            <DialogSection>
              <SectionBadge $tone="annotation">{'\u6279\u6ce8\u5185\u5bb9'}</SectionBadge>
              <Input.TextArea
                value={annotationInput}
                onChange={(event) => setAnnotationInput(event.target.value)}
                autoFocus
                autoSize={{ minRows: 3, maxRows: 8 }}
                placeholder={'\u8bf7\u8f93\u5165\u8fd9\u6bb5\u5185\u5bb9\u5e0c\u671b AI \u5982\u4f55\u4fee\u6539'}
              />
            </DialogSection>
            <ActionRow>
              <Button size="small" onMouseDown={handleOverlayMouseDown} onClick={handleDismissAnnotationDraft}>
                {'\u53d6\u6d88'}
              </Button>
              <Button
                type="primary"
                size="small"
                loading={annotationSaving}
                onMouseDown={handleOverlayMouseDown}
                onClick={() => void handleSubmitAnnotation()}>
                {'\u4fdd\u5b58\u6279\u6ce8'}
              </Button>
            </ActionRow>
          </DialogCard>
        </DialogBackdrop>
      )}
      {activeAnnotation && (
        <DialogBackdrop onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
          <DialogCard onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
            <DialogHeader>
              <DialogTitle>{'PDF\u6279\u6ce8'}</DialogTitle>
              <DialogSubtitle>{activeAnnotation.sourceLabel}</DialogSubtitle>
            </DialogHeader>
            <DialogSection>
              <SectionBadge $tone="text">{'\u9009\u4e2d\u6587\u672c'}</SectionBadge>
              <ContentBlock $tone="text">{activeAnnotation.text}</ContentBlock>
            </DialogSection>
            {activeAnnotation.comments.map((comment, index) => (
              <DialogSection key={comment.id}>
                <SectionHeader>
                  <SectionBadge $tone="annotation">{`\u6279\u6ce8 ${index + 1}`}</SectionBadge>
                </SectionHeader>
                <Input.TextArea
                  value={annotationCommentDrafts[comment.id] ?? comment.content}
                  onChange={(event) =>
                    setAnnotationCommentDrafts((drafts) => ({
                      ...drafts,
                      [comment.id]: event.target.value
                    }))
                  }
                  autoSize={{ minRows: 2, maxRows: 6 }}
                />
                <ActionRow>
                  <Button
                    size="small"
                    loading={inspectorBusyKey === `save:${comment.id}`}
                    onMouseDown={handleOverlayMouseDown}
                    onClick={() => void handleSaveAnnotationComment(comment.id)}>
                    {'\u4fdd\u5b58'}
                  </Button>
                  {onDeleteAnnotationComment && (
                    <Button
                      danger
                      size="small"
                      loading={inspectorBusyKey === `delete:${comment.id}`}
                      onMouseDown={handleOverlayMouseDown}
                      onClick={() => void handleDeleteAnnotationCommentFromInspector(comment.id)}>
                      {'\u5220\u9664'}
                    </Button>
                  )}
                </ActionRow>
              </DialogSection>
            ))}
            {onAddAnnotationComment && (
              <DialogSection>
                <SectionBadge $tone="annotation">{'\u6dfb\u52a0\u65b0\u6279\u6ce8'}</SectionBadge>
                <Input.TextArea
                  value={newAnnotationComment}
                  onChange={(event) => setNewAnnotationComment(event.target.value)}
                  autoSize={{ minRows: 2, maxRows: 6 }}
                  placeholder={'\u7ee7\u7eed\u8865\u5145\u6279\u6ce8\u610f\u89c1'}
                />
                <ActionRow>
                  <Button
                    size="small"
                    loading={inspectorBusyKey === `add:${activeAnnotation.id}`}
                    onMouseDown={handleOverlayMouseDown}
                    onClick={() => void handleAddAnnotationCommentFromInspector()}>
                    {'\u6dfb\u52a0'}
                  </Button>
                </ActionRow>
              </DialogSection>
            )}
            <ActionRow>
              <Button size="small" onMouseDown={handleOverlayMouseDown} onClick={handleDismissInspector}>
                {'\u5173\u95ed'}
              </Button>
            </ActionRow>
          </DialogCard>
        </DialogBackdrop>
      )}
      {activeAiChange && (
        <DialogBackdrop onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
          <DialogCard onMouseDown={handleOverlayMouseDown} onClick={handleOverlayClick}>
            <DialogHeader>
              <DialogTitle>{`AI\u4fee\u6539 ${aiChangeBadgeNumbers.get(activeAiChange.id) || ''}`.trim()}</DialogTitle>
              <DialogSubtitle>{activeAiChange.sourceLabel}</DialogSubtitle>
            </DialogHeader>
            <DialogSection>
              <SectionBadge $tone="text">{'\u5bf9\u5e94\u6587\u672c'}</SectionBadge>
              <ContentBlock $tone="text">{activeAiChange.text}</ContentBlock>
            </DialogSection>
            <DialogSection>
              <SectionBadge $tone="ai">{'\u4fee\u6539\u6458\u8981'}</SectionBadge>
              <ContentBlock $tone="ai">{activeAiChange.summary}</ContentBlock>
            </DialogSection>
            {activeAiChange.details && (
              <DialogSection>
                <SectionBadge $tone="detail">{'\u4fee\u6539\u8bf4\u660e'}</SectionBadge>
                <ContentBlock $tone="detail">{activeAiChange.details}</ContentBlock>
              </DialogSection>
            )}
            <ActionRow>
              <Button size="small" onMouseDown={handleOverlayMouseDown} onClick={handleDismissInspector}>
                {'\u5173\u95ed'}
              </Button>
              {onDeleteAiChange && (
                <Button
                  danger
                  size="small"
                  loading={inspectorBusyKey === `delete-ai:${activeAiChange.id}`}
                  onMouseDown={handleOverlayMouseDown}
                  onClick={() => void handleDeleteAiChangeFromInspector()}>
                  {'\u5220\u9664\u6807\u8bb0'}
                </Button>
              )}
            </ActionRow>
          </DialogCard>
        </DialogBackdrop>
      )}
    </Wrapper>
  )
}

function PdfAnnotationToolbar({ documentId, disabled }: { documentId: string; disabled?: boolean }) {
  const { t } = useTranslation()
  const { provides: annotationCapability } = useAnnotationCapability()
  const { provides: historyCapability } = useHistoryCapability()
  const annotationScope = useMemo(
    () => annotationCapability?.forDocument(documentId) ?? null,
    [annotationCapability, documentId]
  )
  const historyScope = useMemo(
    () => historyCapability?.forDocument(documentId) ?? null,
    [documentId, historyCapability]
  )
  const [activeTool, setActiveTool] = useState<AnnotationTool | null>(null)
  const [selectedColor, setSelectedColor] = useState(DEFAULT_ANNOTATION_COLORS[0])
  const [strokeWidth, setStrokeWidth] = useState(DEFAULT_ANNOTATION_STROKE_WIDTH)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  useEffect(() => {
    if (!annotationScope) {
      setActiveTool(null)
      return
    }

    setActiveTool(annotationScope.getActiveTool())
    return annotationScope.onActiveToolChange((tool) => {
      setActiveTool(tool)
      setSelectedColor(getAnnotationToolColor(tool, selectedColor))
    })
  }, [annotationScope, selectedColor])

  useEffect(() => {
    if (!historyScope) {
      setCanUndo(false)
      setCanRedo(false)
      return
    }

    const syncHistoryState = () => {
      const state = historyScope.getHistoryState()
      setCanUndo(state.global.canUndo)
      setCanRedo(state.global.canRedo)
    }

    syncHistoryState()
    return historyScope.onHistoryChange(syncHistoryState)
  }, [historyScope])

  const applyToolDefaults = useCallback(
    (toolId: string, color = selectedColor, nextStrokeWidth = strokeWidth) => {
      annotationCapability?.setToolDefaults(toolId, buildAnnotationToolDefaultsPatch(toolId, color, nextStrokeWidth))
    },
    [annotationCapability, selectedColor, strokeWidth]
  )

  const handleSelectTool = useCallback(
    (toolId: PdfAnnotationToolId | null) => {
      if (!annotationScope) {
        return
      }

      if (!toolId) {
        annotationScope.setActiveTool(null)
        return
      }

      const currentId = activeTool?.id ?? null
      applyToolDefaults(toolId)
      annotationScope.setActiveTool(currentId === toolId ? null : toolId)
    },
    [activeTool?.id, annotationScope, applyToolDefaults]
  )

  const handleColorChange = useCallback(
    (color: string) => {
      setSelectedColor(color)
      if (activeTool?.id) {
        applyToolDefaults(activeTool.id, color, strokeWidth)
      }
    },
    [activeTool?.id, applyToolDefaults, strokeWidth]
  )

  const handleStrokeWidthChange = useCallback(
    (value: number | null) => {
      const nextStrokeWidth = Math.max(1, Math.min(24, value || DEFAULT_ANNOTATION_STROKE_WIDTH))
      setStrokeWidth(nextStrokeWidth)
      if (activeTool?.id) {
        applyToolDefaults(activeTool.id, selectedColor, nextStrokeWidth)
      }
    },
    [activeTool?.id, applyToolDefaults, selectedColor]
  )

  const handleDeleteSelected = useCallback(() => {
    if (!annotationScope) {
      return
    }

    const selectedAnnotations = annotationScope.getSelectedAnnotations()
    if (selectedAnnotations.length === 0) {
      return
    }

    annotationScope.deleteAnnotations(
      selectedAnnotations.map((annotation) => ({
        pageIndex: annotation.object.pageIndex,
        id: annotation.object.id
      }))
    )
  }, [annotationScope])

  const annotationStylePanel = (
    <AnnotationStylePanel>
      <AnnotationStylePanelTitle>{t('preview.annotation.styleTitle')}</AnnotationStylePanelTitle>
      <ColorSwatchList aria-label={t('preview.annotation.colorListLabel')}>
        {DEFAULT_ANNOTATION_COLORS.map((color) => (
          <ColorSwatchButton
            key={color}
            type="button"
            aria-label={t('preview.annotation.colorLabel', { color })}
            title={color}
            data-active={selectedColor === color}
            style={{ background: color }}
            disabled={disabled || !annotationScope}
            onClick={() => handleColorChange(color)}
          />
        ))}
      </ColorSwatchList>
      <AnnotationStyleRow>
        <span>{t('preview.annotation.strokeWidth')}</span>
        <InputNumber
          size="small"
          min={1}
          max={24}
          value={strokeWidth}
          disabled={disabled || !annotationScope}
          aria-label={t('preview.annotation.strokeWidth')}
          onChange={handleStrokeWidthChange}
          style={{ width: 72 }}
        />
      </AnnotationStyleRow>
    </AnnotationStylePanel>
  )
  const activeAnnotationToolItem = ANNOTATION_TOOL_ITEMS.find((item) => item.id === activeTool?.id) || null
  const ActiveAnnotationIcon = activeAnnotationToolItem?.icon || HighlighterCircle
  const annotationToolsPanel = (
    <AnnotationToolPanel>
      <AnnotationToolPanelHeader>
        <strong>{t('preview.annotation.panelTitle')}</strong>
        <span>{t('preview.annotation.panelHint')}</span>
      </AnnotationToolPanelHeader>
      <AnnotationToolGrid>
        {ANNOTATION_TOOL_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <AnnotationToolButton
              key={item.id}
              type="button"
              data-active={activeTool?.id === item.id ? 'true' : undefined}
              disabled={disabled || !annotationScope}
              onClick={() => handleSelectTool(item.id)}>
              <Icon size={15} />
              <span>{t(item.label)}</span>
            </AnnotationToolButton>
          )
        })}
      </AnnotationToolGrid>
      {annotationStylePanel}
    </AnnotationToolPanel>
  )

  return (
    <AnnotationToolbarWrap>
      <AnnotationToolbarDivider />
      <Tooltip title={t('preview.annotation.select')}>
        <Button
          size="small"
          type={!activeTool ? 'primary' : 'default'}
          aria-label={t('preview.annotation.select')}
          disabled={disabled || !annotationScope}
          onClick={() => handleSelectTool(null)}
          icon={<Cursor size={14} />}
        />
      </Tooltip>
      <Popover content={annotationToolsPanel} trigger="click" placement="bottomLeft">
        <Button
          size="small"
          type={activeAnnotationToolItem ? 'primary' : 'default'}
          aria-label={
            activeAnnotationToolItem
              ? t('preview.annotation.currentTool', { name: t(activeAnnotationToolItem.label) })
              : t('preview.annotation.openToolPanel')
          }
          disabled={disabled || !annotationScope}
          icon={<ActiveAnnotationIcon size={14} />}>
          {activeAnnotationToolItem ? t(activeAnnotationToolItem.label) : t('preview.annotation.toolFallback')}
        </Button>
      </Popover>
      <AnnotationToolbarDivider />
      <Tooltip title={t('preview.annotation.undo')}>
        <Button
          size="small"
          aria-label={t('preview.annotation.undo')}
          disabled={disabled || !historyScope || !canUndo}
          onClick={() => historyScope?.undo()}
          icon={<ArrowCounterClockwise size={14} />}
        />
      </Tooltip>
      <Tooltip title={t('preview.annotation.redo')}>
        <Button
          size="small"
          aria-label={t('preview.annotation.redo')}
          disabled={disabled || !historyScope || !canRedo}
          onClick={() => historyScope?.redo()}
          icon={<ArrowClockwise size={14} />}
        />
      </Tooltip>
      <Tooltip title={t('preview.annotation.deleteSelected')}>
        <Button
          size="small"
          danger
          aria-label={t('preview.annotation.deleteSelected')}
          disabled={disabled || !annotationScope}
          onClick={handleDeleteSelected}
          icon={<Trash size={14} />}
        />
      </Tooltip>
    </AnnotationToolbarWrap>
  )
}

function PdfAnnotationSelectionMenu({
  context,
  documentId,
  selected,
  container,
  menuWrapperProps
}: AnnotationSelectionMenuProps & { documentId: string; container?: HTMLElement | null }) {
  const { t } = useTranslation()
  const { provides: annotationCapability } = useAnnotationCapability()
  const annotationScope = useMemo(
    () => annotationCapability?.forDocument(documentId) ?? null,
    [annotationCapability, documentId]
  )
  const [anchorElement, setAnchorElement] = useState<HTMLSpanElement | null>(null)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)

  useEffect(() => {
    if (!anchorElement || !selected) {
      setAnchorRect(null)
      return
    }

    const updateAnchorRect = () => setAnchorRect(anchorElement.getBoundingClientRect())
    updateAnchorRect()
    window.addEventListener('resize', updateAnchorRect)
    window.addEventListener('scroll', updateAnchorRect, true)
    return () => {
      window.removeEventListener('resize', updateAnchorRect)
      window.removeEventListener('scroll', updateAnchorRect, true)
    }
  }, [anchorElement, selected])

  const handleDelete = () => {
    if (!annotationScope) {
      return
    }

    const { pageIndex, id } = context.annotation.object
    annotationScope.deleteAnnotation(pageIndex, id)
  }

  return (
    <>
      <span {...menuWrapperProps} ref={setAnchorElement} />
      {selected && anchorRect
        ? createPortal(
            <PdfAnnotationFloatingMenu
              style={{
                left: anchorRect.left + anchorRect.width / 2,
                top: anchorRect.bottom + 8
              }}>
              <Tooltip title={t('preview.annotation.delete')}>
                <Button
                  size="small"
                  danger
                  aria-label={t('preview.annotation.delete')}
                  onClick={handleDelete}
                  icon={<Trash size={14} />}
                />
              </Tooltip>
            </PdfAnnotationFloatingMenu>,
            container ?? document.body
          )
        : null}
    </>
  )
}

function PdfAnnotationGroupSelectionMenu({
  context,
  documentId,
  selected,
  container,
  menuWrapperProps
}: GroupSelectionMenuProps & { documentId: string; container?: HTMLElement | null }) {
  const { t } = useTranslation()
  const { provides: annotationCapability } = useAnnotationCapability()
  const annotationScope = useMemo(
    () => annotationCapability?.forDocument(documentId) ?? null,
    [annotationCapability, documentId]
  )
  const [anchorElement, setAnchorElement] = useState<HTMLSpanElement | null>(null)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)

  useEffect(() => {
    if (!anchorElement || !selected) {
      setAnchorRect(null)
      return
    }

    const updateAnchorRect = () => setAnchorRect(anchorElement.getBoundingClientRect())
    updateAnchorRect()
    window.addEventListener('resize', updateAnchorRect)
    window.addEventListener('scroll', updateAnchorRect, true)
    return () => {
      window.removeEventListener('resize', updateAnchorRect)
      window.removeEventListener('scroll', updateAnchorRect, true)
    }
  }, [anchorElement, selected])

  const handleDelete = () => {
    annotationScope?.deleteAnnotations(
      context.annotations.map((annotation) => ({
        pageIndex: annotation.object.pageIndex,
        id: annotation.object.id
      }))
    )
  }

  return (
    <>
      <span {...menuWrapperProps} ref={setAnchorElement} />
      {selected && anchorRect
        ? createPortal(
            <PdfAnnotationFloatingMenu
              style={{
                left: anchorRect.left + anchorRect.width / 2,
                top: anchorRect.bottom + 8
              }}>
              <Tooltip title={t('preview.annotation.delete')}>
                <Button
                  size="small"
                  danger
                  aria-label={t('preview.annotation.delete')}
                  onClick={handleDelete}
                  icon={<Trash size={14} />}
                />
              </Tooltip>
            </PdfAnnotationFloatingMenu>,
            container ?? document.body
          )
        : null}
    </>
  )
}

function EasyIdeaSelectionLayer({
  documentId,
  pageIndex,
  compactVisuals = false,
  wrapVisuals = false
}: {
  documentId: string
  pageIndex: number
  compactVisuals?: boolean
  wrapVisuals?: boolean
}) {
  const { plugin: selectionPlugin } = useSelectionPlugin()
  const documentState = useDocumentState(documentId)
  const [rects, setRects] = useState<Rect[]>([])
  const actualScale = documentState?.scale ?? 1
  const visualOptions = compactVisuals
    ? LITERATURE_ANNOTATION_SELECTION_VISUAL_OPTIONS
    : wrapVisuals
      ? LITERATURE_MANUAL_SELECTION_VISUAL_OPTIONS
      : DEFAULT_SELECTION_VISUAL_OPTIONS
  const visualRects = useMemo(
    () =>
      rects
        .map((rect) => contractPdfSelectionVisualRect(rect, actualScale, visualOptions))
        .filter((rect) => rect.size.width > 0 && rect.size.height > 0),
    [actualScale, rects, visualOptions]
  )

  useEffect(() => {
    if (!selectionPlugin || !documentId) {
      setRects([])
      return
    }

    return selectionPlugin.registerSelectionOnPage({
      documentId,
      pageIndex,
      onRectsChange: ({ rects: nextRects }) => {
        setRects(nextRects)
      }
    })
  }, [documentId, pageIndex, selectionPlugin])

  return (
    <PdfTextSelectionLayer aria-hidden="true">
      {visualRects.map((rect, index) => (
        <PdfTextSelectionSegment
          key={`${pageIndex}-${index}-${rect.origin.x}-${rect.origin.y}`}
          style={{
            left: rect.origin.x * actualScale,
            top: rect.origin.y * actualScale,
            width: rect.size.width * actualScale,
            height: rect.size.height * actualScale
          }}
        />
      ))}
    </PdfTextSelectionLayer>
  )
}

function ReadingNoteMarkerBadge({
  marker,
  anchor,
  onOpen,
  onEdit,
  onDelete,
  onHoverStart,
  onDragChange
}: {
  marker: PdfReadingNoteMarker
  anchor: PdfReadingNoteMarker['rects'][number]
  onOpen?: (noteId: string) => void
  onEdit?: (noteId: string, patch: PdfReadingNoteBadgePatch) => void | Promise<void>
  onDelete?: (noteId: string) => void
  onHoverStart?: () => void
  onDragChange?: (dragging: boolean) => void
}) {
  const { t } = useTranslation()
  const [draftPosition, setDraftPosition] = useState<ReadingNoteBadgePosition | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [dragSide, setDragSide] = useState<'left' | 'right' | null>(null)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const badgeButtonRef = useRef<HTMLButtonElement | null>(null)
  const [edgeHint, setEdgeHint] = useState<{
    side: 'left' | 'right'
    top: number
    container: HTMLElement
  } | null>(null)
  const dragStateRef = useRef<{
    pointerId: number
    pageRect: DOMRect
    startClientX: number
    startClientY: number
    startPosition: ReadingNoteBadgePosition
    latestPosition: ReadingNoteBadgePosition
    moved: boolean
  } | null>(null)

  const defaultPosition = useMemo(() => resolveReadingNoteBadgeDefaultPosition(anchor), [anchor])
  const savedPosition = marker.badge.position ? clampReadingNoteBadgePosition(marker.badge.position) : null
  const effectivePosition = draftPosition || savedPosition || defaultPosition
  const badgeSide = resolveReadingNoteBadgeSide(effectivePosition)
  const displayBadgeSide = dragSide ?? badgeSide
  const previewMarkdown = String(marker.preview || '').trim()
  const isCompactPreview = !previewMarkdown || previewMarkdown.length < 160
  const previewHtml = useMemo(() => sanitizeReadingNoteMarkdownHtml(previewMarkdown), [previewMarkdown])
  const markerTitle = marker.badge.title || marker.title
  const connectorPoints = useMemo(
    () => buildReadingNoteMarkerConnectorPoints(effectivePosition, marker.rects),
    [effectivePosition, marker.rects]
  )

  const stopMarkerEvent = useCallback(
    (event: ReactMouseEvent<HTMLElement> | ReactPointerEvent<HTMLElement> | ReactWheelEvent<HTMLElement>) => {
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation?.()
    },
    []
  )

  const preventMarkerEvent = useCallback(
    (event: ReactMouseEvent<HTMLElement> | ReactPointerEvent<HTMLElement> | ReactWheelEvent<HTMLElement>) => {
      event.preventDefault()
      stopMarkerEvent(event)
    },
    [stopMarkerEvent]
  )

  const handleMarkerHoverStart = useCallback(
    (event: ReactMouseEvent<HTMLElement> | ReactPointerEvent<HTMLElement>) => {
      stopMarkerEvent(event)
      onHoverStart?.()
    },
    [onHoverStart, stopMarkerEvent]
  )

  const updateEdgeHint = useCallback(() => {
    if (dragStateRef.current) {
      setEdgeHint((current) => (current ? null : current))
      return
    }

    const button = badgeButtonRef.current
    const viewerElement = button?.closest('[data-pdf-viewer-root]')
    if (!(button instanceof HTMLElement) || !(viewerElement instanceof HTMLElement)) {
      setEdgeHint((current) => (current ? null : current))
      return
    }

    const buttonRect = button.getBoundingClientRect()
    const viewerRect = viewerElement.getBoundingClientRect()
    if (viewerRect.width <= 0 || viewerRect.height <= 0 || buttonRect.width <= 0 || buttonRect.height <= 0) {
      setEdgeHint((current) => (current ? null : current))
      return
    }

    const verticallyVisible = buttonRect.bottom >= viewerRect.top + 6 && buttonRect.top <= viewerRect.bottom - 6
    if (!verticallyVisible) {
      setEdgeHint((current) => (current ? null : current))
      return
    }

    const visibleWidth = Math.max(
      0,
      Math.min(buttonRect.right, viewerRect.right) - Math.max(buttonRect.left, viewerRect.left)
    )
    const edgeHintVisibleWidth = 36
    const side =
      visibleWidth <= edgeHintVisibleWidth && buttonRect.left < viewerRect.left
        ? 'left'
        : visibleWidth <= edgeHintVisibleWidth && buttonRect.right > viewerRect.right
          ? 'right'
          : null
    if (!side) {
      setEdgeHint((current) => (current ? null : current))
      return
    }

    const top = Math.round(
      clampNumber(buttonRect.top + buttonRect.height / 2 - viewerRect.top, 26, Math.max(26, viewerRect.height - 26))
    )
    setEdgeHint((current) => {
      if (current && current.side === side && current.top === top && current.container === viewerElement) {
        return current
      }
      return { side, top, container: viewerElement }
    })
  }, [])

  useEffect(() => {
    setDraftPosition(null)
  }, [marker.badge.position?.x, marker.badge.position?.y, marker.id])

  useEffect(() => {
    const button = badgeButtonRef.current
    if (!button) {
      return
    }

    let animationFrame = 0
    const scheduleUpdate = () => {
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame)
      }
      animationFrame = window.requestAnimationFrame(updateEdgeHint)
    }

    scheduleUpdate()
    window.addEventListener('resize', scheduleUpdate)
    window.addEventListener('scroll', scheduleUpdate, true)

    const viewerElement = button.closest('[data-pdf-viewer-root]')
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            scheduleUpdate()
          })
        : null
    resizeObserver?.observe(button)
    if (viewerElement instanceof HTMLElement) {
      resizeObserver?.observe(viewerElement)
    }

    return () => {
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame)
      }
      window.removeEventListener('resize', scheduleUpdate)
      window.removeEventListener('scroll', scheduleUpdate, true)
      resizeObserver?.disconnect()
    }
  }, [updateEdgeHint, marker.id])

  useEffect(() => {
    const animationFrame = window.requestAnimationFrame(updateEdgeHint)
    return () => window.cancelAnimationFrame(animationFrame)
  }, [
    updateEdgeHint,
    effectivePosition.x,
    effectivePosition.y,
    badgeSide,
    displayBadgeSide,
    isDragging,
    marker.badge.color,
    marker.badge.showTitle,
    marker.badge.size,
    markerTitle
  ])

  useEffect(() => {
    return () => {
      onDragChange?.(false)
    }
  }, [onDragChange])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) {
        return
      }

      onDragChange?.(true)
      window.getSelection()?.removeAllRanges()

      const pageElement = event.currentTarget.closest('[data-pdf-page-number]')
      if (!(pageElement instanceof HTMLElement)) {
        onDragChange?.(false)
        return
      }

      event.currentTarget.setPointerCapture(event.pointerId)

      const pageRect = pageElement.getBoundingClientRect()
      if (pageRect.width <= 0 || pageRect.height <= 0) {
        onDragChange?.(false)
        return
      }

      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation?.()
      const startPosition = clampReadingNoteBadgePosition(effectivePosition)
      setDragSide(badgeSide)
      dragStateRef.current = {
        pointerId: event.pointerId,
        pageRect,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPosition,
        latestPosition: startPosition,
        moved: false
      }
      setIsDragging(false)
    },
    [badgeSide, effectivePosition, onDragChange]
  )

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    event.nativeEvent.stopImmediatePropagation?.()
    const dragState = dragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    const deltaX = event.clientX - dragState.startClientX
    const deltaY = event.clientY - dragState.startClientY
    const nextPosition = clampReadingNoteBadgePosition({
      x: dragState.startPosition.x + deltaX / dragState.pageRect.width,
      y: dragState.startPosition.y + deltaY / dragState.pageRect.height
    })
    dragState.latestPosition = nextPosition
    if (!dragState.moved && Math.hypot(deltaX, deltaY) > 3) {
      dragState.moved = true
      setIsDragging(true)
      setPopoverOpen(false)
    }
    setDraftPosition(nextPosition)
    event.preventDefault()
    event.stopPropagation()
  }, [])

  const finishPointerDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const dragState = dragStateRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) {
        return
      }

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }

      dragStateRef.current = null
      setIsDragging(false)
      setDragSide(null)
      onDragChange?.(false)
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation?.()
      if (dragState.moved) {
        void onEdit?.(marker.noteId, { position: dragState.latestPosition })
        setPopoverOpen(false)
        return
      }
      onOpen?.(marker.noteId)
    },
    [marker.noteId, onDragChange, onEdit, onOpen]
  )

  const cancelPointerDrag = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const dragState = dragStateRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation?.()
      dragStateRef.current = null
      setDraftPosition(null)
      setIsDragging(false)
      setDragSide(null)
      onDragChange?.(false)
    },
    [onDragChange]
  )

  const handleEdgeHintClick = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement> | ReactPointerEvent<HTMLButtonElement>) => {
      preventMarkerEvent(event)
      setPopoverOpen(false)
      onOpen?.(marker.noteId)
    },
    [marker.noteId, onOpen, preventMarkerEvent]
  )

  const renderMarkerPreview = () => (
    <ReadingNoteMarkerPopover
      data-compact={isCompactPreview ? 'true' : undefined}
      data-no-interaction
      onClick={stopMarkerEvent}
      onMouseDown={stopMarkerEvent}
      onMouseMove={stopMarkerEvent}
      onPointerDown={stopMarkerEvent}
      onPointerMove={stopMarkerEvent}
      onWheel={stopMarkerEvent}>
      <ReadingNoteMarkerPreview>
        <ReadingNoteMarkerPreviewHeader>
          <ReadingNoteMarkerPreviewTitle>{markerTitle}</ReadingNoteMarkerPreviewTitle>
          <ReadingNoteMarkerPreviewActions>
            <ReadingNoteMarkerPreviewMeta>
              {marker.blockIds.length > 1
                ? t('preview.readingNote.sourceSegments', { num: marker.blockIds.length })
                : t('preview.readingNote.sourceSegment')}
            </ReadingNoteMarkerPreviewMeta>
            {onDelete ? (
              <Tooltip title={t('preview.readingNote.delete')}>
                <ReadingNoteMarkerPreviewDeleteButton
                  type="button"
                  aria-label={t('preview.readingNote.deleteAria')}
                  onClick={(event) => {
                    preventMarkerEvent(event)
                    setPopoverOpen(false)
                    onDelete(marker.noteId)
                  }}>
                  <Trash size={13} />
                </ReadingNoteMarkerPreviewDeleteButton>
              </Tooltip>
            ) : null}
          </ReadingNoteMarkerPreviewActions>
        </ReadingNoteMarkerPreviewHeader>
        {previewMarkdown ? (
          <ReadingNoteMarkerPreviewMarkdown dangerouslySetInnerHTML={{ __html: previewHtml }} />
        ) : (
          <ReadingNoteMarkerPreviewEmpty>{t('preview.readingNote.emptyHint')}</ReadingNoteMarkerPreviewEmpty>
        )}
      </ReadingNoteMarkerPreview>
    </ReadingNoteMarkerPopover>
  )

  return (
    <>
      {connectorPoints ? (
        <ReadingNoteMarkerConnector aria-hidden="true" style={{ '--badge-color': marker.badge.color } as CSSProperties}>
          <line
            x1={`${connectorPoints.start.x * 100}%`}
            y1={`${connectorPoints.start.y * 100}%`}
            x2={`${connectorPoints.end.x * 100}%`}
            y2={`${connectorPoints.end.y * 100}%`}
          />
          <circle cx={`${connectorPoints.end.x * 100}%`} cy={`${connectorPoints.end.y * 100}%`} r="3" />
        </ReadingNoteMarkerConnector>
      ) : null}
      <Popover
        trigger="hover"
        open={isDragging || edgeHint ? false : popoverOpen}
        onOpenChange={(open) => {
          if (!isDragging && !edgeHint) {
            setPopoverOpen(open)
          }
        }}
        placement={displayBadgeSide === 'left' ? 'leftTop' : 'rightTop'}
        mouseEnterDelay={0.12}
        zIndex={1400}
        content={renderMarkerPreview()}>
        <ReadingNoteBadgeButton
          ref={badgeButtonRef}
          type="button"
          aria-label={t('preview.readingNote.badgeAria', { name: markerTitle })}
          data-no-interaction
          data-size={marker.badge.size}
          data-side={displayBadgeSide}
          data-dragging={isDragging ? 'true' : undefined}
          data-edge-hidden={edgeHint ? 'true' : undefined}
          onMouseDown={preventMarkerEvent}
          onMouseEnter={handleMarkerHoverStart}
          onMouseMove={stopMarkerEvent}
          onMouseOver={stopMarkerEvent}
          onMouseLeave={stopMarkerEvent}
          onClick={preventMarkerEvent}
          onPointerEnter={handleMarkerHoverStart}
          onPointerOver={stopMarkerEvent}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointerDrag}
          onPointerCancel={cancelPointerDrag}
          style={
            {
              '--badge-color': marker.badge.color,
              left: `${effectivePosition.x * 100}%`,
              top: `calc(${effectivePosition.y * 100}% - 4px)`
            } as CSSProperties
          }>
          <ReadingNoteBadgeIcon>{resolveReadingNoteBadgeIcon(marker.badge.icon)}</ReadingNoteBadgeIcon>
          {marker.badge.showTitle ? <ReadingNoteBadgeTitle>{markerTitle}</ReadingNoteBadgeTitle> : null}
        </ReadingNoteBadgeButton>
      </Popover>
      {edgeHint
        ? createPortal(
            <Popover
              trigger="hover"
              placement={edgeHint.side === 'left' ? 'rightTop' : 'leftTop'}
              mouseEnterDelay={0.12}
              zIndex={1400}
              content={renderMarkerPreview()}>
              <ReadingNoteMarkerEdgeHintButton
                type="button"
                aria-label={t('preview.readingNote.locateAria', { name: markerTitle })}
                data-no-interaction
                data-side={edgeHint.side}
                onMouseDown={preventMarkerEvent}
                onMouseEnter={handleMarkerHoverStart}
                onMouseMove={stopMarkerEvent}
                onPointerEnter={handleMarkerHoverStart}
                onPointerDown={preventMarkerEvent}
                onPointerMove={stopMarkerEvent}
                onClick={handleEdgeHintClick}
                style={
                  {
                    '--badge-color': marker.badge.color,
                    top: `${edgeHint.top}px`
                  } as CSSProperties
                }>
                {edgeHint.side === 'left' ? (
                  <CaretRight size={16} weight="bold" />
                ) : (
                  <CaretLeft size={16} weight="bold" />
                )}
              </ReadingNoteMarkerEdgeHintButton>
            </Popover>,
            edgeHint.container
          )
        : null}
    </>
  )
}

function PdfPageSurface({
  documentId,
  pageIndex,
  pageNumber,
  pageWidth,
  pageHeight,
  annotations,
  aiChanges,
  readingNoteMarkers = [],
  semanticBlocks,
  sentenceHighlight,
  selectedSemanticBlockId,
  selectedSemanticBlockIds = [],
  navigatedSemanticBlockIds = [],
  hoveredSemanticBlockId,
  semanticActionItems,
  aiChangeBadgeNumbers,
  hasSelection,
  selectionGuardRef,
  enableMarqueeZoom,
  disableSemanticInteractions,
  renderAnnotationSelectionMenu,
  renderAnnotationGroupSelectionMenu,
  annotationRenderers,
  compactTextSelectionVisuals,
  wrapTextSelectionVisuals,
  onPageClick,
  onSemanticBlockSelect,
  onHoveredSemanticBlockChange,
  onSemanticAction,
  onOpenAnnotationInspector,
  onOpenAiChangeInspector,
  onReadingNoteMarkerOpen,
  onReadingNoteMarkerEdit,
  onReadingNoteMarkerDelete,
  onReadingNoteMarkerDragChange,
  onOverlayMouseDown
}: PdfPageSurfaceProps) {
  return (
    <Rotate documentId={documentId} pageIndex={pageIndex} style={{ backgroundColor: '#ffffff' }}>
      <PagePointerProvider
        data-pdf-page-number={pageNumber}
        documentId={documentId}
        pageIndex={pageIndex}
        style={{
          background: '#ffffff',
          borderRadius: 6,
          overflow: 'visible',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
          lineHeight: 0,
          isolation: 'isolate'
        }}>
        <PdfPageClickBridge
          documentId={documentId}
          pageIndex={pageIndex}
          pageWidth={pageWidth}
          pageHeight={pageHeight}
          hasSelection={hasSelection}
          selectionGuardRef={selectionGuardRef}
          disabled={disableSemanticInteractions}
          semanticBlocks={semanticBlocks}
          onPageClick={onPageClick}
          onSemanticBlockSelect={onSemanticBlockSelect}
          onHoveredSemanticBlockChange={onHoveredSemanticBlockChange}
        />
        <RenderLayer
          documentId={documentId}
          pageIndex={pageIndex}
          scale={1}
          style={{ width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
        />
        <TilingLayer documentId={documentId} pageIndex={pageIndex} style={{ pointerEvents: 'none' }} />
        <SearchLayer documentId={documentId} pageIndex={pageIndex} />
        {enableMarqueeZoom && <MarqueeZoom documentId={documentId} pageIndex={pageIndex} />}
        {enableMarqueeZoom && <MarqueeCapture documentId={documentId} pageIndex={pageIndex} />}
        <EasyIdeaSelectionLayer
          documentId={documentId}
          pageIndex={pageIndex}
          compactVisuals={compactTextSelectionVisuals}
          wrapVisuals={wrapTextSelectionVisuals}
        />
        <EmbedPdfAnnotationLayer
          documentId={documentId}
          pageIndex={pageIndex}
          selectionMenu={renderAnnotationSelectionMenu}
          groupSelectionMenu={renderAnnotationGroupSelectionMenu}
          annotationRenderers={annotationRenderers}
          style={{ position: 'absolute', inset: 0, zIndex: 4, pointerEvents: 'none' }}
        />
        {(sentenceHighlight ||
          semanticBlocks.length > 0 ||
          annotations.length > 0 ||
          aiChanges.length > 0 ||
          readingNoteMarkers.length > 0) && (
          <PdfOverlayLayer data-disabled={disableSemanticInteractions ? 'true' : undefined}>
            {readingNoteMarkers.map((marker) => {
              const badgeAnchor = marker.rects[0]
              if (!badgeAnchor) {
                return null
              }

              return (
                <AnnotationGroup key={marker.id}>
                  <ReadingNoteMarkerBadge
                    marker={marker}
                    anchor={badgeAnchor}
                    onOpen={onReadingNoteMarkerOpen}
                    onEdit={onReadingNoteMarkerEdit}
                    onDelete={onReadingNoteMarkerDelete}
                    onHoverStart={() => onHoveredSemanticBlockChange?.(null)}
                    onDragChange={onReadingNoteMarkerDragChange}
                  />
                  {marker.rects.map((rect, rectIndex) => (
                    <ReadingNoteMarkerGlow
                      key={`${marker.id}-${rectIndex}`}
                      style={{
                        left: `${rect.left * 100}%`,
                        top: `${rect.top * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`,
                        borderColor: marker.badge.color,
                        background: `color-mix(in srgb, ${marker.badge.color} 18%, transparent)`
                      }}
                    />
                  ))}
                </AnnotationGroup>
              )
            })}
            {semanticBlocks.map((block) => {
              const badgeAnchor = block.rects[0]
              const isSelected = selectedSemanticBlockIds.includes(block.id)
              const isFocused = selectedSemanticBlockId === block.id
              const isNavigated = navigatedSemanticBlockIds.includes(block.id)
              const isHovered = hoveredSemanticBlockId === block.id
              if (!isSelected && !isHovered && !isNavigated) {
                return null
              }

              const highlightMode: SemanticHighlightMode = isSelected
                ? 'selected'
                : isNavigated
                  ? 'navigation'
                  : 'hovered'
              const colors = resolveSemanticBlockColors(block.label, highlightMode)
              const blockTitle = [block.labelDisplayName, block.text].filter(Boolean).join('\n')
              const showActionMenuBelow = Boolean(badgeAnchor && badgeAnchor.top < 0.12)

              return (
                <AnnotationGroup key={block.id} data-semantic-overlay="true">
                  {block.rects.map((rect, rectIndex) => (
                    <SemanticBlockHighlight
                      key={`${block.id}-${rectIndex}`}
                      role="button"
                      tabIndex={0}
                      title={blockTitle}
                      data-selected={isSelected}
                      data-navigation={isNavigated && !isSelected ? 'true' : undefined}
                      style={{
                        left: `${rect.left * 100}%`,
                        top: `${rect.top * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`,
                        borderColor: colors.border,
                        background: colors.background,
                        boxShadow: colors.shadow
                      }}
                    />
                  ))}
                  {isFocused && isSelected && badgeAnchor && semanticActionItems.length > 0 && (
                    <SemanticActionRail
                      onMouseDown={onOverlayMouseDown}
                      onClick={(event) => event.stopPropagation()}
                      style={{
                        left: `${Math.min((badgeAnchor.left + badgeAnchor.width / 2) * 100, 92)}%`,
                        top: showActionMenuBelow
                          ? `${(badgeAnchor.top + badgeAnchor.height) * 100 + 1.2}%`
                          : `${badgeAnchor.top * 100}%`,
                        transform: showActionMenuBelow ? 'translate(-50%, 0)' : 'translate(-50%, calc(-100% - 10px))'
                      }}>
                      {semanticActionItems.map((item) => (
                        <SemanticActionButton
                          key={`${block.id}-${item.key}`}
                          type="button"
                          onMouseDown={onOverlayMouseDown}
                          onClick={(event) => {
                            event.stopPropagation()
                            void onSemanticAction?.(item.key, block)
                          }}>
                          {item.label}
                        </SemanticActionButton>
                      ))}
                    </SemanticActionRail>
                  )}
                </AnnotationGroup>
              )
            })}
            {sentenceHighlight && (
              <AnnotationGroup
                key={`sentence-highlight-${sentenceHighlight.blockId}-${sentenceHighlight.sentenceIndex}`}>
                {sentenceHighlight.rects.map((rect, rectIndex) => (
                  <SentenceHighlight
                    key={`${sentenceHighlight.blockId}-${sentenceHighlight.sentenceIndex}-${rectIndex}`}
                    title={sentenceHighlight.text}
                    style={{
                      left: `${rect.left * 100}%`,
                      top: `${rect.top * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`
                    }}
                  />
                ))}
              </AnnotationGroup>
            )}
            {annotations.map((annotation) => {
              const badgeAnchor = annotation.rects[0]
              const annotationTitle = [
                annotation.sourceLabel,
                ...annotation.comments.map((comment, commentIndex) => `${commentIndex + 1}. ${comment.content}`)
              ]
                .filter(Boolean)
                .join('\n')
              return (
                <AnnotationGroup key={annotation.id}>
                  {annotation.rects.map((rect, rectIndex) => (
                    <AnnotationHighlight
                      key={`${annotation.id}-${rectIndex}`}
                      role="button"
                      tabIndex={0}
                      title={annotationTitle}
                      onMouseDown={onOverlayMouseDown}
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenAnnotationInspector(annotation.id)
                      }}
                      style={{
                        left: `${rect.left * 100}%`,
                        top: `${rect.top * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`
                      }}
                    />
                  ))}
                  {badgeAnchor && (
                    <AnnotationBadge
                      data-testid={`pdf-annotation-badge-${annotation.id}`}
                      role="button"
                      tabIndex={0}
                      title={annotationTitle}
                      onMouseDown={onOverlayMouseDown}
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenAnnotationInspector(annotation.id)
                      }}
                      style={{
                        left: `calc(${(badgeAnchor.left + badgeAnchor.width) * 100}% - 10px)`,
                        top: `calc(${badgeAnchor.top * 100}% - 8px)`
                      }}>
                      {annotation.comments.length}
                    </AnnotationBadge>
                  )}
                </AnnotationGroup>
              )
            })}
            {aiChanges.map((change) => {
              const badgeAnchor = change.rects[0]
              const badgeNumber = aiChangeBadgeNumbers.get(change.id) || 0
              const changeTitle = [`AI\u4fee\u6539 ${badgeNumber}`, change.summary, change.details]
                .filter(Boolean)
                .join('\n')
              return (
                <AnnotationGroup key={change.id}>
                  {change.rects.map((rect, rectIndex) => (
                    <AiChangeHighlight
                      key={`${change.id}-${rectIndex}`}
                      data-testid={`pdf-ai-change-highlight-${change.id}-${rectIndex}`}
                      role="button"
                      tabIndex={0}
                      title={changeTitle}
                      onMouseDown={onOverlayMouseDown}
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenAiChangeInspector(change.id)
                      }}
                      style={{
                        left: `${rect.left * 100}%`,
                        top: `${rect.top * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`
                      }}
                    />
                  ))}
                  {badgeAnchor && (
                    <AiChangeBadge
                      data-testid={`pdf-ai-change-badge-${change.id}`}
                      role="button"
                      tabIndex={0}
                      title={changeTitle}
                      onMouseDown={onOverlayMouseDown}
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenAiChangeInspector(change.id)
                      }}
                      style={{
                        left: `calc(${(badgeAnchor.left + badgeAnchor.width) * 100}% - 10px)`,
                        top: `calc(${badgeAnchor.top * 100}% + 14px)`
                      }}>
                      {badgeNumber}
                    </AiChangeBadge>
                  )}
                </AnnotationGroup>
              )
            })}
          </PdfOverlayLayer>
        )}
      </PagePointerProvider>
    </Rotate>
  )
}

function PdfPageClickBridge({
  documentId,
  pageIndex,
  pageWidth,
  pageHeight,
  hasSelection,
  selectionGuardRef,
  disabled,
  semanticBlocks,
  onPageClick,
  onSemanticBlockSelect,
  onHoveredSemanticBlockChange
}: {
  documentId: string
  pageIndex: number
  pageWidth: number
  pageHeight: number
  hasSelection: boolean
  selectionGuardRef: RefObject<{ hasSelection: boolean; isSelecting: boolean }>
  disabled?: boolean
  semanticBlocks: PdfSemanticBlockRecord[]
  onPageClick?: (payload: PdfPreviewClickPayload) => void
  onSemanticBlockSelect?: (block: PdfSemanticBlockRecord, options?: { append?: boolean }) => void
  onHoveredSemanticBlockChange?: (blockId: string | null) => void
}) {
  const { register } = usePointerHandlers({ documentId, pageIndex })
  const pointerDownRef = useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  const pendingClickFrameRef = useRef<number | null>(null)
  const latestHasSelectionRef = useRef(hasSelection)

  useEffect(() => {
    latestHasSelectionRef.current = hasSelection
  }, [hasSelection])

  useEffect(() => {
    if (disabled || (!onPageClick && !onSemanticBlockSelect && !onHoveredSemanticBlockChange)) {
      onHoveredSemanticBlockChange?.(null)
      return
    }

    return register({
      onPointerDown: (position: Position, event) => {
        const button =
          typeof (event as { button?: number }).button === 'number' ? (event as { button?: number }).button : 0
        if (button !== 0 || isInteractiveOverlayTarget(event.target as EventTarget | null)) {
          return
        }

        if (pendingClickFrameRef.current != null) {
          window.cancelAnimationFrame(pendingClickFrameRef.current)
          pendingClickFrameRef.current = null
        }

        pointerDownRef.current = {
          x: position.x,
          y: position.y,
          dragging: false
        }
      },
      onPointerMove: (position: Position, event) => {
        if (isInteractiveOverlayTarget(event.target as EventTarget | null)) {
          return
        }

        const pointerDown = pointerDownRef.current
        if (pointerDown) {
          if (
            Math.hypot(position.x - pointerDown.x, position.y - pointerDown.y) > SEMANTIC_BLOCK_CLICK_DISTANCE_THRESHOLD
          ) {
            pointerDown.dragging = true
          }

          onHoveredSemanticBlockChange?.(null)
          return
        }

        if (hasSelection || hasNativeTextSelection()) {
          onHoveredSemanticBlockChange?.(null)
          return
        }

        const hoveredBlock = findSemanticBlockAtPosition({
          blocks: semanticBlocks,
          x: position.x,
          y: position.y,
          pageWidth,
          pageHeight
        })
        onHoveredSemanticBlockChange?.(hoveredBlock?.id ?? null)
      },
      onPointerLeave: () => {
        pointerDownRef.current = null
        onHoveredSemanticBlockChange?.(null)
      },
      onPointerCancel: () => {
        if (pendingClickFrameRef.current != null) {
          window.cancelAnimationFrame(pendingClickFrameRef.current)
          pendingClickFrameRef.current = null
        }

        pointerDownRef.current = null
        onHoveredSemanticBlockChange?.(null)
      },
      onPointerUp: (position: Position, event) => {
        const button =
          typeof (event as { button?: number }).button === 'number' ? (event as { button?: number }).button : 0
        const pointerDown = pointerDownRef.current
        pointerDownRef.current = null
        const movedDistance = pointerDown ? Math.hypot(position.x - pointerDown.x, position.y - pointerDown.y) : 0
        const didDrag = Boolean(
          pointerDown?.dragging || movedDistance > Math.max(SEMANTIC_BLOCK_CLICK_DISTANCE_THRESHOLD / 2, 4)
        )

        if (button !== 0 || isInteractiveOverlayTarget(event.target as EventTarget | null)) {
          return
        }

        const matchedBlock = findSemanticBlockAtPosition({
          blocks: semanticBlocks,
          x: position.x,
          y: position.y,
          pageWidth,
          pageHeight
        })

        onHoveredSemanticBlockChange?.(matchedBlock?.id ?? null)

        if (didDrag || hasSelection || hasNativeTextSelection()) {
          return
        }

        pendingClickFrameRef.current = window.requestAnimationFrame(() => {
          pendingClickFrameRef.current = null
          const selectionGuard = selectionGuardRef.current

          if (
            latestHasSelectionRef.current ||
            selectionGuard?.hasSelection ||
            selectionGuard?.isSelecting ||
            hasNativeTextSelection()
          ) {
            return
          }

          if (matchedBlock) {
            const pointerEvent = event as { ctrlKey?: boolean; metaKey?: boolean }
            onSemanticBlockSelect?.(matchedBlock, {
              append: Boolean(pointerEvent.ctrlKey || pointerEvent.metaKey)
            })
            return
          }

          onPageClick?.(buildPdfPreviewClickPayload(pageIndex + 1, position))
        })
      }
    })
  }, [
    hasSelection,
    disabled,
    onHoveredSemanticBlockChange,
    onPageClick,
    onSemanticBlockSelect,
    pageHeight,
    pageIndex,
    pageWidth,
    register,
    selectionGuardRef,
    semanticBlocks
  ])

  useEffect(() => {
    if (pendingClickFrameRef.current != null) {
      window.cancelAnimationFrame(pendingClickFrameRef.current)
      pendingClickFrameRef.current = null
    }
  }, [hasSelection])

  useEffect(() => {
    return () => {
      if (pendingClickFrameRef.current != null) {
        window.cancelAnimationFrame(pendingClickFrameRef.current)
        pendingClickFrameRef.current = null
      }
    }
  }, [])

  return null
}

const Wrapper = styled.div`
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);
`

const Toolbar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px;
  border-bottom: 0.5px solid var(--color-border);
  background: var(--color-background-soft);

  &[data-placement='external'] {
    width: 100%;
    height: 100%;
    padding: 0;
    border-bottom: 0;
    background: transparent;
  }
`

const ToolbarLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;

  > .ant-space {
    flex-wrap: nowrap;
  }
`

const ToolbarRight = styled.div`
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
  min-width: fit-content;
  margin-left: auto;
`

const Viewer = styled.div`
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--color-background-soft);

  &[data-marker-dragging='true'] {
    cursor: grabbing;
    user-select: none;
  }

  &[data-marker-dragging='true'] * {
    user-select: none !important;
  }
`

const FloatingPageIndicator = styled.div`
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 8;
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-border) 72%, transparent);
  background: color-mix(in srgb, var(--color-background) 88%, transparent);
  color: var(--color-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.14);
  opacity: 0.14;
  transform: translateY(4px);
  pointer-events: none;
  transition:
    opacity 160ms ease,
    transform 160ms ease;

  &[data-visible='true'] {
    opacity: 1;
    transform: translateY(0);
    pointer-events: auto;
  }
`

const RenderLoadingOverlay = styled.div`
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--color-text-3);
  background: color-mix(in srgb, var(--color-background) 78%, transparent 22%);
  pointer-events: none;
`

const AnnotationToolbarWrap = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: max-content;
`

const AnnotationToolbarDivider = styled.span`
  width: 1px;
  height: 22px;
  margin: 0 2px;
  background: var(--color-border);
`

const ColorSwatchList = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;
`

const ColorSwatchButton = styled.button`
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.22);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.42);
  cursor: pointer;

  &[data-active='true'] {
    outline: 2px solid var(--color-primary, #1677ff);
    outline-offset: 2px;
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
`

const AnnotationToolPanel = styled.div`
  display: flex;
  width: 276px;
  flex-direction: column;
  gap: 12px;
`

const AnnotationToolPanelHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 3px;

  strong {
    color: var(--color-text);
    font-size: 13px;
  }

  span {
    color: var(--color-text-3);
    font-size: 11px;
  }
`

const AnnotationToolGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
`

const AnnotationToolButton = styled.button`
  display: inline-flex;
  min-width: 0;
  min-height: 34px;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  border-radius: 8px;
  background: var(--color-background);
  color: var(--color-text-2);
  font-size: 12px;
  cursor: pointer;

  span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &[data-active='true'],
  &:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--color-primary) 58%, var(--color-border) 42%);
    background: color-mix(in srgb, var(--color-primary) 12%, var(--color-background) 88%);
    color: var(--color-primary);
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }
`

const AnnotationStylePanel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 168px;
`

const AnnotationStylePanelTitle = styled.div`
  font-size: 12px;
  font-weight: 700;
  color: var(--color-text);
`

const AnnotationStyleRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: var(--color-text-2);
`

const PdfAnnotationFloatingMenu = styled.div`
  position: fixed;
  z-index: 1010;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  background: color-mix(in srgb, var(--color-background) 88%, var(--color-background-soft) 12%);
  box-shadow:
    0 12px 28px rgba(15, 23, 42, 0.2),
    0 0 0 1px color-mix(in srgb, var(--color-background) 72%, transparent);
  transform: translateX(-50%);
  pointer-events: auto;
`

const PdfTextSelectionLayer = styled.div`
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  isolation: isolate;
`

const PdfTextSelectionSegment = styled.div`
  position: absolute;
  border-radius: 2px;
  background: ${TEXT_SELECTION_HIGHLIGHT_BACKGROUND};
  box-shadow: inset 0 0 0 1px ${TEXT_SELECTION_HIGHLIGHT_RING};
  mix-blend-mode: multiply;
  pointer-events: none;
`

const PdfOverlayLayer = styled.div`
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;

  &[data-disabled='true'] [data-semantic-overlay='true'] * {
    pointer-events: none !important;
  }
`

const AnnotationGroup = styled.div`
  position: absolute;
  inset: 0;
  pointer-events: none;
`

const SemanticBlockHighlight = styled.div`
  position: absolute;
  border-radius: 8px;
  border: 1px solid rgba(59, 130, 246, 0.42);
  background: rgba(59, 130, 246, 0.08);
  box-sizing: border-box;
  pointer-events: none;
  transition:
    background 120ms ease,
    border-color 120ms ease,
    box-shadow 120ms ease;

  &[data-selected='true'] {
    border-width: 2px;
  }

  &[data-navigation='true'] {
    border-width: 2px;
    border-style: solid;
  }
`

const SentenceHighlight = styled.div`
  position: absolute;
  border-radius: 4px;
  border: 1px solid rgba(34, 197, 94, 0.72);
  background: rgba(34, 197, 94, 0.24);
  box-sizing: border-box;
  pointer-events: none;
  box-shadow: 0 0 0 1px rgba(34, 197, 94, 0.12);
`

const ReadingNoteMarkerConnector = styled.svg`
  --badge-color: #2f8f46;
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  z-index: 1;
  overflow: visible;
  pointer-events: none;

  line {
    stroke: color-mix(in srgb, var(--badge-color) 72%, transparent);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-dasharray: 5 4;
    filter: drop-shadow(0 1px 2px color-mix(in srgb, var(--badge-color) 26%, transparent));
  }

  circle {
    fill: color-mix(in srgb, var(--badge-color) 88%, white 12%);
    stroke: #fff;
    stroke-width: 1.5;
    filter: drop-shadow(0 1px 2px color-mix(in srgb, var(--badge-color) 26%, transparent));
  }
`

const ReadingNoteMarkerGlow = styled.div`
  position: absolute;
  border-radius: 8px;
  border: 1px solid var(--badge-color, rgba(47, 143, 70, 0.45));
  box-sizing: border-box;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
`

const ReadingNoteMarkerPopover = styled.div`
  display: flex;
  width: fit-content;
  min-width: min(300px, calc(100vw - 48px));
  max-width: min(560px, 42vw, calc(100vw - 48px));
  max-height: min(70vh, 680px);
  flex-direction: column;
  overflow: hidden;

  &[data-compact='true'] {
    min-width: min(260px, calc(100vw - 48px));
    max-width: min(420px, calc(100vw - 48px));
  }
`

const ReadingNoteMarkerPreview = styled.div`
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
`

const ReadingNoteMarkerPreviewHeader = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 2px 2px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
`

const ReadingNoteMarkerPreviewTitle = styled.div`
  overflow: hidden;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const ReadingNoteMarkerPreviewMeta = styled.div`
  flex: 0 0 auto;
  color: var(--color-primary);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
`

const ReadingNoteMarkerPreviewActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
`

const ReadingNoteMarkerPreviewDeleteButton = styled.button`
  display: inline-flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, #fff1f0 88%, var(--color-background) 12%);
    color: #cf1322;
  }
`

const ReadingNoteMarkerPreviewMarkdown = styled.div`
  min-height: 0;
  max-width: min(520px, 42vw);
  max-height: min(58vh, 560px);
  overflow: auto;
  padding: 12px 2px 2px;
  color: var(--color-text-2);
  font-size: 13px;
  line-height: 1.74;
  overflow-wrap: anywhere;
  user-select: text;

  h1,
  h2,
  h3,
  h4 {
    margin: 0.8em 0 0.4em;
    color: var(--color-text);
    line-height: 1.35;
  }

  h1:first-child,
  h2:first-child,
  h3:first-child,
  p:first-child {
    margin-top: 0;
  }

  p,
  ul,
  ol,
  blockquote {
    margin: 0.45em 0;
  }

  table {
    width: 100%;
    margin: 10px 0;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 5px 7px;
    border: 1px solid var(--color-border);
  }

  code {
    border-radius: 4px;
    padding: 1px 4px;
    background: var(--color-background-soft);
  }

  .katex-display {
    max-width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
  }

  .katex {
    color: var(--color-text);
  }
`

const ReadingNoteMarkerPreviewEmpty = styled.div`
  max-width: 320px;
  padding: 16px 2px 4px;
  color: var(--color-text-3);
  font-size: 13px;
  line-height: 1.65;
`

const ReadingNoteMarkerEdgeHintButton = styled.button`
  --badge-color: #2f8f46;
  position: absolute;
  z-index: 12;
  left: 8px;
  display: inline-flex;
  width: 30px;
  height: 36px;
  align-items: center;
  justify-content: center;
  border: 1px solid color-mix(in srgb, var(--badge-color) 76%, white 24%);
  border-radius: 999px;
  background: color-mix(in srgb, var(--badge-color) 88%, white 12%);
  color: #fff;
  box-shadow:
    0 12px 26px color-mix(in srgb, var(--badge-color) 28%, transparent),
    0 0 0 3px color-mix(in srgb, var(--badge-color) 13%, transparent);
  cursor: pointer;
  line-height: 1;
  pointer-events: auto;
  transform: translateY(-50%);
  transition:
    transform 120ms ease,
    box-shadow 120ms ease;

  &[data-side='right'] {
    right: 8px;
    left: auto;
  }

  &:hover {
    transform: translateY(-50%) scale(1.06);
    box-shadow:
      0 16px 32px color-mix(in srgb, var(--badge-color) 34%, transparent),
      0 0 0 4px color-mix(in srgb, var(--badge-color) 16%, transparent);
  }
`

const ReadingNoteBadgeButton = styled.button`
  --badge-color: #2f8f46;
  position: absolute;
  z-index: 3;
  display: inline-flex;
  max-width: 180px;
  align-items: center;
  gap: 5px;
  border: 1px solid color-mix(in srgb, var(--badge-color) 72%, white 28%);
  border-radius: 999px;
  background: color-mix(in srgb, var(--badge-color) 88%, white 12%);
  color: #fff;
  box-shadow:
    0 10px 24px color-mix(in srgb, var(--badge-color) 30%, transparent),
    0 0 0 2px color-mix(in srgb, var(--badge-color) 14%, transparent);
  font-weight: 700;
  line-height: 1;
  cursor: grab;
  pointer-events: auto;
  transform: translate(6px, -50%);
  touch-action: none;

  &[data-side='left'] {
    transform: translate(calc(-100% - 6px), -50%);
  }

  &[data-size='small'] {
    min-height: 22px;
    padding: 3px 7px;
    font-size: 10px;
  }

  &[data-size='medium'] {
    min-height: 28px;
    padding: 5px 9px;
    font-size: 11px;
  }

  &[data-size='large'] {
    min-height: 34px;
    padding: 7px 12px;
    font-size: 12px;
  }

  &[data-dragging='true'] {
    cursor: grabbing;
  }

  &[data-edge-hidden='true'] {
    visibility: hidden;
    pointer-events: none;
  }

  &:hover {
    transform: translate(6px, -50%) scale(1.04);
    box-shadow:
      0 14px 30px color-mix(in srgb, var(--badge-color) 36%, transparent),
      0 0 0 3px color-mix(in srgb, var(--badge-color) 18%, transparent);
  }

  &[data-side='left']:hover {
    transform: translate(calc(-100% - 6px), -50%) scale(1.04);
  }

  &:hover ~ ${ReadingNoteMarkerGlow} {
    opacity: 1;
  }
`

const ReadingNoteBadgeIcon = styled.span`
  display: inline-flex;
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
  font-size: 10px;

  svg {
    display: block;
  }
`

const ReadingNoteBadgeTitle = styled.span`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const SemanticActionRail = styled.div`
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  background: color-mix(in srgb, var(--color-background) 86%, var(--color-background-soft) 14%);
  box-shadow:
    0 16px 32px rgba(15, 23, 42, 0.22),
    0 0 0 1px color-mix(in srgb, var(--color-background) 72%, transparent);
  backdrop-filter: blur(14px);
  pointer-events: auto;
  line-height: 1;
`

const SemanticActionButton = styled.button`
  border: 1px solid color-mix(in srgb, var(--color-border) 76%, var(--color-primary) 24%);
  background: color-mix(in srgb, var(--color-background-soft) 86%, var(--color-background) 14%);
  color: var(--color-text);
  font-size: 12px;
  font-weight: 600;
  border-radius: 999px;
  padding: 7px 12px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background 0.18s ease,
    color 0.18s ease,
    border-color 0.18s ease,
    box-shadow 0.18s ease;

  &:hover {
    background: color-mix(in srgb, var(--color-primary, #1677ff) 24%, var(--color-background) 76%);
    border-color: color-mix(in srgb, var(--color-primary, #1677ff) 58%, var(--color-border) 42%);
    color: color-mix(in srgb, var(--color-primary, #1677ff) 68%, var(--color-text) 32%);
    box-shadow: 0 8px 18px color-mix(in srgb, var(--color-primary, #1677ff) 18%, transparent);
  }

  &:focus-visible {
    outline: none;
    border-color: color-mix(in srgb, var(--color-primary, #1677ff) 72%, white 28%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary, #1677ff) 20%, transparent);
  }
`

const AnnotationHighlight = styled.div`
  position: absolute;
  border-radius: 3px;
  border: 1px solid rgba(250, 173, 20, 0.55);
  background: rgba(250, 173, 20, 0.24);
  box-sizing: border-box;
  pointer-events: auto;
  cursor: pointer;
`

const AnnotationBadge = styled.div`
  position: absolute;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: #faad14;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.18);
  pointer-events: auto;
  cursor: pointer;
`

const AiChangeHighlight = styled.div`
  position: absolute;
  border-radius: 3px;
  border: 1px solid rgba(82, 196, 26, 0.65);
  background: rgba(82, 196, 26, 0.18);
  box-sizing: border-box;
  pointer-events: auto;
  cursor: pointer;
`

const AiChangeBadge = styled.div`
  position: absolute;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: #52c41a;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.18);
  pointer-events: auto;
  cursor: pointer;
`

const LoadingWrap = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  color: var(--color-text-2);
  height: 100%;
`

const ErrorText = styled.div`
  padding: 12px;
  color: var(--color-error);
  font-size: 12px;
`

const PasswordPrompt = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  height: 100%;
  padding: 20px;
  color: var(--color-text-2);
  font-size: 13px;
`

const RepairedNotice = styled.div`
  flex: 0 0 auto;
  padding: 6px 12px;
  border-bottom: 0.5px solid var(--color-border);
  background: color-mix(in srgb, #fff7e6 82%, var(--color-background) 18%);
  color: #ad6800;
  font-size: 12px;
  line-height: 1.6;
`

const SelectionMenu = styled.div`
  position: fixed;
  z-index: 1000;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  background: color-mix(in srgb, var(--color-background) 84%, var(--color-background-soft) 16%);
  box-shadow:
    0 16px 36px rgba(15, 23, 42, 0.24),
    0 0 0 1px color-mix(in srgb, var(--color-background) 72%, transparent);
  backdrop-filter: blur(14px);
  transform: translate(-50%, calc(-100% - ${SELECTION_MENU_VERTICAL_OFFSET}px));
  pointer-events: auto;

  &[data-placement='bottom'] {
    transform: translate(-50%, ${SELECTION_MENU_VERTICAL_OFFSET}px);
  }
`

const SelectionMenuButton = styled.button`
  border: 1px solid color-mix(in srgb, var(--color-border) 76%, var(--color-primary) 24%);
  background: color-mix(in srgb, var(--color-background-soft) 86%, var(--color-background) 14%);
  color: var(--color-text);
  font-size: 12px;
  font-weight: 600;
  border-radius: 999px;
  padding: 7px 12px;
  cursor: pointer;
  white-space: nowrap;
  transition:
    background 0.18s ease,
    color 0.18s ease,
    border-color 0.18s ease,
    box-shadow 0.18s ease;

  &:hover {
    background: color-mix(in srgb, var(--color-primary, #1677ff) 24%, var(--color-background) 76%);
    border-color: color-mix(in srgb, var(--color-primary, #1677ff) 58%, var(--color-border) 42%);
    color: color-mix(in srgb, var(--color-primary, #1677ff) 68%, var(--color-text) 32%);
    box-shadow: 0 8px 18px color-mix(in srgb, var(--color-primary, #1677ff) 18%, transparent);
  }

  &:focus-visible {
    outline: none;
    border-color: color-mix(in srgb, var(--color-primary, #1677ff) 72%, white 28%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary, #1677ff) 20%, transparent);
  }
`

const DialogBackdrop = styled.div`
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 24px;
  overflow: auto;
  background: rgba(15, 23, 32, 0.18);
`

const DialogCard = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(680px, calc(100vw - 48px));
  max-height: min(78vh, calc(100vh - 48px));
  padding: 22px;
  border-radius: 24px;
  border: 1px solid var(--color-border);
  background: var(--color-background);
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.2);
  overflow: auto;
`

const DialogHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const DialogTitle = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: var(--color-text-1);
`

const DialogSubtitle = styled.div`
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-2);
`

const DialogSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const SectionHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
`

const SectionBadge = styled.div<{ $tone: InspectorTone }>`
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid ${({ $tone }) => resolveTone($tone).border};
  background: ${({ $tone }) => resolveTone($tone).background};
  color: ${({ $tone }) => resolveTone($tone).color};
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
`

const ContentBlock = styled.div<{ $tone: InspectorTone }>`
  padding: 12px 14px;
  border-radius: 14px;
  border: 1px solid ${({ $tone }) => resolveTone($tone).border};
  background: ${({ $tone }) => resolveTone($tone).background};
  color: ${({ $tone }) => resolveTone($tone).color};
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
`

const ActionRow = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
`

export default PdfPreview
