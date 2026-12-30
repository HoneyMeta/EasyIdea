import {
  ArrowClockwise,
  ArrowSquareOut,
  CaretDown,
  CaretLeft,
  CaretRight,
  FileText,
  GearSix,
  Minus,
  Notebook,
  NotePencil,
  Palette,
  Plus,
  PushPin,
  PushPinSlash,
  Sparkle,
  TextAa,
  X
} from '@phosphor-icons/react'
import AffineNoteEditor from '@renderer/components/Notes/AffineNoteEditor'
import PdfPreview from '@renderer/components/Preview/PdfPreview'
import type {
  PdfPreviewNavigationTarget,
  PdfPreviewSelectionPayload,
  PdfPreviewSentenceHighlight,
  PdfReadingNoteBadgePatch,
  PdfReadingNoteMarker,
  PdfSemanticActionItem,
  PdfSemanticBlockRecord
} from '@renderer/components/Preview/pdfPreviewTypes'
import {
  buildApproximateSemanticSentenceHighlight,
  splitTextIntoSentenceRanges
} from '@renderer/components/Preview/pdfSemanticInteraction'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import Markdown from '@renderer/pages/home/Markdown/Markdown'
import ModuleChatPanel, {
  MODULE_CHAT_EXTERNAL_CONTEXT_MIME,
  type ModuleChatPanelHandle
} from '@renderer/pages/project/shared/ModuleChatPanel'
import { renderMarkdownWithKatex } from '@renderer/pages/project/shared/renderMarkdownWithKatex'
import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import { BUILTIN_REFERENCE_READER_JOB_SKILL_FILENAME } from '@renderer/services/BuiltInSkillService'
import { toOpenCodeMcpToolName } from '@renderer/services/EasyIdeaDomainToolCatalogService'
import { buildReadingNoteAssetDirectory } from '@renderer/services/NoteAssetStorageService'
import { loadPaddleSemanticBlocks } from '@renderer/services/PaddleOcrOfficialService'
import {
  parseReadingNoteBadgeConfig,
  parseReadingNoteBlockLinks,
  ReadingNotesService
} from '@renderer/services/ReadingNotesService'
import {
  REFERENCE_FOCUS_BLOCK_EVENT,
  REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX
} from '@renderer/services/ReferenceCitationNavigation'
import { downloadReferencePdfForReference } from '@renderer/services/ReferencePdfService'
import { buildReferenceReaderTaskPrompt } from '@renderer/services/referenceReaderPrompts'
import {
  applyReferenceReaderStudyMarkdown,
  buildReferenceReaderContextRef,
  buildReferenceReaderOverlayClusters,
  clearReferenceReaderArtifacts,
  ensureReferenceReaderAllTranslations,
  ensureReferenceReaderArtifacts,
  ensureReferenceReaderBlockTranslations,
  isReferenceReaderFresh,
  loadReferenceReaderArtifacts
} from '@renderer/services/ReferenceReaderService'
import type {
  ReferenceReaderArtifacts,
  ReferenceReaderContextRef,
  ReferenceReaderOutlineNode,
  ReferenceReaderOverlayCluster,
  ReferenceReaderParagraph,
  ReferenceReaderStudySection
} from '@renderer/types/easyidea'
import { type MainTextMessageBlock, MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage'
import type {
  ReadingNote,
  ReadingNoteBadgeConfig,
  ReadingNoteBlockLink,
  ReadingNotePanelPlacement
} from '@renderer/types/readingNote'
import {
  App,
  Button,
  Drawer,
  Empty,
  Input,
  Popover,
  Progress,
  Segmented,
  Select,
  Spin,
  Splitter,
  Switch,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import MarkdownIt from 'markdown-it'
import {
  type DragEvent as ReactDragEvent,
  type FC,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import styled, { css } from 'styled-components'

import { READER_QUICK_PHRASES } from './readerQuickPhrases'
import {
  buildMarkdownLineSearchIndex,
  buildMergedSelectionBounds,
  buildPdfNavigationTarget,
  buildSelectionContextExcerpt,
  buildSelectionInterpretationTask,
  buildSemanticBlockContextExcerpt,
  buildSemanticBlockLocatorPayload,
  buildSemanticBlocksInterpretationTask,
  chooseTranslationBubblePosition,
  clampTranslationBubblePosition,
  extractStudyMarkdownCandidate,
  findBestMarkdownLine,
  getReferenceViewerAssistantDefaultWidth,
  inspectStudyMarkdownCandidate,
  type PdfSelectionInterpretationContext,
  type PdfSemanticBlockInterpretationRecord,
  resolveSemanticBlockInterpretationContent,
  resolveTranslationBubbleTargetBlockId,
  resolveTranslationBubbleText
} from './referenceViewerHelpers'

interface ReferenceViewerPageContentProps {
  projectId?: string
  referenceId?: string
}

type ReaderTranslationBubble = {
  blockId: string
  text: string
  bubbleWidth: number
  bubbleHeight: number
  left: number
  top: number
  pinned: boolean
}

type TranslationBubblePosition = {
  left: number
  top: number
}

type TranslationBubblePreferences = {
  width: number
  height: number
  fontSize: number
}

type ReaderStudyCard = {
  id: string
  nodeId: string
  anchorId: string
  pageNumber: number
  kind: 'overview' | 'flow' | 'key-point'
  title: string
  markdown: string
  previewText: string
}

type StudySelectionMenuState = {
  text: string
  x: number
  y: number
}

type ReaderSideMode = 'study' | 'notes'
type ReaderDrawerPlacement = ReadingNotePanelPlacement

const SUMMARY_CARD_SIDE_GAP_PX = 18
const HOVER_SHOW_DELAY_MS = 180
const HOVER_HIDE_DELAY_MS = 120
const REFERENCE_OUTLINE_PANEL_MIN_WIDTH = 220
const REFERENCE_OUTLINE_PANEL_MAX_WIDTH = 520
const REFERENCE_ASSISTANT_PANEL_MIN_WIDTH = 300
const REFERENCE_ASSISTANT_PANEL_MAX_RATIO = 0.45
const REFERENCE_MULTISELECT_HINT_STORAGE_KEY = 'easyidea:reference-viewer:multiselect-hint-hidden:v2'
const REFERENCE_OUTLINE_PANEL_COLLAPSED_STORAGE_KEY = 'easyidea:reference-viewer:outline-panel-collapsed'
const REFERENCE_OUTLINE_PANEL_WIDTH_STORAGE_KEY = 'easyidea:reference-viewer:outline-panel-width'
const REFERENCE_STUDY_DRAWER_WIDTH_STORAGE_KEY = 'easyidea:reference-viewer:study-drawer-width'
const REFERENCE_STUDY_DRAWER_PLACEMENT_STORAGE_KEY = 'easyidea:reference-viewer:study-drawer-placement:v1'
const REFERENCE_READING_NOTE_DRAWER_WIDTH_STORAGE_KEY = 'easyidea:reference-viewer:reading-note-drawer-width:v1'
const REFERENCE_TRANSLATION_BUBBLE_PREFS_STORAGE_KEY = 'easyidea:reference-viewer:translation-bubble-prefs:v1'
const REFERENCE_READER_SIDE_MODE_STORAGE_KEY = 'easyidea:reference-viewer:left-mode:v1'
const REFERENCE_BLOCK_SELECTION_ENABLED_STORAGE_KEY = 'easyidea:reference-viewer:block-selection-enabled:v1'
const REFERENCE_FLOATING_TRANSLATION_ENABLED_STORAGE_KEY = 'easyidea:reference-viewer:floating-translation-enabled:v1'
const REFERENCE_READING_NOTE_MARKERS_VISIBLE_STORAGE_KEY = 'easyidea:reference-viewer:reading-note-markers-visible:v1'
const REFERENCE_SUMMARY_NOTES_ENABLED_STORAGE_KEY = 'easyidea:reference-viewer:summary-notes-enabled:v1'
const TRANSLATION_BUBBLE_MIN_WIDTH = 260
const TRANSLATION_BUBBLE_MAX_WIDTH = 720
const TRANSLATION_BUBBLE_MIN_HEIGHT = 160
const TRANSLATION_BUBBLE_DEFAULT_HEIGHT = 260
const TRANSLATION_BUBBLE_MIN_FONT_SIZE = 11
const TRANSLATION_BUBBLE_MAX_FONT_SIZE = 22
const HOVER_TRANSLATABLE_LABELS = new Set(['doc_title', 'paragraph_title', 'abstract', 'text', 'list'])
const translationMarkdown = new MarkdownIt({ html: true, breaks: true, linkify: true })
const READER_JOB_SELECTED_SKILL = {
  filename: BUILTIN_REFERENCE_READER_JOB_SKILL_FILENAME,
  name: '内置 Skill · 文献解读生成',
  description: '使用 references_reader_* 工具渐进写回 AI 精读结果，而不是把 Markdown 倒进聊天。'
}

function toFileUrl(filePath?: string) {
  return toFileRenderUri(String(filePath || '').trim())
}

function clampNumber(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) {
    return min
  }
  return Math.min(Math.max(value, min), max)
}

function normalizeDrawerPlacement(value: unknown, fallback: ReaderDrawerPlacement = 'right'): ReaderDrawerPlacement {
  return value === 'left' || value === 'right' || value === 'top' || value === 'bottom' ? value : fallback
}

function isVerticalDrawerPlacement(placement: ReaderDrawerPlacement) {
  return placement === 'top' || placement === 'bottom'
}

function getDefaultReadingNoteDrawerWidth() {
  if (typeof window === 'undefined') {
    return 760
  }
  const viewportWidth = window.innerWidth || 1600
  const maxWidth = Math.max(560, Math.min(1120, Math.floor(viewportWidth * 0.7)))
  const targetWidth = Math.max(760, Math.floor(viewportWidth * 0.42))
  return clampNumber(targetWidth, 560, maxWidth)
}

function clampStudyDrawerSize(value: number, placement: ReaderDrawerPlacement) {
  if (typeof window === 'undefined') {
    return clampNumber(value, isVerticalDrawerPlacement(placement) ? 260 : 360, 960)
  }

  if (isVerticalDrawerPlacement(placement)) {
    return clampNumber(value, 260, Math.max(320, Math.floor((window.innerHeight || 900) * 0.72)))
  }

  return clampNumber(value, 360, 960)
}

function clampReadingNoteDrawerSize(value: number, placement: ReaderDrawerPlacement) {
  if (typeof window === 'undefined') {
    return clampNumber(value, isVerticalDrawerPlacement(placement) ? 280 : 560, 1120)
  }

  if (isVerticalDrawerPlacement(placement)) {
    return clampNumber(value, 280, Math.max(360, Math.floor((window.innerHeight || 900) * 0.72)))
  }

  return clampReadingNoteDrawerWidth(value)
}

function inferDrawerPlacementFromRects(rects: Array<{ left: number; top: number; width: number; height: number }>) {
  const rect = rects.find((item) => item.width > 0 && item.height > 0)
  if (!rect) {
    return 'right' as ReaderDrawerPlacement
  }

  const spaces: Array<[ReaderDrawerPlacement, number]> = [
    ['left', rect.left],
    ['right', 1 - (rect.left + rect.width)],
    ['top', rect.top],
    ['bottom', 1 - (rect.top + rect.height)]
  ]
  return spaces.reduce((best, candidate) => (candidate[1] > best[1] ? candidate : best))[0]
}

function inferDrawerPlacementFromBlockLinks(blockLinks: ReadingNoteBlockLink[]): ReaderDrawerPlacement {
  return inferDrawerPlacementFromRects(blockLinks.flatMap((link) => link.rects || []))
}

function hasReadingNoteVisualAnchor(link: ReadingNoteBlockLink) {
  return link.pageNumber > 0 && Array.isArray(link.rects) && link.rects.length > 0
}

function clampReadingNoteDrawerWidth(value: number) {
  const viewportWidth = typeof window === 'undefined' ? 1600 : window.innerWidth || 1600
  const maxWidth = Math.max(560, Math.min(1120, Math.floor(viewportWidth * 0.7)))
  return clampNumber(value, 560, maxWidth)
}

function getTranslationBubbleMaxHeight() {
  if (typeof window === 'undefined') {
    return 520
  }
  return Math.max(TRANSLATION_BUBBLE_MIN_HEIGHT, Math.floor(window.innerHeight * 0.7))
}

function clampTranslationBubblePreferences(
  prefs: Partial<TranslationBubblePreferences> | null | undefined
): TranslationBubblePreferences {
  const maxHeight = getTranslationBubbleMaxHeight()
  return {
    width: clampNumber(Number(prefs?.width || 360), TRANSLATION_BUBBLE_MIN_WIDTH, TRANSLATION_BUBBLE_MAX_WIDTH),
    height: clampNumber(
      Number(prefs?.height || TRANSLATION_BUBBLE_DEFAULT_HEIGHT),
      TRANSLATION_BUBBLE_MIN_HEIGHT,
      maxHeight
    ),
    fontSize: clampNumber(
      Number(prefs?.fontSize || 12),
      TRANSLATION_BUBBLE_MIN_FONT_SIZE,
      TRANSLATION_BUBBLE_MAX_FONT_SIZE
    )
  }
}

function loadTranslationBubblePreferences(): TranslationBubblePreferences {
  try {
    const raw = window.localStorage.getItem(REFERENCE_TRANSLATION_BUBBLE_PREFS_STORAGE_KEY)
    return clampTranslationBubblePreferences(raw ? JSON.parse(raw) : null)
  } catch {
    return clampTranslationBubblePreferences(null)
  }
}

function loadStoredBoolean(key: string, fallback: boolean) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === '1') return true
    if (raw === '0') return false
  } catch {}
  return fallback
}

function saveStoredBoolean(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? '1' : '0')
  } catch {}
}

function hashSelectionText(value: string) {
  let hash = 0
  for (const character of String(value || '')) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  }
  return hash.toString(36)
}

function getEffectiveMarkdownPath(reference: {
  mineruMarkdownPath?: string
  parsedMarkdownPath?: string
  parsedTextPath?: string
}) {
  return String(reference.parsedMarkdownPath || reference.parsedTextPath || reference.mineruMarkdownPath || '').trim()
}

function getReferenceViewerOutlineDefaultWidth(viewportWidth: number) {
  if (viewportWidth <= 1220) {
    return 220
  }
  if (viewportWidth <= 1440) {
    return 248
  }
  return 272
}

function clampOutlinePanelWidth(width: number) {
  const normalizedWidth = Number.isFinite(width) ? width : getReferenceViewerOutlineDefaultWidth(1600)
  return Math.max(REFERENCE_OUTLINE_PANEL_MIN_WIDTH, Math.min(REFERENCE_OUTLINE_PANEL_MAX_WIDTH, normalizedWidth))
}

function clampAssistantPanelWidth(width: number, containerWidth: number) {
  const normalizedWidth = Number.isFinite(width) ? width : 0
  const maxWidth = containerWidth > 0 ? containerWidth * REFERENCE_ASSISTANT_PANEL_MAX_RATIO : Number.POSITIVE_INFINITY
  const minWidth = Math.min(REFERENCE_ASSISTANT_PANEL_MIN_WIDTH, maxWidth)

  return Math.min(Math.max(normalizedWidth, minWidth), maxWidth)
}

function getRectBounds(rects: Array<{ left: number; top: number; width: number; height: number }>) {
  if (!Array.isArray(rects) || rects.length === 0) {
    return null
  }

  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...rects.map((rect) => rect.top + rect.height))

  return {
    left,
    top,
    width: Math.max(right - left, 0.0001),
    height: Math.max(bottom - top, 0.0001)
  }
}

function resolveSemanticBlockContent(block: Pick<PdfSemanticBlockRecord, 'text' | 'markdown' | 'labelDisplayName'>) {
  return String(block.text || block.markdown || block.labelDisplayName || '').trim()
}

function buildReadingNoteTitleFromLinks(links: ReadingNoteBlockLink[]) {
  const firstLink = links[0]
  const sectionTitle = String(firstLink?.sectionTitle || '').trim()
  if (sectionTitle) {
    return sectionTitle.length > 28 ? `${sectionTitle.slice(0, 28)}...` : sectionTitle
  }

  const text = String(firstLink?.text || '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text) {
    return text.length > 28 ? `${text.slice(0, 28)}...` : text
  }

  return '阅读笔记'
}

function stripSingleParagraphWrapper(html: string) {
  const trimmed = String(html || '').trim()
  const match = /^<p>([\s\S]*)<\/p>$/u.exec(trimmed)
  return match ? match[1] : trimmed
}

function TranslationSentenceContent({
  text,
  onSentenceEnter,
  onSentenceLeave
}: {
  text: string
  onSentenceEnter: (sentenceIndex: number, sentenceCount: number) => void
  onSentenceLeave: () => void
}) {
  const sentenceBlocks = useMemo(() => {
    const paragraphs = String(text || '')
      .replace(/\r/g, '')
      .split(/\n{2,}/u)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean)
    let nextSentenceIndex = 0
    const blocks = paragraphs.map((paragraph, paragraphIndex) => {
      const ranges = splitTextIntoSentenceRanges(paragraph)
      const sentences = (ranges.length ? ranges : [{ text: paragraph, start: 0, end: paragraph.length }]).map(
        (sentence) => ({
          key: `${paragraphIndex}:${nextSentenceIndex}`,
          index: nextSentenceIndex++,
          text: sentence.text
        })
      )

      return {
        key: `${paragraphIndex}:${sentences[0]?.index ?? 'empty'}`,
        sentences
      }
    })

    return {
      blocks,
      sentenceCount: nextSentenceIndex
    }
  }, [text])

  if (!sentenceBlocks.blocks.length) {
    return null
  }

  return (
    <>
      {sentenceBlocks.blocks.map((block) => (
        <p key={block.key}>
          {block.sentences.map((sentence) => (
            <TranslationSentenceSpan
              key={sentence.key}
              onMouseEnter={() => onSentenceEnter(sentence.index, sentenceBlocks.sentenceCount)}
              onMouseLeave={onSentenceLeave}
              dangerouslySetInnerHTML={{
                __html: stripSingleParagraphWrapper(renderMarkdownWithKatex(translationMarkdown, sentence.text))
              }}
            />
          ))}
        </p>
      ))}
    </>
  )
}

function collectOutlineIds(nodes: ReferenceReaderOutlineNode[]): string[] {
  return nodes.flatMap((node) => [node.id, ...(node.children ? collectOutlineIds(node.children) : [])])
}

function truncateOutlinePreview(value: string, maxLength = 120) {
  const normalized = String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (!normalized) {
    return ''
  }
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized
}

function buildStudyOutlineNodes(sections: ReferenceReaderStudySection[]): ReferenceReaderOutlineNode[] {
  return sections.map((section) => ({
    id: `${section.id}:section`,
    title: section.title,
    anchorId: section.anchorId,
    pageNumber: section.pageNumber,
    level: 1,
    summary: truncateOutlinePreview(section.overviewPlainText || section.title),
    summarySource: 'auto',
    children: [
      {
        id: `${section.id}:overview`,
        title: '概要',
        anchorId: section.anchorId,
        pageNumber: section.pageNumber,
        level: 2,
        summary: truncateOutlinePreview(section.overviewPlainText || '待补充概要'),
        summarySource: 'auto'
      },
      {
        id: `${section.id}:flow`,
        title: '流程讲解',
        anchorId: section.anchorId,
        pageNumber: section.pageNumber,
        level: 2,
        summary: truncateOutlinePreview(section.flowPlainText || '待补充流程讲解'),
        summarySource: 'auto'
      },
      {
        id: `${section.id}:key-points`,
        title: '关键点解读',
        anchorId: section.anchorId,
        pageNumber: section.pageNumber,
        level: 2,
        summary: section.keyPoints.length ? `共 ${section.keyPoints.length} 个关键点` : '待补充关键点',
        summarySource: 'auto',
        children: section.keyPoints.map((keyPoint) => ({
          id: keyPoint.id,
          title: keyPoint.title,
          anchorId: section.anchorId,
          pageNumber: section.pageNumber,
          level: 3,
          summary: truncateOutlinePreview(keyPoint.plainText || keyPoint.title),
          summarySource: 'auto'
        }))
      }
    ]
  }))
}

function writeContextRefToDragEvent(event: ReactDragEvent<HTMLElement>, contextRef: ReferenceReaderContextRef | null) {
  if (!contextRef) {
    return
  }

  event.dataTransfer.effectAllowed = 'copy'
  event.dataTransfer.setData(MODULE_CHAT_EXTERNAL_CONTEXT_MIME, JSON.stringify(contextRef))
  event.dataTransfer.setData(
    'text/plain',
    `${contextRef.label}${contextRef.pageNumber ? ` (P${contextRef.pageNumber})` : ''}`
  )
}

function resolveNextSelectedSemanticBlockIds(current: string[], blockId: string, append: boolean) {
  if (append) {
    return current.includes(blockId) ? current.filter((item) => item !== blockId) : [...current, blockId]
  }

  return current.length === 1 && current[0] === blockId ? [] : [blockId]
}

export const ReferenceViewerPageContent: FC<ReferenceViewerPageContentProps> = ({
  projectId: providedProjectId,
  referenceId: providedReferenceId
}) => {
  const { t } = useTranslation()
  const params = useParams<{ id: string; referenceId: string }>()
  const projectId = providedProjectId ?? params.id
  const referenceId = providedReferenceId ?? params.referenceId
  const { project } = useProject(projectId)
  const { message: messageApi, modal } = App.useApp()
  const reference = useLiveQuery(() => (referenceId ? db.references.get(referenceId) : undefined), [referenceId])
  const referenceNotes = useLiveQuery(
    () => (referenceId ? ReadingNotesService.list({ scope: 'reference', referenceId }) : Promise.resolve([])),
    [referenceId]
  )

  const [readerArtifacts, setReaderArtifacts] = useState<ReferenceReaderArtifacts | null>(null)
  const [readerArtifactsFresh, setReaderArtifactsFresh] = useState(false)
  const [semanticBlocks, setSemanticBlocks] = useState<PdfSemanticBlockRecord[]>([])
  const [, setReaderArtifactsLoading] = useState(false)
  const [activeAnchorId, setActiveAnchorId] = useState<string | null>(null)
  const [activeSemanticBlockId, setActiveSemanticBlockId] = useState<string | null>(null)
  const [selectedSemanticBlockIds, setSelectedSemanticBlockIds] = useState<string[]>([])
  const [navigatedSemanticBlockIds, setNavigatedSemanticBlockIds] = useState<string[]>([])
  const [showMultiSelectHint, setShowMultiSelectHint] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(REFERENCE_MULTISELECT_HINT_STORAGE_KEY) !== '1'
    } catch {
      return true
    }
  })
  const [collapsedOutlineIds, setCollapsedOutlineIds] = useState<string[]>([])
  const [outlinePanelCollapsed, setOutlinePanelCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(REFERENCE_OUTLINE_PANEL_COLLAPSED_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [outlinePanelWidth, setOutlinePanelWidth] = useState<number>(() => {
    const fallbackWidth = getReferenceViewerOutlineDefaultWidth(
      typeof window === 'undefined' ? 1600 : window.innerWidth
    )
    try {
      const rawValue = Number(window.localStorage.getItem(REFERENCE_OUTLINE_PANEL_WIDTH_STORAGE_KEY) || fallbackWidth)
      return clampOutlinePanelWidth(rawValue)
    } catch {
      return fallbackWidth
    }
  })
  const [assistantPanelWidth, setAssistantPanelWidth] = useState(() =>
    getReferenceViewerAssistantDefaultWidth(typeof window === 'undefined' ? 1600 : window.innerWidth)
  )
  const [stageMetrics, setStageMetrics] = useState({ width: 0, height: 0, version: 0 })
  const [hoveredSemanticBlockId, setHoveredSemanticBlockId] = useState<string | null>(null)
  const [hoverTranslationPendingBlockId, setHoverTranslationPendingBlockId] = useState<string | null>(null)
  const [hoverBubbleLocked, setHoverBubbleLocked] = useState(false)
  const [pinnedBlockId, setPinnedBlockId] = useState<string | null>(null)
  const [pinnedPosition, setPinnedPosition] = useState<TranslationBubblePosition | null>(null)
  const [bubbleDragging, setBubbleDragging] = useState(false)
  const [bubbleResizing, setBubbleResizing] = useState(false)
  const [temporarySelectionLock, setTemporarySelectionLock] = useState(false)
  const [translationBubblePrefs, setTranslationBubblePrefs] = useState<TranslationBubblePreferences>(() =>
    loadTranslationBubblePreferences()
  )
  const [translationSentenceHighlight, setTranslationSentenceHighlight] = useState<PdfPreviewSentenceHighlight | null>(
    null
  )
  const [hoverBubblePosition, setHoverBubblePosition] = useState<
    (TranslationBubblePosition & { blockId: string }) | null
  >(null)
  const [activeStudyCardId, setActiveStudyCardId] = useState<string | null>(null)
  const [studyMarkdownViewerOpen, setStudyMarkdownViewerOpen] = useState(false)
  const [studyDrawerWidth, setStudyDrawerWidth] = useState<number>(() => {
    try {
      const rawValue = Number(window.localStorage.getItem(REFERENCE_STUDY_DRAWER_WIDTH_STORAGE_KEY) || 420)
      return Number.isFinite(rawValue) ? Math.max(360, Math.min(960, rawValue)) : 420
    } catch {
      return 420
    }
  })
  const [studyDrawerPlacement, setStudyDrawerPlacement] = useState<ReaderDrawerPlacement>(() => {
    try {
      return normalizeDrawerPlacement(window.localStorage.getItem(REFERENCE_STUDY_DRAWER_PLACEMENT_STORAGE_KEY))
    } catch {
      return 'right'
    }
  })
  const [readingNoteDrawerWidth, setReadingNoteDrawerWidth] = useState<number>(() => {
    const fallbackWidth = getDefaultReadingNoteDrawerWidth()
    try {
      const rawValue = Number(
        window.localStorage.getItem(REFERENCE_READING_NOTE_DRAWER_WIDTH_STORAGE_KEY) || fallbackWidth
      )
      return Number.isFinite(rawValue) ? clampReadingNoteDrawerWidth(rawValue) : fallbackWidth
    } catch {
      return fallbackWidth
    }
  })
  const [studySelectionMenu, setStudySelectionMenu] = useState<StudySelectionMenuState | null>(null)
  const [pdfNavigationTarget, setPdfNavigationTarget] = useState<PdfPreviewNavigationTarget | null>(null)
  const [pdfNavigationToken, setPdfNavigationToken] = useState(0)
  const [readerLaunchPending, setReaderLaunchPending] = useState(false)
  const [translationGenerating, setTranslationGenerating] = useState(false)
  const [readerActionMenuOpen, setReaderActionMenuOpen] = useState(false)
  const [readerSideMode, setReaderSideMode] = useState<ReaderSideMode>(() => {
    try {
      return window.localStorage.getItem(REFERENCE_READER_SIDE_MODE_STORAGE_KEY) === 'notes' ? 'notes' : 'study'
    } catch {
      return 'study'
    }
  })
  const [semanticBlocksEnabled, setSemanticBlocksEnabled] = useState(() =>
    loadStoredBoolean(REFERENCE_BLOCK_SELECTION_ENABLED_STORAGE_KEY, true)
  )
  const [floatingTranslationEnabled, setFloatingTranslationEnabled] = useState(() =>
    loadStoredBoolean(REFERENCE_FLOATING_TRANSLATION_ENABLED_STORAGE_KEY, true)
  )
  const [readingNoteMarkersVisible, setReadingNoteMarkersVisible] = useState(() =>
    loadStoredBoolean(REFERENCE_READING_NOTE_MARKERS_VISIBLE_STORAGE_KEY, true)
  )
  const [summaryNotesEnabled, setSummaryNotesEnabled] = useState(() =>
    loadStoredBoolean(REFERENCE_SUMMARY_NOTES_ENABLED_STORAGE_KEY, true)
  )
  const [activeReadingNoteId, setActiveReadingNoteId] = useState<string | null>(null)
  const [pdfToolbarContainer, setPdfToolbarContainer] = useState<HTMLDivElement | null>(null)
  const [referenceResolved, setReferenceResolved] = useState(false)
  const [markdownGateState, setMarkdownGateState] = useState<'idle' | 'preparing' | 'failed'>('idle')
  const [markdownGateError, setMarkdownGateError] = useState('')
  const [markdownGateProgress, setMarkdownGateProgress] = useState(0)

  const stageRef = useRef<HTMLDivElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const studyDrawerResizingRef = useRef(false)
  const studyDrawerWidthRef = useRef(studyDrawerWidth)
  const readingNoteDrawerResizingRef = useRef(false)
  const readingNoteDrawerWidthRef = useRef(readingNoteDrawerWidth)
  const workspaceWidthRef = useRef(0)
  const studyDrawerWrapRef = useRef<HTMLDivElement>(null)
  const measureFrameRef = useRef<number | null>(null)
  const hoverShowTimerRef = useRef<number | null>(null)
  const hoverHideTimerRef = useRef<number | null>(null)
  const hoverTranslationRequestedRef = useRef<Set<string>>(new Set())
  const hoverBubbleLockedRef = useRef(false)
  const pinnedBlockIdRef = useRef<string | null>(null)
  const bubbleDraggingRef = useRef(false)
  const bubbleResizingRef = useRef(false)
  const temporarySelectionLockRef = useRef(false)
  const translationBubblePrefsRef = useRef(translationBubblePrefs)
  const translationBubblePositionRef = useRef<TranslationBubblePosition | null>(null)
  const pendingDragPositionRef = useRef<TranslationBubblePosition | null>(null)
  const dragFrameRef = useRef<number | null>(null)
  const hoverPointerPositionRef = useRef({ x: 0, y: 0 })
  const translationBubbleRef = useRef<HTMLDivElement>(null)
  const readingNoteSaveTimerRef = useRef<number | null>(null)
  const selectedSemanticBlockIdsRef = useRef<string[]>([])

  const handleReferencePdfAnnotationsChange = useCallback(
    async (pdfAnnotationsJson: string) => {
      if (!reference?.id) {
        return
      }

      await db.references.update(reference.id, { pdfAnnotationsJson })
    },
    [reference?.id]
  )
  const translationAbortRef = useRef<{ aborted: boolean; controller?: AbortController }>({ aborted: false })
  const lastAssistantTurnRef = useRef<{ content: string; interrupted: boolean; sessionId: string } | null>(null)
  const outlinePanelPersistReadyRef = useRef(false)
  const markdownContentCacheRef = useRef<{ path: string; content: string }>({ path: '', content: '' })
  const paragraphSourceLineMapCacheRef = useRef<{ signature: string; map: Map<string, number | null> }>({
    signature: '',
    map: new Map<string, number | null>()
  })

  const pdfFileUrl = useMemo(() => toFileUrl(reference?.pdfPath), [reference?.pdfPath])
  const effectiveMarkdownPath = useMemo(() => getEffectiveMarkdownPath(reference || {}), [reference])
  const canGenerateReader = Boolean(reference?.id && project?.dataPath && effectiveMarkdownPath)
  const readerBusy = readerLaunchPending || translationGenerating
  const readerGenerating = readerBusy
  const isMacOS = useMemo(() => {
    if (typeof navigator === 'undefined') return false
    const platform = navigator.platform || ''
    const ua = navigator.userAgent || ''
    return /Mac|Darwin/i.test(platform) || /Mac OS X|Macintosh/i.test(ua)
  }, [])
  const multiSelectModifierLabel = isMacOS ? '⌘' : 'Ctrl'

  useEffect(() => {
    selectedSemanticBlockIdsRef.current = selectedSemanticBlockIds
  }, [selectedSemanticBlockIds])

  useEffect(() => {
    let cancelled = false
    setReferenceResolved(false)
    if (!referenceId) {
      setReferenceResolved(true)
      return () => {
        cancelled = true
      }
    }

    db.references.get(referenceId).finally(() => {
      if (!cancelled) {
        setReferenceResolved(true)
      }
    })

    return () => {
      cancelled = true
    }
  }, [referenceId])

  useEffect(() => {
    translationAbortRef.current.aborted = true
    translationAbortRef.current.controller?.abort()
    setTranslationGenerating(false)
    setActiveAnchorId(null)
    setActiveSemanticBlockId(null)
    setSelectedSemanticBlockIds([])
    setNavigatedSemanticBlockIds([])
    setActiveStudyCardId(null)
    setStudyMarkdownViewerOpen(false)
    setSemanticBlocks([])
    setCollapsedOutlineIds([])
    setHoveredSemanticBlockId(null)
    setHoverTranslationPendingBlockId(null)
    setHoverBubbleLocked(false)
    setPinnedBlockId(null)
    setPinnedPosition(null)
    setBubbleDragging(false)
    setBubbleResizing(false)
    setTemporarySelectionLock(false)
    setHoverBubblePosition(null)
    setTranslationSentenceHighlight(null)
    hoverBubbleLockedRef.current = false
    pinnedBlockIdRef.current = null
    bubbleDraggingRef.current = false
    bubbleResizingRef.current = false
    temporarySelectionLockRef.current = false
    hoverTranslationRequestedRef.current = new Set()
    setMarkdownGateState('idle')
    setMarkdownGateError('')
    setMarkdownGateProgress(0)
    setActiveReadingNoteId(null)
  }, [referenceId])

  const readerParagraphs = useMemo(() => readerArtifacts?.paragraphs || [], [readerArtifacts?.paragraphs])
  const readingNotes = useMemo(() => referenceNotes || [], [referenceNotes])
  const activeReadingNote = useMemo(
    () => readingNotes.find((note) => note.id === activeReadingNoteId) || null,
    [activeReadingNoteId, readingNotes]
  )
  const activeReadingNoteBlockLinks = useMemo(
    () => (activeReadingNote ? parseReadingNoteBlockLinks(activeReadingNote) : []),
    [activeReadingNote]
  )
  const activeReadingNoteBadge = useMemo(
    () => (activeReadingNote ? parseReadingNoteBadgeConfig(activeReadingNote) : null),
    [activeReadingNote]
  )
  const readingNoteDrawerPlacement = useMemo<ReaderDrawerPlacement>(() => {
    return activeReadingNoteBadge?.panelPlacement || inferDrawerPlacementFromBlockLinks(activeReadingNoteBlockLinks)
  }, [activeReadingNoteBadge?.panelPlacement, activeReadingNoteBlockLinks])
  const readingNoteMarkers = useMemo<PdfReadingNoteMarker[]>(
    () =>
      readingNotes
        .map((note) => {
          const links = parseReadingNoteBlockLinks(note)
          const primaryLink = links.find(hasReadingNoteVisualAnchor)
          if (!primaryLink) {
            return null
          }
          const badge = parseReadingNoteBadgeConfig(note)
          return {
            id: `reading-note-marker:${note.id}`,
            noteId: note.id,
            pageNumber: primaryLink.pageNumber,
            blockIds: links.map((link) => link.blockId),
            rects: primaryLink.rects,
            title: note.title,
            preview: note.markdown,
            badge
          } satisfies PdfReadingNoteMarker
        })
        .filter(Boolean) as PdfReadingNoteMarker[],
    [readingNotes]
  )
  useEffect(() => {
    if (activeReadingNoteId && !readingNotes.some((note) => note.id === activeReadingNoteId)) {
      setActiveReadingNoteId(readingNotes[0]?.id || null)
    }
  }, [activeReadingNoteId, readingNotes])
  const paragraphByAnchor = useMemo(
    () => new Map(readerParagraphs.map((paragraph) => [paragraph.anchorId, paragraph] as const)),
    [readerParagraphs]
  )
  const paragraphIndexByAnchor = useMemo(
    () => new Map(readerParagraphs.map((paragraph, index) => [paragraph.anchorId, index] as const)),
    [readerParagraphs]
  )
  const studySections = useMemo<ReferenceReaderStudySection[]>(
    () => readerArtifacts?.studySections || [],
    [readerArtifacts?.studySections]
  )

  const outlineNodes = useMemo(() => {
    if (!studySections.length) {
      return []
    }
    return buildStudyOutlineNodes(studySections)
  }, [studySections])

  const overlayClusters = useMemo(() => buildReferenceReaderOverlayClusters(readerParagraphs), [readerParagraphs])
  const semanticBlockById = useMemo(
    () => new Map(semanticBlocks.map((block) => [block.id, block] as const)),
    [semanticBlocks]
  )
  const anchorIdBySemanticBlockId = useMemo(() => {
    const map = new Map<string, string>()
    readerParagraphs.forEach((paragraph) => {
      paragraph.blockIds.forEach((blockId) => {
        if (semanticBlockById.has(blockId) && !map.has(blockId)) {
          map.set(blockId, paragraph.anchorId)
        }
      })
    })
    return map
  }, [readerParagraphs, semanticBlockById])
  const primaryClusterByAnchor = useMemo(() => {
    const map = new Map<string, ReferenceReaderOverlayCluster>()
    overlayClusters.forEach((cluster) => {
      if (!map.has(cluster.anchorId)) {
        map.set(cluster.anchorId, cluster)
      }
    })
    return map
  }, [overlayClusters])
  const resolveSemanticBlockAnchorId = useCallback(
    (block: PdfSemanticBlockRecord | null | undefined): string | null => {
      if (!block) {
        return null
      }

      const directAnchorId = anchorIdBySemanticBlockId.get(block.id)
      if (directAnchorId) {
        return directAnchorId
      }

      const blockBounds = getRectBounds(block.rects)
      if (!blockBounds) {
        return null
      }

      const blockCenterX = blockBounds.left + blockBounds.width / 2
      const blockCenterY = blockBounds.top + blockBounds.height / 2
      let bestAnchorId: string | null = activeAnchorId
      let bestScore = Number.NEGATIVE_INFINITY

      readerParagraphs.forEach((paragraph) => {
        if (paragraph.pageNumber !== block.pageNumber) {
          return
        }

        const paragraphBounds = getRectBounds(paragraph.rects)
        if (!paragraphBounds) {
          return
        }

        const overlapWidth = Math.max(
          0,
          Math.min(blockBounds.left + blockBounds.width, paragraphBounds.left + paragraphBounds.width) -
            Math.max(blockBounds.left, paragraphBounds.left)
        )
        const overlapHeight = Math.max(
          0,
          Math.min(blockBounds.top + blockBounds.height, paragraphBounds.top + paragraphBounds.height) -
            Math.max(blockBounds.top, paragraphBounds.top)
        )
        const overlapArea = overlapWidth * overlapHeight
        const paragraphCenterX = paragraphBounds.left + paragraphBounds.width / 2
        const paragraphCenterY = paragraphBounds.top + paragraphBounds.height / 2
        const distance = Math.hypot(blockCenterX - paragraphCenterX, blockCenterY - paragraphCenterY)
        const score = overlapArea > 0 ? 1_000_000 + overlapArea : -distance

        if (score > bestScore) {
          bestScore = score
          bestAnchorId = paragraph.anchorId
        }
      })

      return bestAnchorId
    },
    [activeAnchorId, anchorIdBySemanticBlockId, readerParagraphs]
  )

  const getEffectiveMarkdownContent = useCallback(async () => {
    if (!effectiveMarkdownPath) {
      markdownContentCacheRef.current = { path: '', content: '' }
      return ''
    }

    if (markdownContentCacheRef.current.path === effectiveMarkdownPath) {
      return markdownContentCacheRef.current.content
    }

    const content = await window.api.fs.readText(effectiveMarkdownPath).catch(() => '')
    markdownContentCacheRef.current = {
      path: effectiveMarkdownPath,
      content: String(content || '')
    }
    return markdownContentCacheRef.current.content
  }, [effectiveMarkdownPath])

  const getParagraphSourceLineMap = useCallback(async () => {
    const signature = `${effectiveMarkdownPath}:${readerParagraphs.length}:${readerParagraphs[0]?.anchorId || ''}:${readerParagraphs[readerParagraphs.length - 1]?.anchorId || ''}`
    if (paragraphSourceLineMapCacheRef.current.signature === signature) {
      return paragraphSourceLineMapCacheRef.current.map
    }

    const markdownContent = await getEffectiveMarkdownContent()
    const searchIndex = buildMarkdownLineSearchIndex(markdownContent)
    const sourceLineMap = new Map<string, number | null>()
    let nextStartLine = 1

    readerParagraphs.forEach((paragraph) => {
      const preferredContent =
        paragraph.label === 'image'
          ? String(paragraph.markdown || paragraph.text || '').trim()
          : String(paragraph.text || paragraph.markdown || '').trim()
      const line = findBestMarkdownLine(searchIndex, [preferredContent, paragraph.markdown, paragraph.text], {
        startLine: nextStartLine,
        endLine: searchIndex.lines.length || 1
      })

      sourceLineMap.set(paragraph.anchorId, line)
      if (line) {
        nextStartLine = Math.max(nextStartLine, line)
      }
    })

    paragraphSourceLineMapCacheRef.current = {
      signature,
      map: sourceLineMap
    }
    return sourceLineMap
  }, [effectiveMarkdownPath, getEffectiveMarkdownContent, readerParagraphs])

  const resolveParagraphSourceLocation = useCallback(
    async (anchorId: string | null | undefined) => {
      const normalizedAnchorId = String(anchorId || '').trim()
      if (!normalizedAnchorId || !effectiveMarkdownPath) {
        return {
          sourceInputPath: effectiveMarkdownPath || null,
          sourceLine: null
        }
      }

      const sourceLineMap = await getParagraphSourceLineMap()
      return {
        sourceInputPath: effectiveMarkdownPath,
        sourceLine: sourceLineMap.get(normalizedAnchorId) ?? null
      }
    },
    [effectiveMarkdownPath, getParagraphSourceLineMap]
  )

  const resolveSemanticBlockSourceLocation = useCallback(
    async (block: PdfSemanticBlockRecord, anchorId?: string | null) => {
      const resolvedAnchorId = String(anchorId || '').trim() || resolveSemanticBlockAnchorId(block)
      const paragraphLocation = await resolveParagraphSourceLocation(resolvedAnchorId)
      if (!effectiveMarkdownPath) {
        return paragraphLocation
      }

      const markdownContent = await getEffectiveMarkdownContent()
      const searchIndex = buildMarkdownLineSearchIndex(markdownContent)
      const paragraphIndex = resolvedAnchorId ? (paragraphIndexByAnchor.get(resolvedAnchorId) ?? -1) : -1
      const paragraphLineMap = await getParagraphSourceLineMap()
      const paragraphLine = resolvedAnchorId ? (paragraphLineMap.get(resolvedAnchorId) ?? null) : null
      const nextParagraph = paragraphIndex >= 0 ? readerParagraphs[paragraphIndex + 1] : null
      const nextParagraphLine = nextParagraph ? (paragraphLineMap.get(nextParagraph.anchorId) ?? null) : null
      const startLine = Math.max(1, (paragraphLine || 1) - 12)
      const endLine = Math.max(startLine, (nextParagraphLine || searchIndex.lines.length || startLine) + 12)
      const globalExactSourceLine = findBestMarkdownLine(
        searchIndex,
        [block.markdown, resolveSemanticBlockInterpretationContent(block)],
        {
          startLine: 1,
          endLine: searchIndex.lines.length || 1
        }
      )
      const sourceLine =
        globalExactSourceLine ||
        findBestMarkdownLine(
          searchIndex,
          [resolveSemanticBlockInterpretationContent(block), block.markdown, block.text],
          { startLine, endLine }
        ) ||
        paragraphLine ||
        null

      return {
        sourceInputPath: effectiveMarkdownPath,
        sourceLine
      }
    },
    [
      effectiveMarkdownPath,
      getEffectiveMarkdownContent,
      getParagraphSourceLineMap,
      paragraphIndexByAnchor,
      readerParagraphs,
      resolveParagraphSourceLocation,
      resolveSemanticBlockAnchorId
    ]
  )

  const resolveSelectionSourceLocation = useCallback(
    async (payload: PdfPreviewSelectionPayload, anchorId?: string | null) => {
      const paragraphLocation = await resolveParagraphSourceLocation(anchorId)
      if (!effectiveMarkdownPath) {
        return paragraphLocation
      }

      const markdownContent = await getEffectiveMarkdownContent()
      const searchIndex = buildMarkdownLineSearchIndex(markdownContent)
      const paragraphIndex = anchorId ? (paragraphIndexByAnchor.get(anchorId) ?? -1) : -1
      const paragraphLineMap = await getParagraphSourceLineMap()
      const paragraphLine = anchorId ? (paragraphLineMap.get(anchorId) ?? null) : null
      const nextParagraph = paragraphIndex >= 0 ? readerParagraphs[paragraphIndex + 1] : null
      const nextParagraphLine = nextParagraph ? (paragraphLineMap.get(nextParagraph.anchorId) ?? null) : null
      const startLine = Math.max(1, (paragraphLine || 1) - 12)
      const endLine = Math.max(startLine, (nextParagraphLine || searchIndex.lines.length || startLine) + 12)
      const globalExactSourceLine = findBestMarkdownLine(searchIndex, [payload.text], {
        startLine: 1,
        endLine: searchIndex.lines.length || 1
      })
      const sourceLine =
        findBestMarkdownLine(searchIndex, [payload.text], { startLine, endLine }) ||
        globalExactSourceLine ||
        paragraphLine ||
        null

      return {
        sourceInputPath: effectiveMarkdownPath,
        sourceLine
      }
    },
    [
      effectiveMarkdownPath,
      getEffectiveMarkdownContent,
      getParagraphSourceLineMap,
      paragraphIndexByAnchor,
      readerParagraphs,
      resolveParagraphSourceLocation
    ]
  )

  const refreshReaderArtifacts = useCallback(async () => {
    if (!reference) {
      setReaderArtifacts(null)
      setReaderArtifactsFresh(false)
      return
    }

    setReaderArtifactsLoading(true)
    try {
      const [nextArtifacts, fresh] = await Promise.all([
        loadReferenceReaderArtifacts(reference),
        isReferenceReaderFresh(reference).catch(() => false)
      ])
      setReaderArtifacts(nextArtifacts)
      setReaderArtifactsFresh(fresh)
      setActiveAnchorId((current) => {
        if (current && nextArtifacts?.paragraphs.some((paragraph) => paragraph.anchorId === current)) {
          return current
        }
        return nextArtifacts?.outline?.[0]?.anchorId || nextArtifacts?.paragraphs?.[0]?.anchorId || null
      })
      setActiveSemanticBlockId(null)
      setSelectedSemanticBlockIds([])
      setNavigatedSemanticBlockIds([])
      setCollapsedOutlineIds(
        collectOutlineIds(
          nextArtifacts?.studySections?.length ? buildStudyOutlineNodes(nextArtifacts.studySections) : []
        )
      )
    } finally {
      setReaderArtifactsLoading(false)
    }
  }, [reference])

  useEffect(() => {
    if (!reference) {
      setReaderArtifacts(null)
      setReaderArtifactsFresh(false)
      return
    }

    void refreshReaderArtifacts()
  }, [refreshReaderArtifacts, reference])

  const ensureReaderMarkdownReady = useCallback(async () => {
    if (!reference) {
      return
    }
    if (effectiveMarkdownPath) {
      setMarkdownGateState('idle')
      setMarkdownGateError('')
      setMarkdownGateProgress(100)
      return
    }
    if (!reference.pdfPath) {
      setMarkdownGateState('failed')
      setMarkdownGateError(t('references.viewer.gate.missing_pdf'))
      setMarkdownGateProgress(0)
      return
    }

    setMarkdownGateState('preparing')
    setMarkdownGateError('')
    setMarkdownGateProgress(8)
    try {
      const result = await downloadReferencePdfForReference({
        referenceId: reference.id,
        parsePdf: true,
        onProgress: (progress) => {
          setMarkdownGateProgress(Math.max(8, Math.min(100, Math.round(progress))))
        }
      })
      if (!result.success || !(result.parsedMarkdownPath || result.parsedTextPath)) {
        throw new Error(result.errorMessage || t('references.viewer.gate.parse_failed'))
      }
      setMarkdownGateProgress(100)
      setMarkdownGateState('idle')
      setMarkdownGateError('')
      await refreshReaderArtifacts()
    } catch (error) {
      setMarkdownGateState('failed')
      setMarkdownGateError(error instanceof Error ? error.message : t('references.viewer.gate.parse_failed'))
    }
  }, [effectiveMarkdownPath, reference, refreshReaderArtifacts, t])

  useEffect(() => {
    if (!referenceResolved || !reference) {
      return
    }
    if (effectiveMarkdownPath) {
      setMarkdownGateState('idle')
      setMarkdownGateError('')
      setMarkdownGateProgress(100)
      return
    }
    if (markdownGateState === 'preparing' || markdownGateState === 'failed') {
      return
    }

    void ensureReaderMarkdownReady()
  }, [effectiveMarkdownPath, ensureReaderMarkdownReady, markdownGateState, reference, referenceResolved])

  useEffect(() => {
    if (!reference || !project?.dataPath || !canGenerateReader) {
      return
    }

    void ensureReferenceReaderArtifacts({ reference, project }).catch(() => undefined)
  }, [canGenerateReader, project, reference])

  useEffect(() => {
    let cancelled = false

    if (!effectiveMarkdownPath) {
      setSemanticBlocks([])
      return () => {
        cancelled = true
      }
    }

    loadPaddleSemanticBlocks(effectiveMarkdownPath)
      .then((blocks) => {
        if (!cancelled) {
          setSemanticBlocks(Array.isArray(blocks) ? blocks : [])
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSemanticBlocks([])
        }
      })

    return () => {
      cancelled = true
    }
  }, [effectiveMarkdownPath, reference?.id, reference?.readerSourceHash])

  useEffect(() => {
    setSelectedSemanticBlockIds((current) => current.filter((blockId) => semanticBlockById.has(blockId)))
    setActiveSemanticBlockId((current) => (current && semanticBlockById.has(current) ? current : null))
    setNavigatedSemanticBlockIds((current) => current.filter((blockId) => semanticBlockById.has(blockId)))
  }, [semanticBlockById])

  const scheduleOverlayMeasure = useCallback(() => {
    if (measureFrameRef.current != null) {
      window.cancelAnimationFrame(measureFrameRef.current)
    }

    measureFrameRef.current = window.requestAnimationFrame(() => {
      measureFrameRef.current = null
      setStageMetrics((current) => ({
        width: stageRef.current?.clientWidth || 0,
        height: stageRef.current?.clientHeight || 0,
        version: current.version + 1
      }))
    })
  }, [])

  useEffect(() => {
    scheduleOverlayMeasure()
    const stageElement = stageRef.current
    if (!stageElement) {
      return
    }

    const handleMeasure = () => scheduleOverlayMeasure()
    window.addEventListener('resize', handleMeasure)
    stageElement.addEventListener('scroll', handleMeasure, true)

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleMeasure)
      resizeObserver.observe(stageElement)
    }

    const delayedTimer = window.setTimeout(handleMeasure, 360)

    return () => {
      window.removeEventListener('resize', handleMeasure)
      stageElement.removeEventListener('scroll', handleMeasure, true)
      resizeObserver?.disconnect()
      window.clearTimeout(delayedTimer)
    }
  }, [scheduleOverlayMeasure, pdfFileUrl, readerParagraphs.length])

  useEffect(() => {
    return () => {
      if (measureFrameRef.current != null) {
        window.cancelAnimationFrame(measureFrameRef.current)
      }
      if (dragFrameRef.current != null) {
        window.cancelAnimationFrame(dragFrameRef.current)
      }
      if (hoverShowTimerRef.current != null) {
        window.clearTimeout(hoverShowTimerRef.current)
      }
      if (hoverHideTimerRef.current != null) {
        window.clearTimeout(hoverHideTimerRef.current)
      }
      if (readingNoteSaveTimerRef.current != null) {
        window.clearTimeout(readingNoteSaveTimerRef.current)
      }
      translationAbortRef.current.aborted = true
      translationAbortRef.current.controller?.abort()
    }
  }, [referenceId])

  const clearHoverTimers = useCallback(() => {
    if (hoverShowTimerRef.current != null) {
      window.clearTimeout(hoverShowTimerRef.current)
      hoverShowTimerRef.current = null
    }
    if (hoverHideTimerRef.current != null) {
      window.clearTimeout(hoverHideTimerRef.current)
      hoverHideTimerRef.current = null
    }
  }, [])

  const handleHoveredSemanticBlockChange = useCallback(
    (blockId: string | null) => {
      if (!semanticBlocksEnabled && !floatingTranslationEnabled) {
        return
      }
      if (
        pinnedBlockIdRef.current ||
        temporarySelectionLockRef.current ||
        bubbleDraggingRef.current ||
        bubbleResizingRef.current
      ) {
        return
      }

      clearHoverTimers()
      if (blockId && (floatingTranslationEnabled || semanticBlocksEnabled)) {
        hoverShowTimerRef.current = window.setTimeout(() => {
          setHoveredSemanticBlockId(blockId)
        }, HOVER_SHOW_DELAY_MS)
        return
      }

      hoverHideTimerRef.current = window.setTimeout(() => {
        if (hoverBubbleLockedRef.current) {
          return
        }
        setHoveredSemanticBlockId(null)
      }, HOVER_HIDE_DELAY_MS)
    },
    [clearHoverTimers, floatingTranslationEnabled, semanticBlocksEnabled]
  )

  useEffect(() => {
    hoverBubbleLockedRef.current = hoverBubbleLocked
  }, [hoverBubbleLocked])

  useEffect(() => {
    pinnedBlockIdRef.current = pinnedBlockId
  }, [pinnedBlockId])

  useEffect(() => {
    bubbleDraggingRef.current = bubbleDragging
  }, [bubbleDragging])

  useEffect(() => {
    bubbleResizingRef.current = bubbleResizing
  }, [bubbleResizing])

  useEffect(() => {
    temporarySelectionLockRef.current = temporarySelectionLock
  }, [temporarySelectionLock])

  useEffect(() => {
    translationBubblePrefsRef.current = translationBubblePrefs
    try {
      window.localStorage.setItem(
        REFERENCE_TRANSLATION_BUBBLE_PREFS_STORAGE_KEY,
        JSON.stringify(translationBubblePrefs)
      )
    } catch {}
  }, [translationBubblePrefs])

  useEffect(() => {
    const handleWindowResize = () => {
      setTranslationBubblePrefs((current) => clampTranslationBubblePreferences(current))
    }

    window.addEventListener('resize', handleWindowResize)
    return () => {
      window.removeEventListener('resize', handleWindowResize)
    }
  }, [])

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      hoverPointerPositionRef.current = { x: event.clientX, y: event.clientY }
    }

    window.addEventListener('pointermove', handlePointerMove, true)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove, true)
    }
  }, [])

  const blockTranslations = useMemo(
    () => readerArtifacts?.blockTranslations || {},
    [readerArtifacts?.blockTranslations]
  )

  const activeTranslationBubbleBlockId = useMemo(
    () =>
      resolveTranslationBubbleTargetBlockId({
        pinnedBlockId,
        hoveredBlockId: hoveredSemanticBlockId
      }),
    [hoveredSemanticBlockId, pinnedBlockId]
  )
  const stageMeasureVersion = stageMetrics.version

  useEffect(() => {
    setTranslationSentenceHighlight((current) =>
      current && current.blockId === activeTranslationBubbleBlockId ? current : null
    )
  }, [activeTranslationBubbleBlockId])

  useEffect(() => {
    if (!floatingTranslationEnabled || !activeTranslationBubbleBlockId || !reference || !project?.dataPath) {
      return
    }

    const hoveredBlock = semanticBlockById.get(activeTranslationBubbleBlockId)
    if (!hoveredBlock || !HOVER_TRANSLATABLE_LABELS.has(String(hoveredBlock.label || '').trim())) {
      return
    }
    if (String(blockTranslations[hoveredBlock.id] || '').trim()) {
      return
    }
    if (readerGenerating || hoverTranslationRequestedRef.current.has(hoveredBlock.id)) {
      return
    }

    hoverTranslationRequestedRef.current.add(hoveredBlock.id)
    setHoverTranslationPendingBlockId(hoveredBlock.id)
    void ensureReferenceReaderBlockTranslations({
      reference,
      project,
      blockIds: [hoveredBlock.id]
    })
      .then((translations) => {
        if (String(translations[hoveredBlock.id] || '').trim()) {
          void refreshReaderArtifacts()
        }
      })
      .catch(() => undefined)
      .finally(() => {
        hoverTranslationRequestedRef.current.delete(hoveredBlock.id)
        setHoverTranslationPendingBlockId((current) => (current === hoveredBlock.id ? null : current))
      })
  }, [
    activeTranslationBubbleBlockId,
    blockTranslations,
    floatingTranslationEnabled,
    project,
    readerGenerating,
    reference,
    refreshReaderArtifacts,
    semanticBlockById
  ])

  const activeTranslationBubble = useMemo<ReaderTranslationBubble | null>(() => {
    void stageMeasureVersion

    if (!floatingTranslationEnabled || !activeTranslationBubbleBlockId) {
      return null
    }

    const block = semanticBlockById.get(activeTranslationBubbleBlockId)
    if (!block || !HOVER_TRANSLATABLE_LABELS.has(String(block.label || '').trim())) {
      return null
    }

    const bounds = getRectBounds(block.rects)
    const stageElement = stageRef.current
    if (!bounds || !stageElement) {
      return null
    }

    const pageElement = stageElement.querySelector<HTMLElement>(`[data-pdf-page-number="${block.pageNumber}"]`)
    if (!pageElement) {
      return null
    }

    const pageRect = pageElement.getBoundingClientRect()
    const blockTop = pageRect.top + bounds.top * pageRect.height
    const blockLeft = pageRect.left + bounds.left * pageRect.width
    const blockWidth = bounds.width * pageRect.width
    const blockHeight = bounds.height * pageRect.height
    const viewportWidth = typeof window === 'undefined' ? stageElement.clientWidth || 0 : window.innerWidth
    const viewportHeight = typeof window === 'undefined' ? stageElement.clientHeight || 0 : window.innerHeight
    const bubbleWidth = Math.min(
      translationBubblePrefs.width,
      Math.max(TRANSLATION_BUBBLE_MIN_WIDTH, viewportWidth - 24)
    )
    const bubbleHeight = Math.min(
      translationBubblePrefs.height,
      Math.max(TRANSLATION_BUBBLE_MIN_HEIGHT, viewportHeight - 24)
    )
    const position = chooseTranslationBubblePosition({
      anchorRect: {
        left: blockLeft,
        top: blockTop,
        width: blockWidth,
        height: blockHeight
      },
      bubbleWidth,
      bubbleHeight,
      viewportWidth,
      viewportHeight,
      gap: SUMMARY_CARD_SIDE_GAP_PX,
      edgePadding: 12
    })

    return {
      blockId: block.id,
      text: resolveTranslationBubbleText({
        translation: blockTranslations[block.id],
        pending: hoverTranslationPendingBlockId === block.id,
        readerGenerating
      }),
      bubbleWidth,
      bubbleHeight,
      left: position.left,
      top: position.top,
      pinned: pinnedBlockId === block.id
    }
  }, [
    activeTranslationBubbleBlockId,
    blockTranslations,
    floatingTranslationEnabled,
    hoverTranslationPendingBlockId,
    pinnedBlockId,
    readerGenerating,
    semanticBlockById,
    stageMeasureVersion,
    translationBubblePrefs.height,
    translationBubblePrefs.width
  ])

  const translationBubbleDisplayPosition = useMemo<TranslationBubblePosition | null>(() => {
    if (!activeTranslationBubble) {
      return null
    }

    if (activeTranslationBubble.pinned && pinnedPosition) {
      return pinnedPosition
    }

    if (!activeTranslationBubble.pinned && hoverBubblePosition?.blockId === activeTranslationBubble.blockId) {
      return {
        left: hoverBubblePosition.left,
        top: hoverBubblePosition.top
      }
    }

    return {
      left: activeTranslationBubble.left,
      top: activeTranslationBubble.top
    }
  }, [activeTranslationBubble, hoverBubblePosition, pinnedPosition])

  const clearTranslationSentenceHighlight = useCallback(() => {
    setTranslationSentenceHighlight(null)
  }, [])

  const handleTranslationSentenceEnter = useCallback(
    (sentenceIndex: number, translationSentenceCount: number) => {
      if (!activeTranslationBubble) {
        setTranslationSentenceHighlight(null)
        return
      }

      const block = semanticBlockById.get(activeTranslationBubble.blockId)
      const nextHighlight = block
        ? buildApproximateSemanticSentenceHighlight({
            block,
            hoverSentenceIndex: sentenceIndex,
            translationSentenceCount,
            pageBlocks: semanticBlocks
          })
        : null
      setTranslationSentenceHighlight(nextHighlight)
    },
    [activeTranslationBubble, semanticBlockById, semanticBlocks]
  )

  useEffect(() => {
    translationBubblePositionRef.current = translationBubbleDisplayPosition
  }, [translationBubbleDisplayPosition])

  useEffect(() => {
    if (!activeTranslationBubble) {
      setHoverBubblePosition(null)
      return
    }

    const bubbleElement = translationBubbleRef.current
    if (!bubbleElement) {
      return
    }

    const viewportWidth = typeof window === 'undefined' ? stageRef.current?.clientWidth || 0 : window.innerWidth
    const viewportHeight = typeof window === 'undefined' ? stageRef.current?.clientHeight || 0 : window.innerHeight
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return
    }

    const clamped = clampTranslationBubblePosition({
      left: activeTranslationBubble.pinned
        ? (pinnedPosition?.left ?? activeTranslationBubble.left)
        : activeTranslationBubble.left,
      top: activeTranslationBubble.pinned
        ? (pinnedPosition?.top ?? activeTranslationBubble.top)
        : activeTranslationBubble.top,
      bubbleWidth: bubbleElement.offsetWidth || activeTranslationBubble.bubbleWidth,
      bubbleHeight: bubbleElement.offsetHeight || activeTranslationBubble.bubbleHeight,
      stageWidth: viewportWidth,
      stageHeight: viewportHeight
    })

    if (activeTranslationBubble.pinned) {
      setPinnedPosition((current) =>
        current && current.left === clamped.left && current.top === clamped.top ? current : clamped
      )
      setHoverBubblePosition(null)
      return
    }

    setHoverBubblePosition((current) =>
      current?.blockId === activeTranslationBubble.blockId &&
      current.left === clamped.left &&
      current.top === clamped.top
        ? current
        : { blockId: activeTranslationBubble.blockId, ...clamped }
    )
  }, [
    activeTranslationBubble,
    pinnedPosition,
    stageMetrics.version,
    translationBubblePrefs.height,
    translationBubblePrefs.width
  ])

  useEffect(() => {
    if (!activeTranslationBubble) {
      return
    }

    const frame = window.requestAnimationFrame(() => {
      const bubbleElement = translationBubbleRef.current
      if (!bubbleElement) {
        return
      }
      const { x, y } = hoverPointerPositionRef.current
      if (x <= 0 && y <= 0) {
        return
      }
      const hoveredElement = document.elementFromPoint(x, y)
      if (hoveredElement && bubbleElement.contains(hoveredElement)) {
        clearHoverTimers()
        setHoverBubbleLocked(true)
      }
    })

    return () => {
      window.cancelAnimationFrame(frame)
    }
  }, [activeTranslationBubble, clearHoverTimers])

  useEffect(() => {
    if (!activeTranslationBubble) {
      setTemporarySelectionLock(false)
      return
    }

    const handleSelectionChange = () => {
      const bubbleElement = translationBubbleRef.current
      const selection = window.getSelection()
      if (!bubbleElement || !selection) {
        temporarySelectionLockRef.current = false
        setTemporarySelectionLock(false)
        return
      }

      const hasSelection = selection.rangeCount > 0 && !selection.isCollapsed
      if (!hasSelection) {
        temporarySelectionLockRef.current = false
        setTemporarySelectionLock(false)
        if (activeTranslationBubble.pinned || bubbleDraggingRef.current || bubbleResizingRef.current) {
          return
        }

        const { x, y } = hoverPointerPositionRef.current
        const hoveredElement = x > 0 || y > 0 ? document.elementFromPoint(x, y) : null
        if (!hoveredElement || !bubbleElement.contains(hoveredElement)) {
          setHoverBubbleLocked(false)
          handleHoveredSemanticBlockChange(null)
        }
        return
      }

      const anchorInside = bubbleElement.contains(selection.anchorNode)
      const focusInside = bubbleElement.contains(selection.focusNode)
      const rangeInside = bubbleElement.contains(selection.getRangeAt(0).commonAncestorContainer)
      temporarySelectionLockRef.current = anchorInside || focusInside || rangeInside
      setTemporarySelectionLock(temporarySelectionLockRef.current)
    }

    document.addEventListener('selectionchange', handleSelectionChange)
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange)
    }
  }, [activeTranslationBubble, handleHoveredSemanticBlockChange])
  const studyCards = useMemo<ReaderStudyCard[]>(
    () =>
      studySections.flatMap((section) => [
        {
          id: `${section.id}:overview-card`,
          nodeId: `${section.id}:overview`,
          anchorId: section.anchorId,
          pageNumber: section.pageNumber,
          kind: 'overview' as const,
          title: t('references.viewer.study.overview'),
          markdown: section.overviewMarkdown || section.overviewPlainText,
          previewText: section.overviewPlainText || t('references.viewer.study.overview_placeholder')
        },
        {
          id: `${section.id}:flow-card`,
          nodeId: `${section.id}:flow`,
          anchorId: section.anchorId,
          pageNumber: section.pageNumber,
          kind: 'flow' as const,
          title: t('references.viewer.study.flow'),
          markdown: section.flowMarkdown || section.flowPlainText,
          previewText: section.flowPlainText || t('references.viewer.study.flow_placeholder')
        },
        ...section.keyPoints.map((keyPoint) => ({
          id: keyPoint.id,
          nodeId: keyPoint.id,
          anchorId: section.anchorId,
          pageNumber: section.pageNumber,
          kind: 'key-point' as const,
          title: keyPoint.title,
          markdown: keyPoint.markdown || keyPoint.plainText,
          previewText: keyPoint.plainText || keyPoint.title
        }))
      ]),
    [studySections, t]
  )
  const studyCardById = useMemo(() => new Map(studyCards.map((card) => [card.id, card] as const)), [studyCards])
  const studyCardByNodeId = useMemo(() => new Map(studyCards.map((card) => [card.nodeId, card] as const)), [studyCards])
  const activeStudyDetailCard = useMemo(
    () => (activeStudyCardId ? studyCardById.get(activeStudyCardId) || null : null),
    [activeStudyCardId, studyCardById]
  )
  const toggleOutlinePanel = useCallback(() => {
    setOutlinePanelCollapsed((current) => !current)
  }, [])

  useEffect(() => {
    if (!outlinePanelPersistReadyRef.current) {
      outlinePanelPersistReadyRef.current = true
      return
    }

    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(REFERENCE_OUTLINE_PANEL_COLLAPSED_STORAGE_KEY, outlinePanelCollapsed ? '1' : '0')
      } catch {}
    }, 0)

    return () => {
      window.clearTimeout(timer)
    }
  }, [outlinePanelCollapsed])

  useEffect(() => {
    try {
      window.localStorage.setItem(REFERENCE_OUTLINE_PANEL_WIDTH_STORAGE_KEY, String(outlinePanelWidth))
    } catch {}
  }, [outlinePanelWidth])

  const studyMarkdownContent = useMemo(
    () => String(readerArtifacts?.studyMarkdown || '').trim(),
    [readerArtifacts?.studyMarkdown]
  )
  const activeStudyDetailBlock = useMemo<MainTextMessageBlock | null>(() => {
    if (studyMarkdownViewerOpen) {
      if (!studyMarkdownContent) {
        return null
      }
      return {
        id: `study-markdown:${reference?.id || 'unknown'}`,
        messageId: `study-markdown:${reference?.id || 'unknown'}`,
        type: MessageBlockType.MAIN_TEXT,
        createdAt: '1970-01-01T00:00:00.000Z',
        status: MessageBlockStatus.SUCCESS,
        content: studyMarkdownContent
      }
    }
    if (!activeStudyDetailCard) {
      return null
    }
    return {
      id: `study-detail:${activeStudyDetailCard.id}`,
      messageId: `study-detail:${reference?.id || 'unknown'}`,
      type: MessageBlockType.MAIN_TEXT,
      createdAt: '1970-01-01T00:00:00.000Z',
      status: MessageBlockStatus.SUCCESS,
      content: activeStudyDetailCard.markdown
    }
  }, [activeStudyDetailCard, reference?.id, studyMarkdownContent, studyMarkdownViewerOpen])

  useEffect(() => {
    const nextSize = clampStudyDrawerSize(studyDrawerWidth, studyDrawerPlacement)
    if (nextSize !== studyDrawerWidth) {
      setStudyDrawerWidth(nextSize)
      return
    }

    studyDrawerWidthRef.current = nextSize
    try {
      window.localStorage.setItem(REFERENCE_STUDY_DRAWER_WIDTH_STORAGE_KEY, String(nextSize))
    } catch {}
  }, [studyDrawerPlacement, studyDrawerWidth])

  useEffect(() => {
    try {
      window.localStorage.setItem(REFERENCE_STUDY_DRAWER_PLACEMENT_STORAGE_KEY, studyDrawerPlacement)
    } catch {}
  }, [studyDrawerPlacement])

  useEffect(() => {
    const nextWidth = clampReadingNoteDrawerSize(readingNoteDrawerWidth, readingNoteDrawerPlacement)
    if (nextWidth !== readingNoteDrawerWidth) {
      setReadingNoteDrawerWidth(nextWidth)
      return
    }

    readingNoteDrawerWidthRef.current = nextWidth
    try {
      window.localStorage.setItem(REFERENCE_READING_NOTE_DRAWER_WIDTH_STORAGE_KEY, String(nextWidth))
    } catch {}
  }, [readingNoteDrawerPlacement, readingNoteDrawerWidth])

  useEffect(() => {
    const workspaceElement = workspaceRef.current
    if (!workspaceElement) {
      return
    }

    const syncAssistantPanelWidth = (nextContainerWidth: number) => {
      if (!Number.isFinite(nextContainerWidth) || nextContainerWidth <= 0) {
        return
      }

      const previousContainerWidth = workspaceWidthRef.current
      workspaceWidthRef.current = nextContainerWidth
      setAssistantPanelWidth((currentWidth) => {
        if (previousContainerWidth <= 0) {
          return clampAssistantPanelWidth(currentWidth, nextContainerWidth)
        }

        const scaledWidth = (currentWidth / previousContainerWidth) * nextContainerWidth
        return clampAssistantPanelWidth(scaledWidth, nextContainerWidth)
      })
    }

    syncAssistantPanelWidth(workspaceElement.clientWidth || 0)

    if (typeof ResizeObserver !== 'undefined') {
      const resizeObserver = new ResizeObserver((entries) => {
        const nextContainerWidth = entries[0]?.contentRect.width || workspaceElement.clientWidth || 0
        syncAssistantPanelWidth(nextContainerWidth)
      })
      resizeObserver.observe(workspaceElement)
      return () => {
        resizeObserver.disconnect()
      }
    }

    const handleWindowResize = () => {
      syncAssistantPanelWidth(workspaceElement.clientWidth || 0)
    }

    window.addEventListener('resize', handleWindowResize)
    return () => {
      window.removeEventListener('resize', handleWindowResize)
    }
  }, [])

  const handleReaderSplitterResize = useCallback((sizes: number[]) => {
    const nextAssistantWidth = sizes[1]
    if (!Number.isFinite(nextAssistantWidth)) {
      return
    }

    const containerWidth = workspaceWidthRef.current || workspaceRef.current?.clientWidth || 0
    setAssistantPanelWidth(clampAssistantPanelWidth(nextAssistantWidth, containerWidth))
  }, [])

  const handleOutlineSplitterResize = useCallback((sizes: number[]) => {
    const nextOutlineWidth = sizes[0]
    if (!Number.isFinite(nextOutlineWidth)) {
      return
    }
    setOutlinePanelWidth(clampOutlinePanelWidth(nextOutlineWidth))
  }, [])

  useEffect(() => {
    if (!studyCards.some((card) => card.id === activeStudyCardId)) {
      setActiveStudyCardId(null)
    }
  }, [activeStudyCardId, studyCards])

  const focusAnchor = useCallback(
    (anchorId: string, behavior: ScrollBehavior = 'smooth') => {
      const paragraph = paragraphByAnchor.get(anchorId)
      setActiveAnchorId(anchorId)
      if (!paragraph) {
        return
      }

      const navigationTarget = buildPdfNavigationTarget({
        paragraph,
        clusterRect: primaryClusterByAnchor.get(anchorId)?.bounds || paragraph.rects[0],
        behavior
      })
      if (navigationTarget) {
        setPdfNavigationTarget(navigationTarget)
        setPdfNavigationToken((current) => current + 1)
      }

      window.setTimeout(scheduleOverlayMeasure, 220)
    },
    [paragraphByAnchor, primaryClusterByAnchor, scheduleOverlayMeasure]
  )

  const handleToggleOutlineNode = useCallback((nodeId: string) => {
    setCollapsedOutlineIds((current) =>
      current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId]
    )
  }, [])

  const createParagraphContextRef = useCallback(
    (paragraph: ReferenceReaderParagraph, sourceType: 'summary' | 'paragraph', label?: string, excerpt?: string) => {
      if (!reference?.id) {
        return null
      }

      return buildReferenceReaderContextRef({
        referenceId: reference.id,
        anchorId: paragraph.anchorId,
        pageNumber: paragraph.pageNumber,
        label: label || paragraph.sectionTitle || paragraph.labelDisplayName,
        excerpt: excerpt || paragraph.text,
        sourceType
      })
    },
    [reference?.id]
  )

  const createOutlineContextRef = useCallback(
    (node: ReferenceReaderOutlineNode) => {
      if (!reference?.id) {
        return null
      }

      const paragraph = paragraphByAnchor.get(node.anchorId)
      return buildReferenceReaderContextRef({
        referenceId: reference.id,
        anchorId: node.anchorId,
        pageNumber: paragraph?.pageNumber || node.pageNumber,
        label: node.title,
        excerpt: paragraph?.text || paragraph?.summary || node.title,
        sourceType: 'outline'
      })
    },
    [paragraphByAnchor, reference?.id]
  )

  const addContextRefToChat = useCallback(
    (contextRef: ReferenceReaderContextRef | null, options?: { silent?: boolean }) => {
      if (!contextRef) {
        return
      }
      chatPanelRef.current?.addExternalContextRef(contextRef)
      if (!options?.silent) {
        messageApi.success(t('references.viewer.context.added_to_chat'))
      }
    },
    [messageApi, t]
  )
  const addContextRefsToChat = useCallback(
    (contextRefs: Array<ReferenceReaderContextRef | null>, options?: { silent?: boolean }) => {
      const validContextRefs = contextRefs.filter(Boolean) as ReferenceReaderContextRef[]
      if (!validContextRefs.length) {
        return
      }
      validContextRefs.forEach((contextRef) => {
        chatPanelRef.current?.addExternalContextRef(contextRef)
      })
      if (!options?.silent) {
        messageApi.success(
          validContextRefs.length > 1
            ? t('references.viewer.context.added_blocks_to_chat', { count: validContextRefs.length })
            : t('references.viewer.context.added_to_chat')
        )
      }
    },
    [messageApi, t]
  )

  const navigateToReadingNoteBlock = useCallback(
    (link: ReadingNoteBlockLink) => {
      const firstRect = link.rects[0]
      if (!firstRect) {
        return
      }

      setPdfNavigationTarget({
        pageNumber: link.pageNumber,
        relativeX: Math.min(Math.max(firstRect.left + firstRect.width / 2, 0), 1),
        relativeY: Math.min(Math.max(firstRect.top + firstRect.height / 2, 0), 1),
        alignX: 50,
        alignY: 28,
        behavior: 'smooth',
        highlightBlockIds: [link.blockId],
        highlightMode: 'navigation'
      })
      setPdfNavigationToken((current) => current + 1)
      if (link.anchorId) {
        setActiveAnchorId(link.anchorId)
      }
      setActiveSemanticBlockId(null)
      setSelectedSemanticBlockIds([])
      setNavigatedSemanticBlockIds([link.blockId])
      window.setTimeout(scheduleOverlayMeasure, 220)
    },
    [scheduleOverlayMeasure]
  )

  const handleOpenReadingNote = useCallback(
    (note: ReadingNote) => {
      setReaderSideMode('notes')
      setStudyMarkdownViewerOpen(false)
      setActiveStudyCardId(null)
      setActiveReadingNoteId(note.id)
      const links = parseReadingNoteBlockLinks(note)
      const firstLink = links[0]
      if (firstLink) {
        navigateToReadingNoteBlock(firstLink)
      }
    },
    [navigateToReadingNoteBlock]
  )

  const handleReadingNoteMarkdownChange = useCallback(
    (markdown: string, affineSnapshotJson: string) => {
      const noteId = activeReadingNoteId
      if (!noteId) {
        return
      }

      if (readingNoteSaveTimerRef.current != null) {
        window.clearTimeout(readingNoteSaveTimerRef.current)
      }
      readingNoteSaveTimerRef.current = window.setTimeout(() => {
        readingNoteSaveTimerRef.current = null
        void ReadingNotesService.update(noteId, {
          markdown,
          affineSnapshotJson,
          source: 'user'
        }).catch((error) => {
          messageApi.error(error instanceof Error ? error.message : t('references.viewer.note.save_failed'))
        })
      }, 500)
    },
    [activeReadingNoteId, messageApi, t]
  )

  const handleUpdateReadingNoteBadge = useCallback(
    async (noteId: string, patch: PdfReadingNoteBadgePatch) => {
      try {
        const updated = await ReadingNotesService.update(noteId, { badge: patch })
        if (!updated) {
          messageApi.warning(t('references.viewer.note.not_exist'))
        }
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : t('references.viewer.note.update_badge_failed'))
      }
    },
    [messageApi, t]
  )

  const handleUpdateActiveReadingNoteBadge = useCallback(
    (patch: PdfReadingNoteBadgePatch) => {
      if (!activeReadingNote) {
        return
      }
      void handleUpdateReadingNoteBadge(activeReadingNote.id, patch)
    },
    [activeReadingNote, handleUpdateReadingNoteBadge]
  )

  const handleOpenReadingNoteWindow = useCallback(() => {
    if (!activeReadingNote?.id) {
      return
    }
    void window.api.readingNote
      ?.openWindow({
        noteId: activeReadingNote.id,
        projectId,
        referenceId: reference?.id
      })
      .then(() => {
        setActiveReadingNoteId(null)
      })
      .catch((error) => {
        messageApi.error(error instanceof Error ? error.message : t('references.viewer.note.open_window_failed'))
      })
  }, [activeReadingNote?.id, messageApi, projectId, reference?.id, t])

  const renderReadingNoteBadgeEditor = useCallback(
    (badge: ReadingNoteBadgeConfig | null) => {
      if (!badge) {
        return null
      }

      return (
        <ReadingNoteBadgeEditor>
          <ReadingNoteBadgeEditorRow>
            <TextAa size={14} />
            <Input
              size="small"
              value={badge.title}
              placeholder={t('references.viewer.note.badge_title_placeholder')}
              onChange={(event) => handleUpdateActiveReadingNoteBadge({ title: event.target.value })}
            />
          </ReadingNoteBadgeEditorRow>
          <ReadingNoteBadgeEditorRow>
            <Palette size={14} />
            <BadgeColorGrid>
              {['#2f8f46', '#2563eb', '#7c3aed', '#f97316', '#dc2626', '#475569'].map((color) => (
                <BadgeColorButton
                  key={color}
                  type="button"
                  title={color}
                  data-active={badge.color === color ? 'true' : undefined}
                  style={{ background: color }}
                  onClick={() => handleUpdateActiveReadingNoteBadge({ color })}
                />
              ))}
            </BadgeColorGrid>
          </ReadingNoteBadgeEditorRow>
          <ReadingNoteBadgeEditorRow>
            <span>{t('references.viewer.note.badge_icon')}</span>
            <Select
              size="small"
              value={badge.icon}
              style={{ minWidth: 128 }}
              onChange={(icon) => handleUpdateActiveReadingNoteBadge({ icon })}
              options={[
                { label: t('references.viewer.note.icon_comment'), value: 'comment' },
                { label: t('references.viewer.note.icon_note'), value: 'note' },
                { label: t('references.viewer.note.icon_bookmark'), value: 'bookmark' },
                { label: t('references.viewer.note.icon_star'), value: 'star' },
                { label: t('references.viewer.note.icon_question'), value: 'question' },
                { label: t('references.viewer.note.icon_idea'), value: 'idea' },
                { label: t('references.viewer.note.icon_flag'), value: 'flag' }
              ]}
            />
          </ReadingNoteBadgeEditorRow>
          <ReadingNoteBadgeEditorRow>
            <span>{t('references.viewer.note.badge_size')}</span>
            <Segmented
              size="small"
              value={badge.size}
              onChange={(size) => handleUpdateActiveReadingNoteBadge({ size: size as ReadingNoteBadgeConfig['size'] })}
              options={[
                { label: t('references.viewer.note.size_small'), value: 'small' },
                { label: t('references.viewer.note.size_medium'), value: 'medium' },
                { label: t('references.viewer.note.size_large'), value: 'large' }
              ]}
            />
          </ReadingNoteBadgeEditorRow>
          <ReadingNoteBadgeEditorRow>
            <span>{t('references.viewer.note.show_title')}</span>
            <Switch
              size="small"
              checked={badge.showTitle}
              onChange={(showTitle) => handleUpdateActiveReadingNoteBadge({ showTitle })}
            />
          </ReadingNoteBadgeEditorRow>
          <ReadingNoteBadgeEditorRow>
            <span>{t('references.viewer.placement.label')}</span>
            <Segmented
              size="small"
              value={badge.panelPlacement || readingNoteDrawerPlacement}
              onChange={(panelPlacement) =>
                handleUpdateActiveReadingNoteBadge({
                  panelPlacement: normalizeDrawerPlacement(panelPlacement)
                })
              }
              options={[
                { label: t('references.viewer.placement.left'), value: 'left' },
                { label: t('references.viewer.placement.right'), value: 'right' },
                { label: t('references.viewer.placement.top'), value: 'top' },
                { label: t('references.viewer.placement.bottom'), value: 'bottom' }
              ]}
            />
          </ReadingNoteBadgeEditorRow>
        </ReadingNoteBadgeEditor>
      )
    },
    [handleUpdateActiveReadingNoteBadge, readingNoteDrawerPlacement, t]
  )

  const renderReadingNoteDrawerTitle = useCallback(() => {
    if (!activeReadingNote) {
      return t('references.viewer.reading_note.default_title')
    }
    return (
      <ReadingNoteDrawerTitle>
        <ReadingNoteDrawerTitleText>
          <strong>{activeReadingNote.title}</strong>
        </ReadingNoteDrawerTitleText>
        <ReadingNoteDrawerActions>
          <DrawerPlacementControl>
            <span>{t('references.viewer.placement.label')}</span>
            <Segmented
              size="small"
              value={readingNoteDrawerPlacement}
              onChange={(panelPlacement) =>
                handleUpdateActiveReadingNoteBadge({
                  panelPlacement: normalizeDrawerPlacement(panelPlacement)
                })
              }
              options={[
                { label: t('references.viewer.placement.left'), value: 'left' },
                { label: t('references.viewer.placement.right'), value: 'right' },
                { label: t('references.viewer.placement.top'), value: 'top' },
                { label: t('references.viewer.placement.bottom'), value: 'bottom' }
              ]}
            />
          </DrawerPlacementControl>
          <Popover
            trigger="click"
            placement="bottomRight"
            content={renderReadingNoteBadgeEditor(activeReadingNoteBadge)}
            arrow={false}>
            <Button size="small" icon={<Palette size={14} />}>
              {t('references.viewer.note.badge_button')}
            </Button>
          </Popover>
          <Tooltip title={t('references.viewer.note.open_window_tooltip')}>
            <Button size="small" icon={<ArrowSquareOut size={14} />} onClick={handleOpenReadingNoteWindow} />
          </Tooltip>
        </ReadingNoteDrawerActions>
      </ReadingNoteDrawerTitle>
    )
  }, [
    activeReadingNote,
    activeReadingNoteBadge,
    handleOpenReadingNoteWindow,
    handleUpdateActiveReadingNoteBadge,
    readingNoteDrawerPlacement,
    renderReadingNoteBadgeEditor,
    t
  ])

  const renderStudyDrawerTitle = useCallback(() => {
    const title = studyMarkdownViewerOpen
      ? t('references.viewer.study.markdown_title')
      : activeStudyDetailCard
        ? `${activeStudyDetailCard.title} · P${activeStudyDetailCard.pageNumber}`
        : t('references.viewer.study.detail_title')

    return (
      <ReadingNoteDrawerTitle>
        <ReadingNoteDrawerTitleText>
          <strong>{title}</strong>
        </ReadingNoteDrawerTitleText>
        <ReadingNoteDrawerActions>
          <DrawerPlacementControl>
            <span>{t('references.viewer.placement.label')}</span>
            <Segmented
              size="small"
              value={studyDrawerPlacement}
              onChange={(placement) => setStudyDrawerPlacement(normalizeDrawerPlacement(placement))}
              options={[
                { label: t('references.viewer.placement.left'), value: 'left' },
                { label: t('references.viewer.placement.right'), value: 'right' },
                { label: t('references.viewer.placement.top'), value: 'top' },
                { label: t('references.viewer.placement.bottom'), value: 'bottom' }
              ]}
            />
          </DrawerPlacementControl>
        </ReadingNoteDrawerActions>
      </ReadingNoteDrawerTitle>
    )
  }, [activeStudyDetailCard, studyDrawerPlacement, studyMarkdownViewerOpen, t])

  const handleDeleteReadingNote = useCallback(
    async (noteId: string) => {
      const ok = await ReadingNotesService.delete(noteId)
      if (ok) {
        if (activeReadingNoteId === noteId) {
          setActiveReadingNoteId(null)
        }
        messageApi.success(t('references.viewer.note.deleted'))
      }
    },
    [activeReadingNoteId, messageApi, t]
  )

  const confirmDeleteReadingNote = useCallback(
    (noteId: string, title?: string) => {
      modal.confirm({
        title: t('references.viewer.note.delete_confirm_title'),
        content: t('references.viewer.note.delete_confirm_content', {
          title: title || t('references.viewer.note.delete_default_title')
        }),
        okText: t('references.viewer.note.delete'),
        cancelText: t('references.viewer.note.cancel'),
        okButtonProps: { danger: true },
        onOk: () => handleDeleteReadingNote(noteId)
      })
    },
    [handleDeleteReadingNote, modal, t]
  )

  const handleAddReadingNoteSelectionToChat = useCallback(
    (text: string) => {
      const selectedText = String(text || '').trim()
      if (!selectedText) {
        return
      }

      const firstLink = activeReadingNoteBlockLinks[0]
      if (activeReadingNote && firstLink?.anchorId) {
        addContextRefToChat(
          buildReferenceReaderContextRef({
            referenceId: firstLink.referenceId,
            anchorId: firstLink.anchorId,
            pageNumber: firstLink.pageNumber,
            label: t('references.viewer.context.fragment_label', { title: activeReadingNote.title }),
            excerpt: selectedText,
            sourceType: 'summary',
            keySuffix: `note-selection:${hashSelectionText(selectedText)}`,
            blockId: firstLink.blockId,
            rects: firstLink.rects,
            mergedBounds: buildMergedSelectionBounds(firstLink.rects)
          })
        )
        return
      }

      chatPanelRef.current?.appendToInput(t('references.viewer.note.fragment_input_prefix', { text: selectedText }))
      messageApi.success(t('references.viewer.note.added_to_chat_input'))
    },
    [activeReadingNote, activeReadingNoteBlockLinks, addContextRefToChat, messageApi, t]
  )

  const handleStudyDrawerContextMenu = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    const selection = window.getSelection()
    const selectedText = String(selection?.toString() || '').trim()
    if (!selectedText) {
      setStudySelectionMenu(null)
      return
    }

    event.preventDefault()
    setStudySelectionMenu({ text: selectedText, x: event.clientX, y: event.clientY })
  }, [])

  const handleStudyDrawerMouseUp = useCallback(() => {
    const selection = window.getSelection()
    const selectedText = String(selection?.toString() || '').trim()
    if (!selectedText) {
      return
    }
    const range = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
    if (!range) {
      return
    }

    setStudySelectionMenu({
      text: selectedText,
      x: Math.max(range.left, 12),
      y: Math.max(range.bottom + 6, 12)
    })
  }, [])

  const handleStudyDrawerResizeStart = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const startX = event.clientX
      const startY = event.clientY
      const initialSize = studyDrawerWidthRef.current
      studyDrawerResizingRef.current = true

      const onMouseMove = (moveEvent: MouseEvent) => {
        const delta =
          studyDrawerPlacement === 'left'
            ? moveEvent.clientX - startX
            : studyDrawerPlacement === 'right'
              ? startX - moveEvent.clientX
              : studyDrawerPlacement === 'top'
                ? moveEvent.clientY - startY
                : startY - moveEvent.clientY
        setStudyDrawerWidth(clampStudyDrawerSize(initialSize + delta, studyDrawerPlacement))
      }

      const onMouseUp = () => {
        studyDrawerResizingRef.current = false
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
      }

      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [studyDrawerPlacement]
  )

  const handleReadingNoteDrawerResizeStart = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const startX = event.clientX
      const startY = event.clientY
      const initialSize = readingNoteDrawerWidthRef.current
      readingNoteDrawerResizingRef.current = true

      const onMouseMove = (moveEvent: MouseEvent) => {
        const delta =
          readingNoteDrawerPlacement === 'left'
            ? moveEvent.clientX - startX
            : readingNoteDrawerPlacement === 'right'
              ? startX - moveEvent.clientX
              : readingNoteDrawerPlacement === 'top'
                ? moveEvent.clientY - startY
                : startY - moveEvent.clientY
        setReadingNoteDrawerWidth(clampReadingNoteDrawerSize(initialSize + delta, readingNoteDrawerPlacement))
      }

      const onMouseUp = () => {
        readingNoteDrawerResizingRef.current = false
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', onMouseUp)
      }

      window.addEventListener('mousemove', onMouseMove)
      window.addEventListener('mouseup', onMouseUp)
    },
    [readingNoteDrawerPlacement]
  )

  const lockTranslationBubbleForManualControl = useCallback(() => {
    clearHoverTimers()
    hoverBubbleLockedRef.current = true
    setHoverBubbleLocked(true)
    if (activeTranslationBubble?.blockId) {
      pinnedBlockIdRef.current = activeTranslationBubble.blockId
      setPinnedBlockId(activeTranslationBubble.blockId)
      if (translationBubbleDisplayPosition) {
        setPinnedPosition(translationBubbleDisplayPosition)
      }
    }
  }, [activeTranslationBubble?.blockId, clearHoverTimers, translationBubbleDisplayPosition])

  const updateTranslationBubblePrefs = useCallback(
    (updater: (current: TranslationBubblePreferences) => TranslationBubblePreferences) => {
      lockTranslationBubbleForManualControl()
      setTranslationBubblePrefs((current) => clampTranslationBubblePreferences(updater(current)))
    },
    [lockTranslationBubbleForManualControl]
  )

  const decreaseTranslationFontSize = useCallback(() => {
    updateTranslationBubblePrefs((current) => ({ ...current, fontSize: current.fontSize - 1 }))
  }, [updateTranslationBubblePrefs])

  const increaseTranslationFontSize = useCallback(() => {
    updateTranslationBubblePrefs((current) => ({ ...current, fontSize: current.fontSize + 1 }))
  }, [updateTranslationBubblePrefs])

  const resetTranslationBubblePrefs = useCallback(() => {
    updateTranslationBubblePrefs(() => clampTranslationBubblePreferences(null))
  }, [updateTranslationBubblePrefs])

  const clearSemanticNavigationHighlight = useCallback(() => {
    setNavigatedSemanticBlockIds([])
    setPdfNavigationTarget((current) => {
      if (!current?.highlightBlockIds?.length) {
        return current
      }
      return { ...current, highlightBlockIds: [] }
    })
  }, [])

  const clearSemanticSelection = useCallback(() => {
    selectedSemanticBlockIdsRef.current = []
    setSelectedSemanticBlockIds([])
    setActiveSemanticBlockId(null)
    clearSemanticNavigationHighlight()
    setHoveredSemanticBlockId(null)
  }, [clearSemanticNavigationHighlight])
  const dismissMultiSelectHint = useCallback(() => {
    setShowMultiSelectHint(false)
    try {
      window.localStorage.setItem(REFERENCE_MULTISELECT_HINT_STORAGE_KEY, '1')
    } catch {
      return
    }
  }, [])
  const sendPromptToAssistant = useCallback(
    async (
      prompt: string,
      options?: {
        includeCurrentContext?: boolean
        internalSystemPrompt?: string
        selectedSkills?: (typeof READER_JOB_SELECTED_SKILL)[]
        assistantTextMode?: 'full' | 'tools_only'
      }
    ) => {
      const normalized = String(prompt || '').trim()
      if (!normalized) {
        return
      }
      const chatPanel = chatPanelRef.current
      if (!chatPanel) {
        messageApi.warning(t('references.viewer.assistant.not_ready'))
        return
      }

      await chatPanel.sendText(normalized, {
        includeCurrentContext: options?.includeCurrentContext ?? false,
        internalSystemPrompt: options?.internalSystemPrompt,
        selectedSkills: options?.selectedSkills,
        assistantTextMode: options?.assistantTextMode
      })
    },
    [messageApi, t]
  )

  const runVisibleReferenceAssistantTask = useCallback(
    async (params: {
      userContent: string
      promptContent?: string
      includeCurrentContext?: boolean
      selectedSkills?: (typeof READER_JOB_SELECTED_SKILL)[]
      assistantTextMode?: 'full' | 'tools_only'
    }) => {
      const visiblePrompt = String(params.userContent || params.promptContent || '').trim()
      const internalPrompt = String(params.promptContent || '').trim()
      if (!visiblePrompt) {
        return
      }
      await sendPromptToAssistant(visiblePrompt, {
        includeCurrentContext: params.includeCurrentContext,
        internalSystemPrompt: internalPrompt && internalPrompt !== visiblePrompt ? internalPrompt : undefined,
        selectedSkills: params.selectedSkills,
        assistantTextMode: params.assistantTextMode
      })
    },
    [sendPromptToAssistant]
  )

  const handleAddStudySelectionToChat = useCallback(() => {
    const selectedText = String(studySelectionMenu?.text || '').trim()
    if (!selectedText) {
      return
    }

    if (activeStudyDetailCard && reference?.id) {
      addContextRefToChat(
        buildReferenceReaderContextRef({
          referenceId: reference.id,
          anchorId: activeStudyDetailCard.anchorId,
          pageNumber: activeStudyDetailCard.pageNumber,
          label: t('references.viewer.context.fragment_label', { title: activeStudyDetailCard.title }),
          excerpt: selectedText,
          sourceType: 'summary',
          keySuffix: `selection:${hashSelectionText(selectedText)}`
        })
      )
    } else {
      chatPanelRef.current?.appendToInput(
        t('references.viewer.selection.fragment_input_prefix', { text: selectedText })
      )
      messageApi.success(t('references.viewer.note.added_to_chat_input'))
    }
    setStudySelectionMenu(null)
  }, [activeStudyDetailCard, addContextRefToChat, messageApi, reference?.id, studySelectionMenu?.text, t])

  const handleInterpretStudySelection = useCallback(async () => {
    const selectedText = String(studySelectionMenu?.text || '').trim()
    if (!selectedText) {
      return
    }

    if (activeStudyDetailCard && reference?.id) {
      addContextRefToChat(
        buildReferenceReaderContextRef({
          referenceId: reference.id,
          anchorId: activeStudyDetailCard.anchorId,
          pageNumber: activeStudyDetailCard.pageNumber,
          label: t('references.viewer.context.fragment_label', { title: activeStudyDetailCard.title }),
          excerpt: selectedText,
          sourceType: 'summary',
          keySuffix: `selection-interpret:${hashSelectionText(selectedText)}`
        }),
        { silent: true }
      )
    }

    await runVisibleReferenceAssistantTask({
      userContent: '请解读我在 AI 精读详情里选中的片段。',
      promptContent: ['请解读我选中的 AI 精读片段。', `片段内容：${selectedText}`].join('\n\n'),
      includeCurrentContext: true
    })
    setStudySelectionMenu(null)
  }, [
    activeStudyDetailCard,
    addContextRefToChat,
    reference?.id,
    runVisibleReferenceAssistantTask,
    studySelectionMenu?.text,
    t
  ])

  const buildReaderGenerationPrompt = useCallback(
    (mode: 'initial' | 'continue' = 'initial') => {
      return buildReferenceReaderTaskPrompt({ refId: reference?.id, title: reference?.title, mode })
    },
    [reference?.id, reference?.title]
  )

  const startReaderGeneration = useCallback(async () => {
    if (!reference || !project?.dataPath || !canGenerateReader || readerBusy) {
      return
    }

    setReaderLaunchPending(true)
    try {
      lastAssistantTurnRef.current = null
      translationAbortRef.current = { aborted: false, controller: new AbortController() }
      setTranslationGenerating(true)
      void ensureReferenceReaderAllTranslations({
        reference,
        project,
        abortSignal: translationAbortRef.current
      })
        .catch((error) => {
          messageApi.warning(error instanceof Error ? error.message : t('references.viewer.translation.start_failed'))
        })
        .finally(() => {
          setTranslationGenerating(false)
          void refreshReaderArtifacts()
        })

      const latestReference = (await db.references.get(reference.id)) || reference
      const latestArtifacts =
        (await loadReferenceReaderArtifacts(latestReference, project)) ||
        (await ensureReferenceReaderArtifacts({ reference: latestReference, project }))

      if (latestArtifacts.studyStatus === 'completed') {
        await refreshReaderArtifacts()
        return
      }

      const promptMode = (latestArtifacts.studySections?.length || 0) > 0 ? 'continue' : 'initial'
      const previousStudySectionCount = latestArtifacts.studySections?.length || 0

      lastAssistantTurnRef.current = null
      await runVisibleReferenceAssistantTask({
        userContent: '请使用 references_reader_* 工具为当前文献渐进写回 AI 精读结果，不要把 Markdown 输出到聊天中。',
        promptContent: buildReaderGenerationPrompt(promptMode),
        includeCurrentContext: true,
        selectedSkills: [READER_JOB_SELECTED_SKILL],
        assistantTextMode: 'tools_only'
      })

      const settledTurn = lastAssistantTurnRef.current as {
        content: string
        interrupted: boolean
        sessionId: string
      } | null
      const refreshedReference = (await db.references.get(reference.id)) || latestReference
      const refreshedArtifacts =
        (await loadReferenceReaderArtifacts(refreshedReference, project)) ||
        (await ensureReferenceReaderArtifacts({ reference: refreshedReference, project }))

      await refreshReaderArtifacts()

      if (settledTurn?.interrupted) {
        return
      }

      if (settledTurn?.content && /未被解析成有效章节|未完成写回/.test(settledTurn.content)) {
        messageApi.warning(t('references.viewer.study.parse_failed_warning'))
        return
      }

      if (refreshedArtifacts.studyStatus !== 'completed') {
        const nextStudySectionCount = refreshedArtifacts.studySections?.length || 0
        if (nextStudySectionCount <= previousStudySectionCount) {
          messageApi.warning(t('references.viewer.study.no_progress_warning'))
        }
      }
    } catch (error) {
      messageApi.error(error instanceof Error ? error.message : t('references.viewer.study.start_failed'))
    } finally {
      setReaderLaunchPending(false)
    }
  }, [
    canGenerateReader,
    buildReaderGenerationPrompt,
    refreshReaderArtifacts,
    messageApi,
    project,
    readerBusy,
    reference,
    runVisibleReferenceAssistantTask,
    t
  ])

  const resolveSelectionAnchorId = useCallback(
    (payload: PdfPreviewSelectionPayload): string | null => {
      const candidates = readerParagraphs.filter((paragraph) => paragraph.pageNumber === payload.pageNumber)
      let bestAnchorId: string | null = activeAnchorId
      let bestScore = -1
      candidates.forEach((paragraph) => {
        let overlapScore = 0
        paragraph.rects.forEach((paragraphRect) => {
          payload.rects.forEach((selectionRect) => {
            const overlapWidth = Math.max(
              0,
              Math.min(paragraphRect.left + paragraphRect.width, selectionRect.left + selectionRect.width) -
                Math.max(paragraphRect.left, selectionRect.left)
            )
            const overlapHeight = Math.max(
              0,
              Math.min(paragraphRect.top + paragraphRect.height, selectionRect.top + selectionRect.height) -
                Math.max(paragraphRect.top, selectionRect.top)
            )
            overlapScore += overlapWidth * overlapHeight
          })
        })
        if (overlapScore > bestScore) {
          bestScore = overlapScore
          bestAnchorId = paragraph.anchorId
        }
      })
      return bestAnchorId
    },
    [activeAnchorId, readerParagraphs]
  )

  const getSemanticActionBlocks = useCallback(
    (block: PdfSemanticBlockRecord) => {
      if (selectedSemanticBlockIds.length <= 1) {
        return [block]
      }
      const selectedBlocks = selectedSemanticBlockIds
        .map((blockId) => semanticBlockById.get(blockId) || null)
        .filter(Boolean) as PdfSemanticBlockRecord[]
      if (!selectedBlocks.length) {
        return [block]
      }
      return selectedBlocks.some((item) => item.id === block.id) ? selectedBlocks : [block]
    },
    [selectedSemanticBlockIds, semanticBlockById]
  )

  const buildSemanticBlockContextRef = useCallback(
    (block: PdfSemanticBlockInterpretationRecord) => {
      if (!reference?.id) {
        return null
      }
      const anchorId = String(block.anchorId || '').trim() || resolveSemanticBlockAnchorId(block)
      if (!anchorId) {
        return null
      }
      const paragraph = paragraphByAnchor.get(anchorId)
      const locator = buildSemanticBlockLocatorPayload({ ...block, anchorId })
      return buildReferenceReaderContextRef({
        referenceId: reference.id,
        anchorId,
        pageNumber: paragraph?.pageNumber || block.pageNumber,
        label: paragraph?.sectionTitle || block.labelDisplayName || t('references.viewer.block.default_label'),
        excerpt:
          buildSemanticBlockContextExcerpt({ ...block, anchorId }) ||
          resolveSemanticBlockContent(block) ||
          paragraph?.text ||
          block.labelDisplayName,
        sourceType: 'paragraph',
        keySuffix: block.id,
        sourceInputPath: block.sourceInputPath,
        sourceLine: block.sourceLine,
        blockId: block.id,
        rects: locator.rects,
        mergedBounds: locator.mergedBounds
      })
    },
    [paragraphByAnchor, reference?.id, resolveSemanticBlockAnchorId, t]
  )

  const buildSelectionContextRef = useCallback(
    (payload: PdfPreviewSelectionPayload, context: PdfSelectionInterpretationContext | null | undefined) => {
      if (!reference?.id) {
        return null
      }

      const anchorId = String(context?.anchorId || '').trim()
      if (!anchorId) {
        return null
      }

      const paragraph = paragraphByAnchor.get(anchorId)
      return buildReferenceReaderContextRef({
        referenceId: reference.id,
        anchorId,
        pageNumber: paragraph?.pageNumber || payload.pageNumber,
        label: paragraph?.sectionTitle || t('references.viewer.selection.default_label'),
        excerpt: buildSelectionContextExcerpt(payload, context),
        sourceType: 'paragraph',
        keySuffix: `selection:${hashSelectionText(String(payload.text || '').trim())}`,
        sourceInputPath: context?.sourceInputPath,
        sourceLine: context?.sourceLine,
        rects: payload.rects,
        mergedBounds: context?.mergedBounds || buildMergedSelectionBounds(payload.rects)
      })
    },
    [paragraphByAnchor, reference?.id, t]
  )

  const buildReadingNoteBlockLinks = useCallback(
    (blocks: PdfSemanticBlockRecord[]): ReadingNoteBlockLink[] => {
      if (!reference?.id) {
        return []
      }

      return blocks
        .map((block) => {
          const anchorId = resolveSemanticBlockAnchorId(block)
          const paragraph = anchorId ? paragraphByAnchor.get(anchorId) : null
          const locator = buildSemanticBlockLocatorPayload({ ...block, anchorId })
          const text =
            resolveSemanticBlockContent(block) ||
            String(paragraph?.text || paragraph?.summary || block.labelDisplayName || '').trim()

          return {
            referenceId: reference.id,
            blockId: block.id,
            pageNumber: block.pageNumber,
            rects: locator.rects.length > 0 ? locator.rects : block.rects,
            text,
            sectionTitle: paragraph?.sectionTitle || block.labelDisplayName || undefined,
            anchorId: anchorId || undefined
          }
        })
        .filter((link) => link.rects.length > 0 || link.text.trim())
    },
    [paragraphByAnchor, reference?.id, resolveSemanticBlockAnchorId]
  )

  const buildSelectionReadingNoteBlockLinks = useCallback(
    (payload: PdfPreviewSelectionPayload, context: PdfSelectionInterpretationContext): ReadingNoteBlockLink[] => {
      if (!reference?.id) {
        return []
      }

      const selectedText = String(payload.text || '').trim()
      const anchorId = String(context.anchorId || '').trim()
      const paragraph = anchorId ? paragraphByAnchor.get(anchorId) : null
      const blockId = anchorId || `selection:${hashSelectionText(selectedText)}`
      const rects = Array.isArray(payload.rects) ? payload.rects : []
      if (!blockId && !selectedText && rects.length === 0) {
        return []
      }

      return [
        {
          referenceId: reference.id,
          blockId,
          pageNumber: payload.pageNumber,
          rects,
          text: selectedText,
          sectionTitle: paragraph?.sectionTitle || undefined,
          anchorId: anchorId || undefined,
          createdFromSelection: true
        }
      ]
    },
    [paragraphByAnchor, reference?.id]
  )

  const buildSummaryNotePersistenceInstruction = useCallback(
    (blockLinks: ReadingNoteBlockLink[]) => {
      if (!summaryNotesEnabled || !reference?.id) {
        return ''
      }

      return [
        '## 本轮阅读笔记保存要求',
        `- 当前界面的“总结笔记”开关已开启；本轮是用户触发的 AI 解读。默认必须在完成解读后直接调用 ${toOpenCodeMcpToolName('notes_create')} 或 ${toOpenCodeMcpToolName('notes_update')} 保存阅读笔记，不要询问是否需要保存。`,
        '- 只有当本轮内容确实不值得沉淀为笔记时才可以跳过保存，例如选区为空、不是论文内容、只涉及临时导航/界面操作，或解读结果没有可复用的概念、公式、方法、实验结论。跳过时直接简短说明“不需要沉淀为笔记”的原因，不要改成询问用户。',
        `- 先用 ${toOpenCodeMcpToolName('notes_list')} / ${toOpenCodeMcpToolName('notes_get')} 查找当前文献下同主题或同 blockLinks 的笔记；如果当前打开笔记ID存在或找到匹配笔记，优先用 ${toOpenCodeMcpToolName('notes_update')} 更新；否则用 ${toOpenCodeMcpToolName('notes_create')} 创建。`,
        '- 创建或更新时允许设置/修改 title；markdown 只写面向用户的解读内容，不要写入工具过程、待办清单、Accomplished/Discoveries，也不要在回答末尾追加“是否需要我保存为笔记”。如果 notes_* 调用失败，只能简短说明失败原因。',
        '- notes_* MCP 只做确定性 CRUD，不会调用 AI；所有笔记标题和正文都由当前 OpenCode 回合生成。',
        `- projectId: ${projectId}`,
        `- referenceId: ${reference.id}`,
        activeReadingNote ? `- 当前打开笔记ID: ${activeReadingNote.id}` : '',
        activeReadingNote ? `- 当前打开笔记标题: ${activeReadingNote.title}` : '',
        blockLinks.length
          ? `- 必须传入这些 blockLinks 作为原文绑定：\n${JSON.stringify(blockLinks, null, 2)}`
          : '- 如果本轮上下文中没有可绑定的 blockLinks，不要创建文献级阅读笔记。'
      ]
        .filter(Boolean)
        .join('\n')
    },
    [activeReadingNote, projectId, reference?.id, summaryNotesEnabled]
  )

  const handleCreateReadingNoteFromBlocks = useCallback(
    async (blocks?: PdfSemanticBlockRecord[]) => {
      if (!reference?.id) {
        messageApi.warning(t('references.viewer.note.create_not_ready'))
        return
      }

      const selectedBlocks =
        blocks && blocks.length > 0
          ? blocks
          : (selectedSemanticBlockIds
              .map((blockId) => semanticBlockById.get(blockId) || null)
              .filter(Boolean) as PdfSemanticBlockRecord[])

      if (!selectedBlocks.length) {
        setReaderSideMode('notes')
        messageApi.info(t('references.viewer.note.select_text_first'))
        return
      }

      const blockLinks = buildReadingNoteBlockLinks(selectedBlocks)
      if (!blockLinks.length) {
        messageApi.warning(t('references.viewer.note.missing_anchor'))
        return
      }

      try {
        const note = await ReadingNotesService.create({
          scope: 'reference',
          projectId,
          referenceId: reference.id,
          title: buildReadingNoteTitleFromLinks(blockLinks),
          blockLinks,
          source: 'user'
        })
        setReaderSideMode('notes')
        setActiveReadingNoteId(note.id)
        navigateToReadingNoteBlock(blockLinks[0])
        messageApi.success(t('references.viewer.note.created'))
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : t('references.viewer.note.create_failed'))
      }
    },
    [
      buildReadingNoteBlockLinks,
      messageApi,
      navigateToReadingNoteBlock,
      projectId,
      reference?.id,
      selectedSemanticBlockIds,
      semanticBlockById,
      t
    ]
  )

  const consumePendingFocusBlock = useCallback(() => {
    if (!referenceId || semanticBlockById.size === 0) {
      return
    }

    const storageKey = `${REFERENCE_FOCUS_BLOCK_STORAGE_PREFIX}${referenceId}`
    const blockId = window.sessionStorage.getItem(storageKey)
    if (!blockId) {
      return
    }

    const block = semanticBlockById.get(blockId)
    if (!block) {
      return
    }

    window.sessionStorage.removeItem(storageKey)
    const blockLink = buildReadingNoteBlockLinks([block])[0]
    if (blockLink && blockLink.rects.length > 0) {
      navigateToReadingNoteBlock(blockLink)
      return
    }

    // 纯文本解析的块没有坐标：至少翻到所在页并高亮该块
    setPdfNavigationTarget({
      pageNumber: block.pageNumber,
      relativeX: 0.5,
      relativeY: 0,
      alignX: 50,
      alignY: 0,
      behavior: 'smooth',
      highlightBlockIds: [block.id],
      highlightMode: 'navigation'
    })
    setPdfNavigationToken((current) => current + 1)
    setNavigatedSemanticBlockIds([block.id])
  }, [buildReadingNoteBlockLinks, navigateToReadingNoteBlock, referenceId, semanticBlockById])

  useEffect(() => {
    consumePendingFocusBlock()
  }, [consumePendingFocusBlock])

  // 已经停在这篇文献时路由不变，靠事件触发定位（文献库问答的出处、阅读笔记原文链接）
  useEffect(() => {
    const handleFocusRequest = () => consumePendingFocusBlock()
    window.addEventListener(REFERENCE_FOCUS_BLOCK_EVENT, handleFocusRequest)
    return () => window.removeEventListener(REFERENCE_FOCUS_BLOCK_EVENT, handleFocusRequest)
  }, [consumePendingFocusBlock])

  const createStudyCardContextRef = useCallback(
    (card: ReaderStudyCard) => {
      if (!reference?.id) {
        return null
      }
      return buildReferenceReaderContextRef({
        referenceId: reference.id,
        anchorId: card.anchorId,
        pageNumber: card.pageNumber,
        label: card.title,
        excerpt: card.previewText,
        sourceType: 'summary',
        keySuffix: card.id
      })
    },
    [reference?.id]
  )

  const handleInterpretSemanticBlocks = useCallback(
    async (blocks: PdfSemanticBlockRecord[]) => {
      const blocksWithAnchor = await Promise.all(
        blocks.map(async (block) => {
          const anchorId = resolveSemanticBlockAnchorId(block)
          const sourceLocation = await resolveSemanticBlockSourceLocation(block, anchorId)
          return {
            ...block,
            anchorId,
            sourceInputPath: sourceLocation.sourceInputPath,
            sourceLine: sourceLocation.sourceLine
          }
        })
      )
      const task = buildSemanticBlocksInterpretationTask(blocksWithAnchor)
      if (!task) {
        messageApi.warning(t('references.viewer.block.no_chat_content'))
        return
      }

      addContextRefsToChat(
        blocksWithAnchor.map((block) => buildSemanticBlockContextRef(block)),
        { silent: true }
      )
      const blockLinks = buildReadingNoteBlockLinks(blocksWithAnchor)
      const noteInstruction = buildSummaryNotePersistenceInstruction(blockLinks)
      const taskWithNoteInstruction = noteInstruction
        ? { ...task, promptContent: [task.promptContent, noteInstruction].join('\n\n') }
        : task
      await runVisibleReferenceAssistantTask({ ...taskWithNoteInstruction, includeCurrentContext: true })
    },
    [
      addContextRefsToChat,
      buildReadingNoteBlockLinks,
      buildSummaryNotePersistenceInstruction,
      buildSemanticBlockContextRef,
      messageApi,
      resolveSemanticBlockSourceLocation,
      resolveSemanticBlockAnchorId,
      runVisibleReferenceAssistantTask,
      t
    ]
  )

  const handleInterpretSelection = useCallback(
    async (payload: PdfPreviewSelectionPayload) => {
      const anchorId = resolveSelectionAnchorId(payload)
      const sourceLocation = await resolveSelectionSourceLocation(payload, anchorId)
      const selectionContext: PdfSelectionInterpretationContext = {
        anchorId,
        sourceInputPath: sourceLocation.sourceInputPath,
        sourceLine: sourceLocation.sourceLine,
        mergedBounds: buildMergedSelectionBounds(payload.rects)
      }
      const task = buildSelectionInterpretationTask(payload, selectionContext)
      if (!task) {
        messageApi.warning(t('references.viewer.selection.no_chat_content'))
        return
      }

      addContextRefToChat(buildSelectionContextRef(payload, selectionContext), { silent: true })
      const blockLinks = buildSelectionReadingNoteBlockLinks(payload, selectionContext)
      const noteInstruction = buildSummaryNotePersistenceInstruction(blockLinks)
      const taskWithNoteInstruction = noteInstruction
        ? { ...task, promptContent: [task.promptContent, noteInstruction].join('\n\n') }
        : task
      await runVisibleReferenceAssistantTask({ ...taskWithNoteInstruction, includeCurrentContext: true })
    },
    [
      addContextRefToChat,
      buildSelectionReadingNoteBlockLinks,
      buildSummaryNotePersistenceInstruction,
      buildSelectionContextRef,
      messageApi,
      resolveSelectionAnchorId,
      resolveSelectionSourceLocation,
      runVisibleReferenceAssistantTask,
      t
    ]
  )

  const handleSemanticAction = useCallback(
    async (actionKey: string, block: PdfSemanticBlockRecord) => {
      const actionBlocks = getSemanticActionBlocks(block)
      const focusedBlock = actionBlocks[actionBlocks.length - 1] || block
      const anchorId = resolveSemanticBlockAnchorId(focusedBlock)

      if (anchorId) {
        setActiveAnchorId(anchorId)
      }
      setHoveredSemanticBlockId(focusedBlock.id)
      clearSemanticNavigationHighlight()
      setActiveSemanticBlockId(focusedBlock.id)
      const actionBlockIds = actionBlocks.map((item) => item.id)
      selectedSemanticBlockIdsRef.current = actionBlockIds
      setSelectedSemanticBlockIds(actionBlockIds)

      if (actionKey === 'interpret-blocks') {
        if (!anchorId) {
          messageApi.warning(t('references.viewer.block.locate_failed'))
          return
        }
        await handleInterpretSemanticBlocks(actionBlocks)
        return
      }

      if (actionKey === 'add-block-context') {
        addContextRefsToChat(actionBlocks.map((item) => buildSemanticBlockContextRef(item)))
        clearSemanticSelection()
        return
      }

      if (actionKey === 'create-reading-note') {
        await handleCreateReadingNoteFromBlocks(actionBlocks)
        return
      }
    },
    [
      addContextRefsToChat,
      buildSemanticBlockContextRef,
      clearSemanticNavigationHighlight,
      clearSemanticSelection,
      getSemanticActionBlocks,
      handleCreateReadingNoteFromBlocks,
      handleInterpretSemanticBlocks,
      messageApi,
      resolveSemanticBlockAnchorId,
      t
    ]
  )
  const handleSelectionMenuAction = useCallback(
    async (actionKey: string, payload: PdfPreviewSelectionPayload) => {
      const anchorId = resolveSelectionAnchorId(payload)

      if (actionKey === 'interpret-selection') {
        await handleInterpretSelection(payload)
        return
      }
      if (actionKey === 'add-selection-context' && anchorId) {
        const paragraph = paragraphByAnchor.get(anchorId)
        addContextRefToChat(
          paragraph
            ? createParagraphContextRef(
                paragraph,
                'paragraph',
                paragraph.sectionTitle || t('references.viewer.paragraph.default_label'),
                payload.text || paragraph.text
              )
            : null
        )
      }
    },
    [
      addContextRefToChat,
      createParagraphContextRef,
      handleInterpretSelection,
      paragraphByAnchor,
      resolveSelectionAnchorId,
      t
    ]
  )

  const selectionMenuItems = useMemo<PdfSemanticActionItem[]>(
    () => [
      { key: 'interpret-selection', label: t('references.viewer.action.ai_interpret') },
      { key: 'add-selection-context', label: t('references.viewer.action.add_to_chat') }
    ],
    [t]
  )

  const semanticActionItems = useMemo<PdfSemanticActionItem[]>(
    () => [
      { key: 'interpret-blocks', label: t('references.viewer.action.ai_interpret') },
      { key: 'add-block-context', label: t('references.viewer.action.add_to_chat') },
      { key: 'create-reading-note', label: t('references.viewer.action.new_note') }
    ],
    [t]
  )

  const renderOutlineNodes = useCallback(
    (nodes: ReferenceReaderOutlineNode[], depth = 0): ReactNode => {
      return nodes.map((node) => {
        const card = studyCardByNodeId.get(node.id)
        if (card) {
          const contextRef = createStudyCardContextRef(card)
          const isCardActive = activeStudyCardId === card.id
          return (
            <OutlineNode key={node.id}>
              <StudyCardButton
                type="button"
                $active={isCardActive}
                $depth={depth}
                draggable
                onClick={() => {
                  focusAnchor(card.anchorId)
                  setStudyMarkdownViewerOpen(false)
                  setActiveStudyCardId(card.id)
                }}
                onDragStart={(event) => writeContextRefToDragEvent(event, contextRef)}>
                <StudyCardTitleRow>
                  <StudyCardTitle title={card.title}>{card.title}</StudyCardTitle>
                  <StudyCardMeta>P{card.pageNumber}</StudyCardMeta>
                </StudyCardTitleRow>
                <StudyCardPreview>{card.previewText}</StudyCardPreview>
              </StudyCardButton>
            </OutlineNode>
          )
        }

        const hasChildren = Boolean(node.children?.length)
        const isCollapsed = collapsedOutlineIds.includes(node.id)
        const isActive = activeAnchorId === node.anchorId
        const contextRef = createOutlineContextRef(node)

        return (
          <OutlineNode key={node.id}>
            <OutlineRow
              role="button"
              tabIndex={0}
              $active={isActive}
              $depth={depth}
              draggable
              onClick={() => {
                setStudyMarkdownViewerOpen(false)
                setActiveStudyCardId(null)
                focusAnchor(node.anchorId)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setStudyMarkdownViewerOpen(false)
                  setActiveStudyCardId(null)
                  focusAnchor(node.anchorId)
                }
              }}
              onDragStart={(event) => writeContextRefToDragEvent(event, contextRef)}>
              {hasChildren ? (
                <OutlineToggle
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    handleToggleOutlineNode(node.id)
                  }}>
                  {isCollapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
                </OutlineToggle>
              ) : (
                <OutlineSpacer />
              )}
              <OutlineTitle title={node.title}>{node.title}</OutlineTitle>
              <OutlinePage>P{node.pageNumber}</OutlinePage>
            </OutlineRow>
            {hasChildren && !isCollapsed ? renderOutlineNodes(node.children || [], depth + 1) : null}
          </OutlineNode>
        )
      })
    },
    [
      activeAnchorId,
      activeStudyCardId,
      collapsedOutlineIds,
      createOutlineContextRef,
      createStudyCardContextRef,
      focusAnchor,
      handleToggleOutlineNode,
      studyCardByNodeId
    ]
  )

  const closeTranslationBubble = useCallback(() => {
    clearHoverTimers()
    hoverBubbleLockedRef.current = false
    pinnedBlockIdRef.current = null
    bubbleDraggingRef.current = false
    bubbleResizingRef.current = false
    temporarySelectionLockRef.current = false
    setHoverBubbleLocked(false)
    setHoveredSemanticBlockId(null)
    setPinnedBlockId(null)
    setPinnedPosition(null)
    setBubbleDragging(false)
    setBubbleResizing(false)
    setTemporarySelectionLock(false)
    setHoverBubblePosition(null)
    setTranslationSentenceHighlight(null)
  }, [clearHoverTimers])

  useEffect(() => {
    try {
      window.localStorage.setItem(REFERENCE_READER_SIDE_MODE_STORAGE_KEY, readerSideMode)
    } catch {}
  }, [readerSideMode])

  useEffect(() => {
    saveStoredBoolean(REFERENCE_BLOCK_SELECTION_ENABLED_STORAGE_KEY, semanticBlocksEnabled)
    if (!semanticBlocksEnabled) {
      clearSemanticSelection()
    }
  }, [clearSemanticSelection, semanticBlocksEnabled])

  useEffect(() => {
    saveStoredBoolean(REFERENCE_FLOATING_TRANSLATION_ENABLED_STORAGE_KEY, floatingTranslationEnabled)
    if (!floatingTranslationEnabled) {
      closeTranslationBubble()
    }
  }, [closeTranslationBubble, floatingTranslationEnabled])

  useEffect(() => {
    saveStoredBoolean(REFERENCE_READING_NOTE_MARKERS_VISIBLE_STORAGE_KEY, readingNoteMarkersVisible)
  }, [readingNoteMarkersVisible])

  useEffect(() => {
    saveStoredBoolean(REFERENCE_SUMMARY_NOTES_ENABLED_STORAGE_KEY, summaryNotesEnabled)
  }, [summaryNotesEnabled])

  const toggleTranslationBubblePin = useCallback(() => {
    if (!activeTranslationBubble || !translationBubbleDisplayPosition) {
      return
    }

    clearHoverTimers()
    if (activeTranslationBubble.pinned) {
      pinnedBlockIdRef.current = null
      setPinnedBlockId(null)
      setPinnedPosition(null)
      return
    }

    hoverBubbleLockedRef.current = true
    pinnedBlockIdRef.current = activeTranslationBubble.blockId
    setHoverBubbleLocked(true)
    setPinnedBlockId(activeTranslationBubble.blockId)
    setPinnedPosition(translationBubbleDisplayPosition)
  }, [activeTranslationBubble, clearHoverTimers, translationBubbleDisplayPosition])

  const handleTranslationBubbleDragStart = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !activeTranslationBubble || !translationBubbleDisplayPosition) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      clearHoverTimers()
      temporarySelectionLockRef.current = false
      setHoverBubbleLocked(true)
      setTemporarySelectionLock(false)

      const bubbleElement = translationBubbleRef.current
      const stageWidth = window.innerWidth
      const stageHeight = window.innerHeight
      const bubbleWidth = bubbleElement?.offsetWidth || activeTranslationBubble.bubbleWidth
      const bubbleHeight = bubbleElement?.offsetHeight || activeTranslationBubble.bubbleHeight
      const startX = event.clientX
      const startY = event.clientY
      const startLeft = translationBubbleDisplayPosition.left
      const startTop = translationBubbleDisplayPosition.top
      let dragActivated = false

      const applyPendingDragPosition = () => {
        if (dragFrameRef.current != null) {
          return
        }

        dragFrameRef.current = window.requestAnimationFrame(() => {
          dragFrameRef.current = null
          const nextPosition = pendingDragPositionRef.current
          const currentBubble = translationBubbleRef.current
          if (!nextPosition || !currentBubble) {
            return
          }

          translationBubblePositionRef.current = nextPosition
          currentBubble.style.left = `${nextPosition.left}px`
          currentBubble.style.top = `${nextPosition.top}px`
        })
      }

      const onMouseMove = (moveEvent: MouseEvent) => {
        const deltaX = moveEvent.clientX - startX
        const deltaY = moveEvent.clientY - startY
        if (!dragActivated && Math.hypot(deltaX, deltaY) < 4) {
          return
        }

        if (!dragActivated) {
          dragActivated = true
          hoverBubbleLockedRef.current = true
          pinnedBlockIdRef.current = activeTranslationBubble.blockId
          bubbleDraggingRef.current = true
          setPinnedBlockId(activeTranslationBubble.blockId)
          setPinnedPosition(translationBubbleDisplayPosition)
          setBubbleDragging(true)
          translationBubblePositionRef.current = translationBubbleDisplayPosition
        }

        pendingDragPositionRef.current = clampTranslationBubblePosition({
          left: startLeft + deltaX,
          top: startTop + deltaY,
          bubbleWidth,
          bubbleHeight,
          stageWidth,
          stageHeight
        })

        applyPendingDragPosition()
      }

      const onMouseUp = () => {
        if (dragActivated) {
          const finalPosition =
            pendingDragPositionRef.current || translationBubblePositionRef.current || translationBubbleDisplayPosition
          if (dragFrameRef.current != null) {
            window.cancelAnimationFrame(dragFrameRef.current)
            dragFrameRef.current = null
          }
          pendingDragPositionRef.current = null
          translationBubblePositionRef.current = finalPosition
          setPinnedPosition((current) =>
            current && current.left === finalPosition.left && current.top === finalPosition.top
              ? current
              : finalPosition
          )
          bubbleDraggingRef.current = false
          setBubbleDragging(false)
        }
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }

      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    [activeTranslationBubble, clearHoverTimers, translationBubbleDisplayPosition]
  )

  const handleTranslationBubbleResizeStart = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !activeTranslationBubble) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      lockTranslationBubbleForManualControl()
      bubbleResizingRef.current = true
      setBubbleResizing(true)

      const startX = event.clientX
      const startY = event.clientY
      const startPrefs = translationBubblePrefsRef.current
      const stageWidth = window.innerWidth
      const stageHeight = window.innerHeight
      const maxWidth = Math.max(TRANSLATION_BUBBLE_MIN_WIDTH, Math.min(TRANSLATION_BUBBLE_MAX_WIDTH, stageWidth - 24))
      const maxHeight = Math.max(
        TRANSLATION_BUBBLE_MIN_HEIGHT,
        Math.min(getTranslationBubbleMaxHeight(), stageHeight - 24)
      )

      const onMouseMove = (moveEvent: MouseEvent) => {
        const nextWidth = clampNumber(
          startPrefs.width + moveEvent.clientX - startX,
          TRANSLATION_BUBBLE_MIN_WIDTH,
          maxWidth
        )
        const nextHeight = clampNumber(
          startPrefs.height + moveEvent.clientY - startY,
          TRANSLATION_BUBBLE_MIN_HEIGHT,
          maxHeight
        )
        setTranslationBubblePrefs((current) =>
          current.width === nextWidth && current.height === nextHeight
            ? current
            : { ...current, width: nextWidth, height: nextHeight }
        )
      }

      const onMouseUp = () => {
        bubbleResizingRef.current = false
        setBubbleResizing(false)
        document.removeEventListener('mousemove', onMouseMove)
        document.removeEventListener('mouseup', onMouseUp)
      }

      document.addEventListener('mousemove', onMouseMove)
      document.addEventListener('mouseup', onMouseUp)
    },
    [activeTranslationBubble, lockTranslationBubbleForManualControl]
  )

  const referenceContextId = reference?.id
  const referenceContextTitle = reference?.title
  const selectedContext = useMemo(() => {
    const items: Array<{ id: string; label: string; type: 'custom' }> = []
    if (activeReadingNote) {
      items.push({
        id: activeReadingNote.id,
        label: t('references.viewer.context.reading_note_label', { title: activeReadingNote.title }),
        type: 'custom'
      })
    }
    if (referenceContextId) {
      items.push({
        id: referenceContextId,
        label: referenceContextTitle || t('references.viewer.context.current_reference'),
        type: 'custom'
      })
    }
    return items
  }, [activeReadingNote, referenceContextId, referenceContextTitle, t])

  const buildReferenceContextPrompt = useCallback(async () => {
    if (!reference || !project?.dataPath) {
      return ''
    }

    const artifacts = readerArtifacts || (await ensureReferenceReaderArtifacts({ reference, project }))
    const anchorLines = artifacts.paragraphs
      .map((paragraph, index) => {
        const title = String(paragraph.sectionTitle || paragraph.text || '未命名章节')
          .trim()
          .replace(/\s+/g, ' ')
        return `${index + 1}. anchor=${paragraph.anchorId} | P${paragraph.pageNumber} | ${title.slice(0, 80)}`
      })
      .slice(0, 80)
    const activeNoteLinks = activeReadingNote ? parseReadingNoteBlockLinks(activeReadingNote) : []

    return [
      '## 当前文献上下文',
      `- 文献ID: ${reference.id}`,
      `- 标题: ${reference.title || '未命名文献'}`,
      reference.year ? `- 年份: ${reference.year}` : '',
      reference.venue ? `- 期刊/会议: ${reference.venue}` : '',
      reference.doi ? `- DOI: ${reference.doi}` : '',
      reference.pdfPath ? `- PDF: ${reference.pdfPath}` : '- PDF: 不可用',
      effectiveMarkdownPath ? `- Markdown: ${effectiveMarkdownPath}` : '- Markdown: 不可用',
      '',
      '回答涉及当前文献时：',
      '- 优先使用 references_get_markdown 获取 markdownPath 与预览。',
      '- 若用户消息或引用上下文给出 sourceInputPath/sourceLine，先使用 references_read_markdown 读取该行附近内容，再作答。',
      '- 预览不足时，优先使用 references_read_markdown 分段读取正文。',
      '- 如需图像，使用 references_get_images。',
      '- 若要回写左侧 AI 精读，请严格遵守既有 studyMarkdown 契约并使用下面的 anchor。',
      '',
      '## 阅读笔记规则',
      `- 总结笔记开关: ${summaryNotesEnabled ? '开启' : '关闭'}`,
      summaryNotesEnabled
        ? `- 用户明确要求解释、总结、对比或提炼选中的原文片段时，默认在回答后通过 ${toOpenCodeMcpToolName('notes_create')} 或 ${toOpenCodeMcpToolName('notes_update')} 沉淀阅读笔记；若当前打开笔记ID存在，或 ${toOpenCodeMcpToolName('notes_list')} / ${toOpenCodeMcpToolName('notes_get')} 找到同主题、同 blockLinks 的笔记，优先更新；否则创建新笔记。`
        : '- 总结笔记关闭：不得主动创建或修改阅读笔记，除非用户明确要求保存为笔记。',
      summaryNotesEnabled
        ? '- 只有当本轮内容确实不值得沉淀为笔记时才可以跳过保存；跳过时直接简短说明原因，不要询问用户是否需要保存。'
        : '',
      summaryNotesEnabled
        ? '- 创建或更新笔记时允许根据本轮解读设置或修改 title；markdown 应只包含面向用户的笔记内容，不要写入工具过程、待办清单、Accomplished/Discoveries 等内部过程文本。'
        : '',
      summaryNotesEnabled
        ? '- 文献级阅读笔记必须携带至少一个真实 blockLinks 原文片段；优先使用用户选中的语义块/引用上下文中的 referenceId、blockId、anchorId、pageNumber、rects、text，也可传当前文献 anchorId/blockId 字符串由 EasyIdea 确定性解析。'
        : '',
      '- notes_* 工具只做确定性 CRUD，不会调用 AI；所有判断和写作只能在当前 OpenCode 对话中完成。',
      summaryNotesEnabled ? `- 可用于创建笔记的项目ID: ${projectId}` : '',
      activeReadingNote ? `- 当前打开笔记ID: ${activeReadingNote.id}` : '',
      activeReadingNote ? `- 当前打开笔记标题: ${activeReadingNote.title}` : '',
      activeReadingNote?.markdown ? `- 当前笔记 Markdown:\n${activeReadingNote.markdown.slice(0, 4000)}` : '',
      activeNoteLinks.length
        ? `- 当前笔记绑定片段: ${activeNoteLinks
            .map((link) => `${link.blockId}${link.pageNumber ? `(P${link.pageNumber})` : ''}`)
            .join(', ')}`
        : '',
      '',
      '## 可用章节锚点',
      ...anchorLines
    ]
      .filter(Boolean)
      .join('\n')
  }, [activeReadingNote, effectiveMarkdownPath, project, projectId, readerArtifacts, reference, summaryNotesEnabled])

  const handleAssistantTurnSettled = useCallback(
    async (payload: { content: string; interrupted: boolean; sessionId: string }) => {
      lastAssistantTurnRef.current = payload

      if (!reference || !project?.dataPath) {
        return
      }

      await refreshReaderArtifacts()

      if (payload.interrupted) {
        return
      }

      const candidate = extractStudyMarkdownCandidate(payload.content)
      if (!candidate) {
        return
      }

      const artifacts = readerArtifacts || (await ensureReferenceReaderArtifacts({ reference, project }))
      const inspection = inspectStudyMarkdownCandidate(candidate, artifacts.paragraphs)
      if (!inspection.valid) {
        return
      }

      await applyReferenceReaderStudyMarkdown({
        reference,
        project,
        markdown: inspection.markdown,
        mergeAnchors: inspection.anchorIds,
        readerState: 'ready',
        jobState: 'completed',
        jobStage: 'finalize',
        progress: 100
      })
      await refreshReaderArtifacts()
    },
    [project, readerArtifacts, reference, refreshReaderArtifacts]
  )

  const handleReaderActionMenuOpenChange = useCallback((open: boolean) => {
    setReaderActionMenuOpen(open)
  }, [])

  const clearReaderUiState = useCallback(() => {
    translationAbortRef.current.aborted = true
    translationAbortRef.current.controller?.abort()
    setReaderArtifacts(null)
    setReaderArtifactsFresh(false)
    setActiveAnchorId(null)
    setActiveSemanticBlockId(null)
    setSelectedSemanticBlockIds([])
    setNavigatedSemanticBlockIds([])
    setActiveStudyCardId(null)
    setStudyMarkdownViewerOpen(false)
    setCollapsedOutlineIds([])
    setHoveredSemanticBlockId(null)
    closeTranslationBubble()
  }, [closeTranslationBubble])

  const confirmAndRegenerateReader = useCallback(() => {
    if (!reference || !project) {
      return
    }

    modal.confirm({
      title: t('references.viewer.study.regenerate_confirm_title'),
      content: t('references.viewer.study.regenerate_confirm_content'),
      okText: t('references.viewer.study.regenerate_confirm_ok'),
      cancelText: t('references.viewer.note.cancel'),
      okButtonProps: { danger: true },
      async onOk() {
        try {
          await clearReferenceReaderArtifacts({ reference, project })
          clearReaderUiState()
          await refreshReaderArtifacts()
          await startReaderGeneration()
        } catch (error) {
          messageApi.error(error instanceof Error ? error.message : t('references.viewer.study.regenerate_failed'))
        }
      }
    })
  }, [clearReaderUiState, messageApi, modal, project, reference, refreshReaderArtifacts, startReaderGeneration, t])

  const handleReaderActionTrigger = useCallback(() => {
    setReaderActionMenuOpen(false)
    if (readerArtifacts) {
      confirmAndRegenerateReader()
      return
    }
    void startReaderGeneration()
  }, [confirmAndRegenerateReader, readerArtifacts, startReaderGeneration])
  const readerActionMenuContent = useMemo(
    () => (
      <ReaderActionMenu>
        <ReaderActionSwitchRow>
          <ReaderActionMenuLabel>{t('references.viewer.action.passage_selection')}</ReaderActionMenuLabel>
          <Switch size="small" checked={semanticBlocksEnabled} onChange={setSemanticBlocksEnabled} />
        </ReaderActionSwitchRow>
        <ReaderActionSwitchRow>
          <ReaderActionMenuLabel>{t('references.viewer.action.summary_notes')}</ReaderActionMenuLabel>
          <Switch size="small" checked={summaryNotesEnabled} onChange={setSummaryNotesEnabled} />
        </ReaderActionSwitchRow>
        <ReaderActionMenuDivider />
        <ReaderActionMenuButton
          type="button"
          onClick={handleReaderActionTrigger}
          disabled={!canGenerateReader || readerBusy}>
          <ArrowClockwise size={14} />
          <span>
            {readerBusy
              ? t('references.viewer.action.generating')
              : readerArtifacts
                ? t('references.viewer.action.regenerate')
                : t('references.viewer.action.start_generate')}
          </span>
        </ReaderActionMenuButton>
      </ReaderActionMenu>
    ),
    [
      canGenerateReader,
      handleReaderActionTrigger,
      readerArtifacts,
      readerBusy,
      semanticBlocksEnabled,
      summaryNotesEnabled,
      t
    ]
  )

  if (!projectId || !referenceId) {
    return (
      <PageShell>
        <Empty description={t('references.viewer.empty.no_entry')} />
      </PageShell>
    )
  }

  if (!reference && !referenceResolved) {
    return (
      <PageShell>
        <CenteredState>
          <Spin size="large" />
        </CenteredState>
      </PageShell>
    )
  }

  if (!reference) {
    return (
      <PageShell>
        <Empty description={t('references.viewer.empty.not_found')} />
      </PageShell>
    )
  }

  // Only block the whole page when there is nothing to show at all. A PDF that the viewer can render
  // stays readable while the cloud PDF→Markdown parse runs or after it fails; only AI features wait for it.
  if (!effectiveMarkdownPath && !pdfFileUrl) {
    const preparing = markdownGateState !== 'failed'
    return (
      <PageShell>
        <CenteredState>
          <GateStateCard>
            {preparing ? <Spin size="large" /> : <FileText size={28} />}
            <GateStateTitle>
              {preparing ? t('references.viewer.gate.preparing_title') : t('references.viewer.gate.failed_title')}
            </GateStateTitle>
            <GateStateDescription>
              {preparing
                ? t('references.viewer.gate.preparing_desc')
                : markdownGateError || t('references.viewer.gate.missing_markdown')}
            </GateStateDescription>
            {preparing ? (
              <GateProgressWrap>
                <Progress percent={Math.max(8, markdownGateProgress)} size="small" status="active" />
              </GateProgressWrap>
            ) : null}
            {markdownGateState === 'failed' && reference.pdfPath ? (
              <Button type="primary" onClick={() => void ensureReaderMarkdownReady()}>
                {t('references.viewer.gate.retry')}
              </Button>
            ) : null}
          </GateStateCard>
        </CenteredState>
      </PageShell>
    )
  }

  return (
    <PageShell>
      <ReaderPageSplitter onResize={outlinePanelCollapsed ? undefined : handleOutlineSplitterResize}>
        {outlinePanelCollapsed ? (
          <Splitter.Panel key="outline-collapsed" size={56} min={56} max={56} resizable={false}>
            <OutlinePanel $collapsed>
              <CollapsedOutlineRail>
                <Tooltip title={t('references.viewer.panel.expand_sidebar')}>
                  <PanelIconButton
                    type="button"
                    onClick={toggleOutlinePanel}
                    aria-label={t('references.viewer.panel.expand_sidebar')}>
                    <CaretRight size={16} />
                  </PanelIconButton>
                </Tooltip>
                <Tooltip title={t('references.viewer.panel.view_all_parsed')}>
                  <PanelIconButton
                    type="button"
                    onClick={() => {
                      setReaderSideMode('study')
                      setActiveStudyCardId(null)
                      setStudyMarkdownViewerOpen(true)
                    }}
                    aria-label={t('references.viewer.panel.view_all_parsed')}>
                    <FileText size={16} />
                  </PanelIconButton>
                </Tooltip>
                <Tooltip title={t('references.viewer.panel.reading_notes')}>
                  <PanelIconButton
                    type="button"
                    onClick={() => {
                      setReaderSideMode('notes')
                      setOutlinePanelCollapsed(false)
                    }}
                    aria-label={t('references.viewer.panel.reading_notes')}>
                    <Notebook size={16} />
                  </PanelIconButton>
                </Tooltip>
              </CollapsedOutlineRail>
            </OutlinePanel>
          </Splitter.Panel>
        ) : (
          <Splitter.Panel
            key="outline-expanded"
            size={outlinePanelWidth}
            min={REFERENCE_OUTLINE_PANEL_MIN_WIDTH}
            max="38%">
            <OutlinePanel>
              <PanelHeader>
                <ReaderModeSwitch
                  size="small"
                  value={readerSideMode}
                  options={[
                    {
                      label: (
                        <ReaderModeLabel>
                          <Sparkle size={14} weight="fill" />
                          <span>{t('references.viewer.panel.ai_study')}</span>
                        </ReaderModeLabel>
                      ),
                      value: 'study'
                    },
                    {
                      label: (
                        <ReaderModeLabel>
                          <Notebook size={14} />
                          <span>{t('references.viewer.panel.reading_notes')}</span>
                        </ReaderModeLabel>
                      ),
                      value: 'notes'
                    }
                  ]}
                  onChange={(value) => setReaderSideMode(value as ReaderSideMode)}
                />
                <PanelHeaderActions>
                  {readerSideMode === 'study' ? (
                    <Tooltip title={t('references.viewer.panel.view_all_parsed')}>
                      <PanelIconButton
                        type="button"
                        onClick={() => {
                          setActiveStudyCardId(null)
                          setStudyMarkdownViewerOpen(true)
                        }}
                        aria-label={t('references.viewer.panel.view_all_parsed')}>
                        <FileText size={16} />
                      </PanelIconButton>
                    </Tooltip>
                  ) : (
                    <Tooltip title={t('references.viewer.panel.create_note_from_selection')}>
                      <PanelIconButton
                        type="button"
                        onClick={() => void handleCreateReadingNoteFromBlocks()}
                        aria-label={t('references.viewer.panel.new_reading_note')}>
                        <NotePencil size={16} />
                      </PanelIconButton>
                    </Tooltip>
                  )}
                  <Tooltip title={t('references.viewer.panel.collapse_ai_study')}>
                    <PanelIconButton
                      type="button"
                      onClick={toggleOutlinePanel}
                      aria-label={t('references.viewer.panel.collapse_ai_study')}>
                      <CaretLeft size={16} />
                    </PanelIconButton>
                  </Tooltip>
                </PanelHeaderActions>
              </PanelHeader>
              {readerSideMode === 'study' ? (
                outlineNodes.length > 0 ? (
                  <OutlineTree>{renderOutlineNodes(outlineNodes)}</OutlineTree>
                ) : (
                  <OutlineEmpty>
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={t('references.viewer.study.outline_empty')}
                    />
                    <Button
                      type="primary"
                      disabled={!canGenerateReader || readerBusy}
                      onClick={() => void startReaderGeneration()}>
                      {readerBusy
                        ? t('references.viewer.study.generating')
                        : t('references.viewer.action.start_generate')}
                    </Button>
                  </OutlineEmpty>
                )
              ) : (
                <ReadingNotesPane>
                  <ReadingNotesToolbar>
                    <ReadingNotesHint>
                      {selectedSemanticBlockIds.length > 0
                        ? t('references.viewer.note.selected_hint', { count: selectedSemanticBlockIds.length })
                        : t('references.viewer.note.select_hint')}
                    </ReadingNotesHint>
                    <Button
                      size="small"
                      type="primary"
                      disabled={!selectedSemanticBlockIds.length}
                      onClick={() => void handleCreateReadingNoteFromBlocks()}>
                      {t('references.viewer.note.new_note')}
                    </Button>
                  </ReadingNotesToolbar>
                  {readingNotes.length > 0 ? (
                    <ReadingNotesList>
                      {readingNotes.map((note) => (
                        <ReadingNoteItem
                          key={note.id}
                          role="button"
                          tabIndex={0}
                          $active={activeReadingNoteId === note.id}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              handleOpenReadingNote(note)
                            }
                          }}
                          onClick={() => handleOpenReadingNote(note)}>
                          <ReadingNoteTitle title={note.title}>{note.title}</ReadingNoteTitle>
                        </ReadingNoteItem>
                      ))}
                    </ReadingNotesList>
                  ) : (
                    <OutlineEmpty>
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={t('references.viewer.note.empty_desc')}
                      />
                      <Button
                        type="primary"
                        disabled={!selectedSemanticBlockIds.length}
                        onClick={() => void handleCreateReadingNoteFromBlocks()}>
                        {t('references.viewer.note.create_from_selection')}
                      </Button>
                    </OutlineEmpty>
                  )}
                </ReadingNotesPane>
              )}
            </OutlinePanel>
          </Splitter.Panel>
        )}

        <Splitter.Panel>
          <ReaderWorkspace ref={workspaceRef}>
            <Splitter style={{ height: '100%', width: '100%', minWidth: 0 }} onResize={handleReaderSplitterResize}>
              <Splitter.Panel>
                <ReaderPanel>
                  <ReaderTopBar>
                    <PdfToolbarHost ref={setPdfToolbarContainer} />
                    <ReaderQuickToggles>
                      <ReaderQuickToggle
                        data-active={floatingTranslationEnabled ? 'true' : undefined}
                        onClick={(event) => {
                          if ((event.target as HTMLElement).closest('button')) {
                            return
                          }
                          setFloatingTranslationEnabled((enabled) => !enabled)
                        }}>
                        <Sparkle size={14} />
                        <span>{t('references.viewer.toggle.floating_translation')}</span>
                        <Switch
                          size="small"
                          checked={floatingTranslationEnabled}
                          onChange={setFloatingTranslationEnabled}
                        />
                      </ReaderQuickToggle>
                      <ReaderQuickToggle
                        data-active={readingNoteMarkersVisible ? 'true' : undefined}
                        onClick={(event) => {
                          if ((event.target as HTMLElement).closest('button')) {
                            return
                          }
                          setReadingNoteMarkersVisible((visible) => !visible)
                        }}>
                        <Notebook size={14} />
                        <span>{t('references.viewer.toggle.note_display')}</span>
                        <Switch
                          size="small"
                          checked={readingNoteMarkersVisible}
                          onChange={setReadingNoteMarkersVisible}
                        />
                      </ReaderQuickToggle>
                    </ReaderQuickToggles>
                    <ReaderActions>
                      {readerArtifacts && !readerArtifactsFresh ? (
                        <WarningChip>{t('references.viewer.banner.source_changed')}</WarningChip>
                      ) : null}
                      <Popover
                        trigger="click"
                        placement="bottomRight"
                        open={readerActionMenuOpen}
                        onOpenChange={handleReaderActionMenuOpenChange}
                        content={readerActionMenuContent}>
                        <PanelIconButton
                          type="button"
                          aria-label={t('references.viewer.action.ai_study_options')}
                          title={t('references.viewer.action.ai_study_options')}>
                          <GearSix size={16} />
                        </PanelIconButton>
                      </Popover>
                    </ReaderActions>
                  </ReaderTopBar>
                  {canGenerateReader && readerArtifacts && !readerArtifactsFresh && !readerBusy && (
                    <ReaderBanner>
                      <span>{t('references.viewer.banner.outdated')}</span>
                      <Button size="small" type="primary" onClick={confirmAndRegenerateReader}>
                        {t('references.viewer.action.regenerate')}
                      </Button>
                    </ReaderBanner>
                  )}
                  {canGenerateReader && !readerArtifacts && !readerBusy && (
                    <ReaderBanner>
                      <span>{t('references.viewer.banner.no_study')}</span>
                      <Button size="small" type="primary" onClick={() => void startReaderGeneration()}>
                        {t('references.viewer.action.start_generate')}
                      </Button>
                    </ReaderBanner>
                  )}

                  {!effectiveMarkdownPath && markdownGateState !== 'failed' && (
                    <ReaderBanner>
                      <span>
                        {t('references.viewer.gate.preparing_inline', {
                          progress: Math.max(8, markdownGateProgress)
                        })}
                      </span>
                    </ReaderBanner>
                  )}
                  {!effectiveMarkdownPath && markdownGateState === 'failed' && (
                    <ReaderBanner>
                      <span>
                        {t('references.viewer.gate.failed_inline', {
                          reason: markdownGateError || t('references.viewer.gate.parse_failed')
                        })}
                      </span>
                      <Button size="small" type="primary" onClick={() => void ensureReaderMarkdownReady()}>
                        {t('references.viewer.gate.retry')}
                      </Button>
                    </ReaderBanner>
                  )}

                  <ReaderStage ref={stageRef}>
                    {pdfFileUrl ? (
                      <PdfStage>
                        <PdfPreview
                          fileUrl={pdfFileUrl}
                          semanticBlocks={semanticBlocks}
                          sentenceHighlight={floatingTranslationEnabled ? translationSentenceHighlight : null}
                          targetViewLocation={pdfNavigationTarget}
                          targetViewLocationToken={pdfNavigationToken}
                          selectedSemanticBlockId={semanticBlocksEnabled ? activeSemanticBlockId : null}
                          selectedSemanticBlockIds={semanticBlocksEnabled ? selectedSemanticBlockIds : []}
                          navigatedSemanticBlockIds={semanticBlocksEnabled ? navigatedSemanticBlockIds : []}
                          semanticActionItems={semanticActionItems}
                          selectionMenuItems={selectionMenuItems}
                          showAnnotationToolbar
                          toolbarPlacement="external"
                          externalToolbarContainer={pdfToolbarContainer}
                          semanticInteractionsEnabled={semanticBlocksEnabled}
                          floatingTranslationEnabled={floatingTranslationEnabled}
                          annotationsJson={reference?.pdfAnnotationsJson ?? null}
                          onAnnotationsJsonChange={handleReferencePdfAnnotationsChange}
                          annotationAuthor={project?.name || 'EasyIdea'}
                          readingNoteMarkers={readingNoteMarkersVisible ? readingNoteMarkers : []}
                          onReadingNoteMarkerOpen={(noteId) => {
                            const note = readingNotes.find((item) => item.id === noteId)
                            if (note) {
                              handleOpenReadingNote(note)
                            }
                          }}
                          onReadingNoteMarkerEdit={handleUpdateReadingNoteBadge}
                          onReadingNoteMarkerDelete={(noteId) => {
                            const note = readingNotes.find((item) => item.id === noteId)
                            confirmDeleteReadingNote(noteId, note?.title)
                          }}
                          onSelectionMenuAction={handleSelectionMenuAction}
                          onSemanticAction={handleSemanticAction}
                          onHoveredSemanticBlockChange={handleHoveredSemanticBlockChange}
                          onPageClick={() => {
                            clearSemanticSelection()
                          }}
                          onSemanticBlockSelect={(block, options) => {
                            if (!semanticBlocksEnabled) {
                              return
                            }
                            clearSemanticNavigationHighlight()
                            const anchorId = resolveSemanticBlockAnchorId(block)
                            const append = Boolean(options?.append)
                            const nextSelectedBlockIds = resolveNextSelectedSemanticBlockIds(
                              selectedSemanticBlockIdsRef.current,
                              block.id,
                              append
                            )
                            selectedSemanticBlockIdsRef.current = nextSelectedBlockIds
                            setSelectedSemanticBlockIds(nextSelectedBlockIds)
                            if (anchorId) {
                              setActiveAnchorId(anchorId)
                            }
                            setActiveSemanticBlockId(
                              nextSelectedBlockIds.includes(block.id) ? block.id : nextSelectedBlockIds.at(-1) || null
                            )
                            scheduleOverlayMeasure()
                          }}
                          onViewportSync={() => {
                            scheduleOverlayMeasure()
                          }}
                        />
                      </PdfStage>
                    ) : (
                      <StageEmpty>
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('references.viewer.stage.no_pdf')} />
                      </StageEmpty>
                    )}

                    {semanticBlocksEnabled && showMultiSelectHint && (
                      <SelectionHintCard>
                        <SelectionHintClose
                          type="button"
                          onClick={dismissMultiSelectHint}
                          aria-label={t('references.viewer.hint.close_multiselect')}>
                          <X size={12} />
                        </SelectionHintClose>
                        <SelectionHintTitle>{t('references.viewer.hint.multiselect_title')}</SelectionHintTitle>
                        <span>
                          {t('references.viewer.hint.multiselect_body', { modifier: multiSelectModifierLabel })}
                        </span>
                      </SelectionHintCard>
                    )}

                    {typeof document !== 'undefined' &&
                    document.body &&
                    activeTranslationBubble &&
                    translationBubbleDisplayPosition
                      ? createPortal(
                          <OverlayLayer>
                            <TranslationBubble
                              ref={translationBubbleRef}
                              style={{
                                width: activeTranslationBubble.bubbleWidth,
                                height: activeTranslationBubble.bubbleHeight,
                                fontSize: translationBubblePrefs.fontSize,
                                top: translationBubbleDisplayPosition.top,
                                left: translationBubbleDisplayPosition.left
                              }}
                              onMouseEnter={() => {
                                hoverBubbleLockedRef.current = true
                                setHoverBubbleLocked(true)
                                if (hoverHideTimerRef.current != null) {
                                  window.clearTimeout(hoverHideTimerRef.current)
                                  hoverHideTimerRef.current = null
                                }
                              }}
                              onMouseLeave={() => {
                                if (
                                  activeTranslationBubble.pinned ||
                                  temporarySelectionLockRef.current ||
                                  bubbleDraggingRef.current
                                ) {
                                  return
                                }
                                hoverBubbleLockedRef.current = false
                                setHoverBubbleLocked(false)
                                handleHoveredSemanticBlockChange(null)
                              }}>
                              <TranslationBubbleHeader onMouseDown={handleTranslationBubbleDragStart}>
                                <TranslationLabel>{t('references.viewer.translation.label')}</TranslationLabel>
                                <TranslationBubbleActions>
                                  <Tooltip
                                    title={
                                      activeTranslationBubble.pinned
                                        ? t('references.viewer.translation.unpin')
                                        : t('references.viewer.translation.pin')
                                    }>
                                    <TranslationBubbleActionButton
                                      type="button"
                                      onMouseDown={(event) => event.stopPropagation()}
                                      onClick={toggleTranslationBubblePin}>
                                      {activeTranslationBubble.pinned ? (
                                        <PushPinSlash size={14} />
                                      ) : (
                                        <PushPin size={14} />
                                      )}
                                    </TranslationBubbleActionButton>
                                  </Tooltip>
                                  <Tooltip title={t('references.viewer.translation.decrease_font')}>
                                    <TranslationBubbleActionButton
                                      type="button"
                                      onMouseDown={(event) => event.stopPropagation()}
                                      onClick={decreaseTranslationFontSize}
                                      disabled={translationBubblePrefs.fontSize <= TRANSLATION_BUBBLE_MIN_FONT_SIZE}>
                                      <Minus size={14} />
                                    </TranslationBubbleActionButton>
                                  </Tooltip>
                                  <Tooltip
                                    title={t('references.viewer.translation.font_size', {
                                      size: translationBubblePrefs.fontSize
                                    })}>
                                    <TranslationBubbleActionButton
                                      type="button"
                                      onMouseDown={(event) => event.stopPropagation()}
                                      onClick={resetTranslationBubblePrefs}>
                                      <ArrowClockwise size={14} />
                                    </TranslationBubbleActionButton>
                                  </Tooltip>
                                  <Tooltip title={t('references.viewer.translation.increase_font')}>
                                    <TranslationBubbleActionButton
                                      type="button"
                                      onMouseDown={(event) => event.stopPropagation()}
                                      onClick={increaseTranslationFontSize}
                                      disabled={translationBubblePrefs.fontSize >= TRANSLATION_BUBBLE_MAX_FONT_SIZE}>
                                      <Plus size={14} />
                                    </TranslationBubbleActionButton>
                                  </Tooltip>
                                  <Tooltip title={t('references.viewer.translation.close')}>
                                    <TranslationBubbleActionButton
                                      type="button"
                                      onMouseDown={(event) => event.stopPropagation()}
                                      onClick={closeTranslationBubble}>
                                      <X size={14} />
                                    </TranslationBubbleActionButton>
                                  </Tooltip>
                                </TranslationBubbleActions>
                              </TranslationBubbleHeader>
                              <TranslationText
                                onMouseDown={() => {
                                  temporarySelectionLockRef.current = true
                                  setTemporarySelectionLock(true)
                                }}
                                onMouseLeave={clearTranslationSentenceHighlight}>
                                <TranslationSentenceContent
                                  text={activeTranslationBubble.text}
                                  onSentenceEnter={handleTranslationSentenceEnter}
                                  onSentenceLeave={clearTranslationSentenceHighlight}
                                />
                              </TranslationText>
                              <TranslationBubbleResizeHandle
                                role="separator"
                                aria-orientation="horizontal"
                                title={t('references.viewer.translation.resize')}
                                onMouseDown={(event) => {
                                  event.stopPropagation()
                                  handleTranslationBubbleResizeStart(event)
                                }}
                              />
                            </TranslationBubble>
                          </OverlayLayer>,
                          document.body
                        )
                      : null}

                    {(studyMarkdownViewerOpen || activeStudyDetailBlock) && (
                      <Drawer
                        open={studyMarkdownViewerOpen || Boolean(activeStudyDetailBlock)}
                        title={renderStudyDrawerTitle()}
                        placement={studyDrawerPlacement}
                        width={
                          isVerticalDrawerPlacement(studyDrawerPlacement)
                            ? undefined
                            : clampStudyDrawerSize(studyDrawerWidth, studyDrawerPlacement)
                        }
                        height={
                          isVerticalDrawerPlacement(studyDrawerPlacement)
                            ? clampStudyDrawerSize(studyDrawerWidth, studyDrawerPlacement)
                            : undefined
                        }
                        mask={false}
                        getContainer={false}
                        onClose={() => {
                          setStudyMarkdownViewerOpen(false)
                          setActiveStudyCardId(null)
                          setStudySelectionMenu(null)
                        }}
                        rootStyle={{ position: 'absolute' }}
                        styles={{
                          header: {
                            background: 'var(--color-background)',
                            color: 'var(--color-text)',
                            borderBottom:
                              '1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%)'
                          },
                          body: {
                            padding: 0,
                            background: 'var(--color-background)',
                            color: 'var(--color-text)',
                            display: 'flex',
                            flexDirection: 'column',
                            overflow: 'hidden'
                          },
                          content: {
                            background: 'var(--color-background)',
                            color: 'var(--color-text)'
                          }
                        }}>
                        <DrawerBodyShell>
                          <DrawerResizeHandle
                            $placement={studyDrawerPlacement}
                            onMouseDown={handleStudyDrawerResizeStart}
                            aria-hidden="true"
                          />
                          {activeStudyDetailBlock ? (
                            <DrawerMarkdownWrap
                              $placement={studyDrawerPlacement}
                              ref={studyDrawerWrapRef}
                              onClick={() => setStudySelectionMenu(null)}
                              onContextMenu={handleStudyDrawerContextMenu}
                              onMouseUp={handleStudyDrawerMouseUp}>
                              {studySelectionMenu ? (
                                <SelectionMenu style={{ left: studySelectionMenu.x, top: studySelectionMenu.y }}>
                                  <SelectionMenuButton type="button" onClick={handleAddStudySelectionToChat}>
                                    {t('references.viewer.selection.add_to_chat')}
                                  </SelectionMenuButton>
                                  <SelectionMenuButton
                                    type="button"
                                    onClick={() => void handleInterpretStudySelection()}>
                                    {t('references.viewer.action.ai_interpret')}
                                  </SelectionMenuButton>
                                </SelectionMenu>
                              ) : null}
                              <Markdown
                                block={activeStudyDetailBlock}
                                forceCodeImageTools
                                forceMathRendering
                                forceMathEngine="KaTeX"
                                forceMathSingleDollar
                              />
                            </DrawerMarkdownWrap>
                          ) : (
                            <DrawerEmptyState>
                              <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description={t('references.viewer.study.markdown_empty')}
                              />
                            </DrawerEmptyState>
                          )}
                        </DrawerBodyShell>
                      </Drawer>
                    )}
                  </ReaderStage>
                  {activeReadingNote && (
                    <Drawer
                      open={Boolean(activeReadingNote)}
                      title={renderReadingNoteDrawerTitle()}
                      placement={readingNoteDrawerPlacement}
                      width={
                        isVerticalDrawerPlacement(readingNoteDrawerPlacement)
                          ? undefined
                          : clampReadingNoteDrawerSize(readingNoteDrawerWidth, readingNoteDrawerPlacement)
                      }
                      height={
                        isVerticalDrawerPlacement(readingNoteDrawerPlacement)
                          ? clampReadingNoteDrawerSize(readingNoteDrawerWidth, readingNoteDrawerPlacement)
                          : undefined
                      }
                      mask={false}
                      getContainer={false}
                      onClose={() => setActiveReadingNoteId(null)}
                      rootStyle={{ position: 'absolute' }}
                      styles={{
                        header: {
                          background: 'var(--color-background)',
                          color: 'var(--color-text)',
                          borderBottom:
                            '1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%)'
                        },
                        body: {
                          padding: 0,
                          background: 'var(--color-background)',
                          color: 'var(--color-text)',
                          display: 'flex',
                          flexDirection: 'column',
                          overflow: 'hidden'
                        },
                        content: {
                          background: 'var(--color-background)',
                          color: 'var(--color-text)'
                        }
                      }}>
                      <DrawerBodyShell>
                        <DrawerResizeHandle
                          $placement={readingNoteDrawerPlacement}
                          onMouseDown={handleReadingNoteDrawerResizeStart}
                          aria-hidden="true"
                        />
                        <ReadingNoteEditorWrap $placement={readingNoteDrawerPlacement}>
                          <AffineNoteEditor
                            editorKey={activeReadingNote.id}
                            noteId={activeReadingNote.id}
                            markdown={activeReadingNote.markdown}
                            snapshotJson={activeReadingNote.affineSnapshotJson}
                            blockLinks={activeReadingNoteBlockLinks}
                            sourcePanelPlacement="hidden"
                            imageAssetDirectory={buildReadingNoteAssetDirectory({
                              projectDataPath: project?.dataPath,
                              noteId: activeReadingNote.id
                            })}
                            onChange={handleReadingNoteMarkdownChange}
                            onNavigateBlock={navigateToReadingNoteBlock}
                            onSelectionMenuAction={(_, text) => handleAddReadingNoteSelectionToChat(text)}
                          />
                        </ReadingNoteEditorWrap>
                      </DrawerBodyShell>
                    </Drawer>
                  )}
                </ReaderPanel>
              </Splitter.Panel>
              <Splitter.Panel size={assistantPanelWidth} min={300} max="45%">
                <ChatPanel>
                  <ModuleChatPanel
                    ref={chatPanelRef}
                    projectId={projectId}
                    moduleType="references"
                    sessionScopeKey={`reference:${reference.id}`}
                    sessionScopeLabel={reference.title || t('references.viewer.context.current_reference')}
                    selectedContext={selectedContext}
                    selectedContextTitle={
                      activeReadingNote
                        ? t('references.viewer.context.current_note')
                        : t('references.viewer.context.current_reference')
                    }
                    contextPromptBuilder={buildReferenceContextPrompt}
                    onAssistantTurnSettled={handleAssistantTurnSettled}
                    quickPhrases={READER_QUICK_PHRASES}
                  />
                </ChatPanel>
              </Splitter.Panel>
            </Splitter>
          </ReaderWorkspace>
        </Splitter.Panel>
      </ReaderPageSplitter>
    </PageShell>
  )
}

const ReferenceViewerPage: FC = () => {
  return <ReferenceViewerPageContent />
}

export default ReferenceViewerPage

const PageShell = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  padding: 0;
  background: var(--color-background);
`

const ReaderPageSplitter = styled(Splitter)`
  width: 100%;
  height: 100%;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);

  .ant-splitter-panel {
    min-width: 0;
    min-height: 0;
  }

  .ant-splitter-bar {
    background: transparent;
  }

  .ant-splitter-bar-dragger::before {
    width: 1px;
    background: color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  }
`

const BasePanel = styled.div`
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
`

const OutlinePanel = styled(BasePanel)<{ $collapsed?: boolean }>`
  padding: ${({ $collapsed }) => ($collapsed ? '12px 8px' : '16px 14px 14px')};
  background: color-mix(in srgb, var(--color-background-soft) 94%, var(--color-primary) 6%);
  border-right: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
`

const ReaderPanel = styled(BasePanel)`
  position: relative;
  padding: 0;
  gap: 0;
  background: var(--color-background);
`

const ReaderWorkspace = styled.div`
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);
`

const ChatPanel = styled(BasePanel)`
  padding: 0;
  min-width: 0;
  background: color-mix(in srgb, var(--color-background) 98%, var(--color-background-soft) 2%);
`

const PanelHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
`

/* gives way to the buttons beside it: long labels end in an ellipsis */
const ReaderModeSwitch = styled(Segmented)`
  min-width: 0;

  .ant-segmented-group,
  .ant-segmented-item,
  .ant-segmented-item-label {
    min-width: 0;
  }

  .ant-segmented-item-label {
    display: inline-flex;
    align-items: center;
  }
`

const ReaderModeLabel = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;

  svg {
    flex-shrink: 0;
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const PanelHeaderActions = styled.div`
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
`

const PanelIconButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-2);
  cursor: pointer;
  transition:
    background 0.18s ease,
    color 0.18s ease;

  &:hover {
    background: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary) 18%);
    color: var(--color-text);
  }
`

const CollapsedOutlineRail = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding-top: 6px;
`

const OutlineTree = styled.div`
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding-top: 10px;
`

const OutlineNode = styled.div`
  display: flex;
  flex-direction: column;
`

const OutlineRow = styled.div<{ $active?: boolean; $depth: number }>`
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 8px 8px ${({ $depth }) => 8 + $depth * 14}px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-2);
  text-align: left;
  cursor: pointer;
  transition:
    background 0.18s ease,
    color 0.18s ease,
    transform 0.18s ease;

  &:hover {
    background: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary) 18%);
    color: var(--color-text);
  }

  &:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--color-primary) 65%, white 35%);
    outline-offset: 2px;
  }

  ${({ $active }) =>
    $active
      ? css`
          background: color-mix(in srgb, var(--color-background-soft) 70%, var(--color-primary) 30%);
          color: var(--color-primary-active);
          transform: translateX(1px);
        `
      : ''}
`

const OutlineToggle = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
`

const OutlineSpacer = styled.div`
  width: 18px;
  height: 18px;
`

const OutlineTitle = styled.div`
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.55;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const OutlinePage = styled.div`
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-3);
`

const OutlineEmpty = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 18px 4px;
`

const ReadingNotesPane = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 10px;
  padding-top: 10px;
`

const ReadingNotesToolbar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-background) 94%, var(--color-primary) 6%);
`

const ReadingNotesHint = styled.div`
  min-width: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--color-text-2);
`

const ReadingNotesList = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 8px;
  overflow: auto;
  padding-right: 2px;
`

const ReadingNoteItem = styled.div<{ $active?: boolean }>`
  width: 100%;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  border-radius: 8px;
  background: var(--color-background);
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background 0.18s ease,
    transform 0.18s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 44%, var(--color-border) 56%);
    background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%);
    transform: translateX(1px);
  }

  ${({ $active }) =>
    $active
      ? css`
          border-color: color-mix(in srgb, var(--color-primary) 68%, var(--color-border) 32%);
          background: color-mix(in srgb, var(--color-background-soft) 74%, var(--color-primary) 26%);
        `
      : ''}
`

const ReadingNoteTitle = styled.div`
  min-width: 0;
  overflow: hidden;
  color: var(--color-text);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const StudyCardButton = styled.button<{ $active?: boolean; $depth: number }>`
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: calc(100% - ${({ $depth }) => $depth * 14}px);
  margin: 8px 0 0 ${({ $depth }) => 8 + $depth * 14}px;
  padding: 12px;
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-background) 96%, var(--color-primary) 4%);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background 0.18s ease,
    transform 0.18s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--color-border) 66%, var(--color-primary) 34%);
    background: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary) 18%);
    transform: translateX(1px);
  }

  ${({ $active }) =>
    $active
      ? css`
          border-color: color-mix(in srgb, var(--color-primary) 72%, var(--color-border) 28%);
          background: color-mix(in srgb, var(--color-background-soft) 68%, var(--color-primary) 32%);
        `
      : ''}
`

const StudyCardTitleRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
`

const StudyCardTitle = styled.div`
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text);
`

const StudyCardMeta = styled.div`
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-3);
`

const StudyCardPreview = styled.div`
  font-size: 12px;
  line-height: 1.7;
  color: var(--color-text-2);
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
`

const ReadingNoteDrawerTitle = styled.div`
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
`

const ReadingNoteDrawerTitleText = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;

  span {
    font-size: 11px;
    font-weight: 700;
    color: var(--color-primary);
  }

  strong {
    min-width: 0;
    overflow: hidden;
    color: var(--color-text);
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const ReadingNoteDrawerActions = styled.div`
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
`

const DrawerPlacementControl = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 2px 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-background-soft) 76%, var(--color-background) 24%);

  > span {
    color: var(--color-text-2);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }
`

const ReadingNoteBadgeEditor = styled.div`
  display: flex;
  width: 260px;
  flex-direction: column;
  gap: 10px;
  padding: 2px;
`

const ReadingNoteBadgeEditorRow = styled.div`
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--color-text);
  font-size: 12px;
`

const BadgeColorGrid = styled.div`
  display: inline-flex;
  gap: 6px;
`

const BadgeColorButton = styled.button`
  width: 20px;
  height: 20px;
  border: 2px solid transparent;
  border-radius: 999px;
  cursor: pointer;

  &[data-active='true'] {
    border-color: var(--color-text);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-background) 88%, transparent);
  }
`

const DrawerBodyShell = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: var(--color-background);
`

const ReadingNoteEditorWrap = styled.div<{ $placement: ReaderDrawerPlacement }>`
  position: absolute;
  inset: 0;
  display: flex;
  min-width: 0;
  min-height: 0;
  padding-left: ${({ $placement }) => ($placement === 'right' ? '14px' : '0')};
  padding-right: ${({ $placement }) => ($placement === 'left' ? '14px' : '0')};
  padding-top: ${({ $placement }) => ($placement === 'bottom' ? '14px' : '0')};
  padding-bottom: ${({ $placement }) => ($placement === 'top' ? '14px' : '0')};
  overflow: hidden;
`

const DrawerMarkdownWrap = styled.div<{ $placement: ReaderDrawerPlacement }>`
  position: absolute;
  inset: 0;
  height: 100%;
  overflow: auto;
  padding: ${({ $placement }) =>
    $placement === 'right'
      ? '16px 16px 16px 22px'
      : $placement === 'left'
        ? '16px 22px 16px 16px'
        : $placement === 'bottom'
          ? '22px 16px 16px'
          : '16px 16px 22px'};
  color: var(--color-text);
  overscroll-behavior: contain;
`

const DrawerResizeHandle = styled.div<{ $placement: ReaderDrawerPlacement }>`
  position: absolute;
  ${({ $placement }) =>
    $placement === 'right'
      ? css`
          top: 0;
          bottom: 0;
          left: 0;
          width: 16px;
          cursor: col-resize;
        `
      : $placement === 'left'
        ? css`
            top: 0;
            right: 0;
            bottom: 0;
            width: 16px;
            cursor: col-resize;
          `
        : $placement === 'bottom'
          ? css`
              top: 0;
              right: 0;
              left: 0;
              height: 16px;
              cursor: row-resize;
            `
          : css`
              right: 0;
              bottom: 0;
              left: 0;
              height: 16px;
              cursor: row-resize;
            `}
  z-index: 3;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  background: ${({ $placement }) =>
    $placement === 'right'
      ? 'linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 16%, transparent) 0%, color-mix(in srgb, var(--color-primary) 8%, transparent) 52%, transparent 100%)'
      : $placement === 'left'
        ? 'linear-gradient(270deg, color-mix(in srgb, var(--color-primary) 16%, transparent) 0%, color-mix(in srgb, var(--color-primary) 8%, transparent) 52%, transparent 100%)'
        : $placement === 'bottom'
          ? 'linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 16%, transparent) 0%, color-mix(in srgb, var(--color-primary) 8%, transparent) 52%, transparent 100%)'
          : 'linear-gradient(0deg, color-mix(in srgb, var(--color-primary) 16%, transparent) 0%, color-mix(in srgb, var(--color-primary) 8%, transparent) 52%, transparent 100%)'};
  transition:
    background 0.18s ease,
    opacity 0.18s ease;

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    background: ${({ $placement }) =>
      $placement === 'right'
        ? 'linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 100%)'
        : $placement === 'left'
          ? 'linear-gradient(270deg, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 100%)'
          : $placement === 'bottom'
            ? 'linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 100%)'
            : 'linear-gradient(0deg, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 100%)'};
    opacity: 0.88;
    transition: opacity 0.18s ease;
  }

  &::after {
    content: '';
    position: absolute;
    ${({ $placement }) =>
      $placement === 'right'
        ? css`
            top: 0;
            bottom: 0;
            left: 5px;
            width: 3px;
          `
        : $placement === 'left'
          ? css`
              top: 0;
              right: 5px;
              bottom: 0;
              width: 3px;
            `
          : $placement === 'bottom'
            ? css`
                top: 5px;
                right: 0;
                left: 0;
                height: 3px;
              `
            : css`
                right: 0;
                bottom: 5px;
                left: 0;
                height: 3px;
              `}
    border-radius: 999px;
    background: ${({ $placement }) =>
      $placement === 'left' || $placement === 'right'
        ? 'linear-gradient(180deg, color-mix(in srgb, var(--color-border) 52%, var(--color-primary) 48%) 0%, color-mix(in srgb, var(--color-primary) 78%, white 22%) 50%, color-mix(in srgb, var(--color-border) 52%, var(--color-primary) 48%) 100%)'
        : 'linear-gradient(90deg, color-mix(in srgb, var(--color-border) 52%, var(--color-primary) 48%) 0%, color-mix(in srgb, var(--color-primary) 78%, white 22%) 50%, color-mix(in srgb, var(--color-border) 52%, var(--color-primary) 48%) 100%)'};
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--color-background) 30%, var(--color-primary) 70%),
      0 0 14px color-mix(in srgb, var(--color-primary) 26%, transparent);
    opacity: 0.96;
    transition:
      transform 0.18s ease,
      box-shadow 0.18s ease,
      opacity 0.18s ease;
  }

  &:hover {
    background: ${({ $placement }) =>
      $placement === 'right'
        ? 'linear-gradient(90deg, color-mix(in srgb, var(--color-primary) 20%, transparent) 0%, color-mix(in srgb, var(--color-primary) 10%, transparent) 58%, transparent 100%)'
        : $placement === 'left'
          ? 'linear-gradient(270deg, color-mix(in srgb, var(--color-primary) 20%, transparent) 0%, color-mix(in srgb, var(--color-primary) 10%, transparent) 58%, transparent 100%)'
          : $placement === 'bottom'
            ? 'linear-gradient(180deg, color-mix(in srgb, var(--color-primary) 20%, transparent) 0%, color-mix(in srgb, var(--color-primary) 10%, transparent) 58%, transparent 100%)'
            : 'linear-gradient(0deg, color-mix(in srgb, var(--color-primary) 20%, transparent) 0%, color-mix(in srgb, var(--color-primary) 10%, transparent) 58%, transparent 100%)'};
  }

  &:hover::before {
    opacity: 1;
  }

  &:hover::after {
    transform: ${({ $placement }) =>
      $placement === 'right'
        ? 'translateX(1px)'
        : $placement === 'left'
          ? 'translateX(-1px)'
          : $placement === 'bottom'
            ? 'translateY(1px)'
            : 'translateY(-1px)'};
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--color-background) 18%, var(--color-primary) 82%),
      0 0 18px color-mix(in srgb, var(--color-primary) 34%, transparent);
  }
`

const SelectionMenu = styled.div`
  position: fixed;
  z-index: 8;
  display: inline-flex;
  gap: 6px;
  padding: 6px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-background);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
`

const SelectionMenuButton = styled.button`
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  border-radius: 8px;
  background: var(--color-background-soft);
  color: var(--color-text);
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-background-soft) 80%, var(--color-primary) 20%);
  }
`

const DrawerEmptyState = styled.div`
  position: absolute;
  inset: 0;
  min-height: 220px;
  padding: 24px 16px 24px 22px;
  display: flex;
  align-items: center;
  justify-content: center;
`

const ReaderTopBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 46px;
  padding: 6px 10px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  background: color-mix(in srgb, var(--color-background) 98%, var(--color-background-soft) 2%);
`

const PdfToolbarHost = styled.div`
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  overflow: hidden;
`

const ReaderQuickToggles = styled.div`
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
`

const ReaderQuickToggle = styled.div`
  display: inline-flex;
  min-height: 30px;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  border-radius: 999px;
  background: var(--color-background);
  color: var(--color-text-3);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;

  &[data-active='true'] {
    border-color: color-mix(in srgb, var(--color-primary) 44%, var(--color-border) 56%);
    background: color-mix(in srgb, var(--color-primary) 10%, var(--color-background) 90%);
    color: var(--color-primary);
  }

  .ant-switch {
    flex: 0 0 auto;
  }
`

const ReaderActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
`

const ReaderActionMenu = styled.div`
  display: flex;
  min-width: 188px;
  flex-direction: column;
  gap: 8px;
`

const ReaderActionSwitchRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
`

const ReaderActionMenuLabel = styled.span`
  font-size: 12px;
  color: var(--color-text-3);
`

const ReaderActionMenuDivider = styled.div`
  height: 1px;
  background: color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
`

const ReaderActionMenuButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 10px;
  background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary) 12%);
  color: var(--color-text-1);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--color-background-soft) 74%, var(--color-primary) 26%);
  }

  &:disabled {
    opacity: 0.56;
    cursor: not-allowed;
  }
`

const MetaChip = styled.div`
  padding: 0 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-background-soft) 86%, var(--color-primary) 14%);
  font-size: 12px;
  line-height: 28px;
  color: var(--color-text-3);
`

const WarningChip = styled(MetaChip)`
  background: color-mix(in srgb, #fff7e6 82%, var(--color-background) 18%);
  color: #ad6800;
`

const ReaderBanner = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  background: color-mix(in srgb, var(--color-background-soft) 96%, var(--color-primary) 4%);
  font-size: 12px;
  line-height: 1.75;
  color: var(--color-text-2);
`

const ReaderStage = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 0;
  border-radius: 0;
  background: color-mix(in srgb, var(--color-background-soft) 97%, black 3%);
`

const PdfStage = styled.div`
  position: absolute;
  inset: 0;
`

const StageEmpty = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
`

const OverlayLayer = styled.div`
  position: fixed;
  inset: 0;
  z-index: 1000;
  pointer-events: none;
`

const SelectionHintCard = styled.div`
  position: absolute;
  right: 18px;
  bottom: 18px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-width: 260px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  background: color-mix(in srgb, var(--color-background) 97%, var(--color-primary) 3%);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.12);
  font-size: 12px;
  line-height: 1.7;
  color: var(--color-text-2);
`

const SelectionHintTitle = styled.div`
  font-size: 12px;
  font-weight: 700;
  color: var(--color-text);
`

const SelectionHintClose = styled.button`
  position: absolute;
  top: 8px;
  right: 8px;
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-background-soft) 86%, var(--color-primary) 14%);
    color: var(--color-text-2);
  }
`

const TranslationBubble = styled.div`
  position: absolute;
  z-index: 4;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  background: color-mix(in srgb, var(--color-background) 97%, var(--color-primary) 3%);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.12);
  overflow: hidden;
  pointer-events: auto;
`

const TranslationBubbleHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: move;
  user-select: none;
`

const TranslationBubbleActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;
`

const TranslationBubbleActionButton = styled.button`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--color-text-3);
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-background-soft) 84%, var(--color-primary) 16%);
    color: var(--color-text-1);
  }

  &:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
`

const TranslationLabel = styled.div`
  font-size: 11px;
  font-weight: 700;
  color: var(--color-primary);
`

const TranslationText = styled.div`
  margin-top: 6px;
  flex: 1 1 auto;
  min-height: 0;
  line-height: 1.78;
  color: var(--color-text-2);
  overflow-wrap: anywhere;
  overflow: auto;
  user-select: text;
  -webkit-user-select: text;
  font-size: inherit;

  p {
    margin: 0 0 8px;
  }

  p:last-child {
    margin-bottom: 0;
  }

  ul,
  ol {
    margin: 6px 0 0 18px;
    padding: 0;
  }

  li + li {
    margin-top: 4px;
  }

  pre,
  code {
    font-size: 11px;
  }

  pre {
    margin: 8px 0 0;
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--color-background-soft) 92%, black 8%);
    overflow: auto;
  }

  .katex-display {
    margin: 10px 0;
    overflow-x: auto;
    overflow-y: hidden;
  }

  .katex {
    font-size: 1em;
  }
`

const TranslationSentenceSpan = styled.span`
  border-radius: 4px;
  transition:
    background 120ms ease,
    color 120ms ease;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 13%, transparent);
    color: var(--color-text-1);
  }

  & + & {
    margin-left: 0.08em;
  }
`

const TranslationBubbleResizeHandle = styled.div`
  align-self: flex-end;
  width: 16px;
  height: 16px;
  margin-top: 8px;
  border-right: 2px solid color-mix(in srgb, var(--color-border) 70%, var(--color-primary) 30%);
  border-bottom: 2px solid color-mix(in srgb, var(--color-border) 70%, var(--color-primary) 30%);
  border-radius: 0 0 8px 0;
  cursor: se-resize;
  opacity: 0.65;
`

const CenteredState = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 24px;
`

const GateStateCard = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 420px;
  padding: 28px 24px;
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  border-radius: 16px;
  background: color-mix(in srgb, var(--color-background) 97%, var(--color-primary) 3%);
  text-align: center;
`

const GateStateTitle = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: var(--color-text);
`

const GateStateDescription = styled.div`
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-2);
`

const GateProgressWrap = styled.div`
  width: min(340px, 100%);
  margin-top: 2px;

  .ant-progress-text {
    color: var(--color-text-2);
    font-size: 12px;
  }

  [theme-mode='dark'] & .ant-progress-text {
    color: rgba(226, 232, 240, 0.72);
  }
`
