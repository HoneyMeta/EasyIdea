/**
 * Report Page - 一秒Report (PPT)
 * 完整实现需求：
 * - 子项管理（Main主汇报PPT + 文献PPT）
 * - AI综合一秒灵感/编程/Writing/数据Hub/参考文献生成HTML
 * - 用户批注HTML元素（支持元素级别选择）→ AI修改
 * - 生成演讲稿 → PptxGenJS导出真正PPT
 * - 与作者列表联动
 */
import { loggerService } from '@logger'
import {
  BookOpen,
  CaretRight,
  Chat,
  Check,
  Cursor,
  Download,
  Eye,
  EyeSlash,
  FileText,
  Layout,
  MagicWand,
  Microphone,
  Palette,
  Plus,
  Presentation,
  Sparkle,
  TextAa,
  Trash,
  User
} from '@phosphor-icons/react'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import {
  consumeReportAssistantSeed,
  isReportSeedStorageKey,
  REPORT_SEED_EVENT
} from '@renderer/services/ReportSeedService'
import { getReportTourSteps } from '@renderer/services/tour'
import { useAppSelector } from '@renderer/store'
import type { Reference, ReportItem } from '@renderer/types/easyidea'
import type { SelectedSkillReference } from '@renderer/types/plugin'
import type { MenuProps } from 'antd'
import {
  Badge,
  Button,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  List,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Splitter,
  Tag,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { CSSProperties, FC } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

import { CrossGenerateButton, type CrossGeneratePromptRequest } from '../cross-generate'
import { buildCrossGeneratePromptRequest } from '../cross-generate/crossGeneratePrompts'
import type { OpenCodeMessagePart } from '../plan-mode/openCodeMessageParts'
import type { ChatMode } from '../plan-mode/planTypes'
import ModuleChatPanel, { type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import {
  AnnotationCard,
  ElementAnnotationInput,
  FloatingAnnotationCard,
  PageAnnotationInput
} from './annotationComponents'
import {
  normalizeReportSlideHtmlDocument,
  REPORT_DECK_CANVAS,
  REPORT_DECK_SAVED_EVENT,
  REPORT_DECK_SYNC_VERSION,
  reportExportDeck,
  reportGetDeck,
  reportSaveHtmlDeck,
  reportUpdateHtmlDeckSpeakerNotes
} from './htmlDeckService'
import {
  buildReportElementSelection,
  isPureReportTextElement,
  resolveReportSelectableElement
} from './reportDomSelection'
import { buildReportImagePptModeContextPrompt, REPORT_IMAGE_PPT_WORKFLOW_SKILL } from './reportImagePptMode'
import ReportImagePptModeToggle from './ReportImagePptModeToggle'
import {
  CUSTOM_REPORT_STYLE_ID,
  getReportStyleDisplayDescription,
  getReportStyleDisplayName,
  getReportStylePreset,
  normalizeReportStyleId,
  REPORT_STYLE_PRESETS
} from './reportStyles'
import {
  htmlSlidesToSlides,
  SlideEditor,
  useAiSlideGeneration,
  useEditorStateStore,
  useHistoryStore,
  useSlideDataStore
} from './slideEditor'
import { parseGeneratedHtml } from './templateService'

const logger = loggerService.withContext('ReportPage')
const REPORT_UI_SELECTION_ATTR = 'data-easyidea-ui-selection-id'
const REPORT_START_TEXT_EDIT_EVENT = 'easyidea:report-start-text-edit'
const REPORT_SILENT_SAVE_DEBOUNCE_MS = 700
const REPORT_NOTES_SAVE_DEBOUNCE_MS = 800
const REPORT_PREVIEW_HORIZONTAL_GUTTER_PX = 8
const REPORT_CLICK_SELECT_DELAY_MS = 420
const REPORT_SLIDE_UNDO_LIMIT = 40
const REPORT_OFFICIAL_SAVE_PROMPT_RULES = [
  '## Report HTML deck 保存硬规则',
  '- 当前报告的最终修改必须通过报告工具落库：report_patch_html_slide / report_replace_slide / report_save_html_slide / report_save_html_deck。',
  '- 小范围改颜色、字号、文本或属性时，优先使用 report_patch_html_slide，不要为了一个局部样式改动重构整页 HTML。',
  '- 禁止用 OpenCode 通用文件工具（Grep / Read / Edit / MultiEdit / Write / Bash）或 file_* 直接读写 reports/**/deck/** 正式文件作为最终修改结果。',
  '- 没有元素 id、局部工具不适配、或只是改某个 HTML 片段时：先用 report_get_deck(includeHtml=true) 获取当前页完整 HTML，改完整 slideHtml 后调用 report_replace_slide。',
  '- 保存工具成功后必须再调用 report_get_slides 或 report_get_slide_details 校验目标页；只改临时文件、只改磁盘 HTML、或未校验目标页，都不能宣称完成。'
].join('\n')

const REPORT_MUTATION_TOOL_NAMES = new Set(
  [
    'report_save_html_deck',
    'report_save_html_slide',
    'report_replace_slide',
    'report_patch_html_slide',
    'report_bind_slide_asset',
    'report_update_slide_elements',
    'EasyideaDomainReportSaveHtmlDeck',
    'EasyideaDomainReportSaveHtmlSlide',
    'EasyideaDomainReportReplaceSlide',
    'EasyideaDomainReportPatchHtmlSlide',
    'EasyideaDomainReportBindSlideAsset',
    'EasyideaDomainReportUpdateSlideElements'
  ].map((name) => normalizeReportToolToken(name))
)

const REPORT_RAW_FILE_MUTATION_TOOL_NAMES = new Set(
  [
    'Edit',
    'MultiEdit',
    'Write',
    'NotebookEdit',
    'Bash',
    'Shell',
    'file_write',
    'file_replace',
    'file_create',
    'file_append',
    'file_delete',
    'terminal_exec'
  ].map((name) => normalizeReportToolToken(name))
)

type PendingReportInternalTask = {
  visiblePrompt: string
  internalSystemPrompt: string
}

function stringifySlideEditorDeckState(): string {
  const store = useSlideDataStore.getState()
  return JSON.stringify({
    slides: store.slides,
    theme: store.theme,
    deckSyncVersion: REPORT_DECK_SYNC_VERSION
  })
}

function sanitizeReportExportFileName(value: string | undefined, fallback: string): string {
  const normalized = String(value || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return normalized || fallback
}

function getReportExportFileName(title: string | undefined, format: 'pptx' | 'pdf' | 'html'): string {
  const safeTitle = sanitizeReportExportFileName(title, '演示文稿')
  return `${safeTitle}.${format}`
}

function normalizeReportToolToken(value: string): string {
  return value.replace(/[^a-z0-9]/gi, '').toLowerCase()
}

function isReportMutationToolName(toolName: string | undefined): boolean {
  if (!toolName) return false
  const normalized = normalizeReportToolToken(toolName)
  return (
    REPORT_MUTATION_TOOL_NAMES.has(normalized) ||
    (/report/.test(normalized) &&
      /(savehtmldeck|savehtmlslide|replaceslide|patchhtmlslide|bindslideasset|updateslideelements)/.test(normalized))
  )
}

function isRawReportFileMutationToolName(toolName: string | undefined): boolean {
  if (!toolName) return false
  return REPORT_RAW_FILE_MUTATION_TOOL_NAMES.has(normalizeReportToolToken(toolName))
}

function isReportDeckFilePath(value: string): boolean {
  const normalized = value.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('/reports/') && normalized.includes('/deck/')
}

function collectStringValues(value: unknown, depth = 0): string[] {
  if (depth > 3 || value == null) return []
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap((item) => collectStringValues(item, depth + 1))
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap((item) => collectStringValues(item, depth + 1))
  }
  return []
}

function readReportToolOutputSuccess(output: unknown): boolean | undefined {
  if (output == null) return undefined
  if (typeof output === 'object' && 'success' in output) {
    return Boolean((output as { success?: unknown }).success)
  }
  if (typeof output === 'object' && 'error' in output) {
    return false
  }
  if (typeof output !== 'string') return undefined
  try {
    const parsed = JSON.parse(output) as unknown
    if (parsed && typeof parsed === 'object' && 'success' in parsed) {
      return Boolean((parsed as { success?: unknown }).success)
    }
    if (parsed && typeof parsed === 'object' && 'error' in parsed) {
      return false
    }
  } catch {
    return undefined
  }
  return undefined
}

function hasReportMutationToolCall(parts: OpenCodeMessagePart[] | undefined): boolean {
  return Boolean(parts?.some((part) => part.type === 'tool' && isReportMutationToolName(part.toolName)))
}

function hasSuccessfulReportMutationToolCall(parts: OpenCodeMessagePart[] | undefined): boolean {
  return Boolean(
    parts?.some((part) => {
      if (part.type !== 'tool' || !isReportMutationToolName(part.toolName)) return false
      if (part.status === 'error' || part.error) return false
      const success = readReportToolOutputSuccess(part.output)
      return part.status === 'done' && success !== false
    })
  )
}

function hasRawReportDeckMutation(
  parts: OpenCodeMessagePart[] | undefined,
  changedFiles: string[] | undefined
): boolean {
  if (changedFiles?.some(isReportDeckFilePath)) return true
  return Boolean(
    parts?.some((part) => {
      if (part.type !== 'tool' || !isRawReportFileMutationToolName(part.toolName)) return false
      return collectStringValues(part.input).some(isReportDeckFilePath)
    })
  )
}

function getReportExportFilters(format: 'pptx' | 'pdf' | 'html') {
  if (format === 'pptx') return [{ name: 'PowerPoint', extensions: ['pptx'] }]
  if (format === 'pdf') return [{ name: 'PDF', extensions: ['pdf'] }]
  return [{ name: 'HTML', extensions: ['html'] }]
}

function toReportPreviewBaseHref(deckDir: string | undefined): string | undefined {
  const normalized = String(deckDir || '')
    .replace(/\\/g, '/')
    .replace(/\/?$/, '/slides/')
  if (!normalized) return undefined
  if (/^[a-zA-Z]:\//.test(normalized)) return encodeURI(`file:///${normalized}`)
  if (normalized.startsWith('/')) return encodeURI(`file://${normalized}`)
  return undefined
}

function getReportPreviewHeadInjection(baseHref?: string): string {
  const baseTag = baseHref ? `<base href="${baseHref}">` : ''
  return `${baseTag}<style id="easyidea-preview-style">
    body * { cursor: move; }
    body:not([data-easyidea-text-editing="true"]) * {
      user-select: none !important;
      -webkit-user-select: none !important;
    }
    body [contenteditable="true"], body [contenteditable="true"] * {
      cursor: text !important;
      user-select: text !important;
      -webkit-user-select: text !important;
    }
    .element-selected{outline:2px solid #1677ff!important;outline-offset:2px!important}
  </style>`
}

function buildReportSlideFrameSrcDoc(html: string, baseHref?: string): string {
  const source = normalizeReportSlideHtmlDocument({ html: String(html || ''), title: 'EasyIdea Slide' })
  const headInjection = getReportPreviewHeadInjection(baseHref)
  if (/<\/head>/i.test(source)) return source.replace(/<\/head>/i, `${headInjection}</head>`)
  return source.replace(/<html([^>]*)>/i, `<html$1><head>${headInjection}</head>`)
}

function serializeReportPreviewDocument(doc: Document): string {
  const cloned = doc.documentElement.cloneNode(true) as HTMLElement
  cloned.querySelector('#easyidea-preview-style')?.remove()
  cloned.querySelector('body')?.removeAttribute('data-easyidea-text-editing')
  cloned.querySelectorAll('.element-selected').forEach((element) => element.classList.remove('element-selected'))
  cloned.querySelectorAll(`[${REPORT_UI_SELECTION_ATTR}]`).forEach((element) => {
    element.removeAttribute(REPORT_UI_SELECTION_ATTR)
  })
  cloned.querySelectorAll('[contenteditable]').forEach((element) => element.removeAttribute('contenteditable'))
  cloned.querySelectorAll('[spellcheck]').forEach((element) => element.removeAttribute('spellcheck'))
  cloned
    .querySelectorAll('[data-easyidea-editable]')
    .forEach((element) => element.removeAttribute('data-easyidea-editable'))
  return `<!DOCTYPE html>\n${cloned.outerHTML}`
}

type ReportSlidePreviewFrameProps = {
  html: string
  baseHref?: string
  index: number
  scale: number
  selected: boolean
  textEditRequest?: ReportTextEditRequest | null
  onSelect: () => void
  onElementSelect: (
    target: Element,
    slideIndex: number,
    wrapper: HTMLElement | null,
    options?: { popover?: 'format' | 'annotation' | null }
  ) => void
  onHtmlCommit?: (slideIndex: number, html: string) => void
  onUndo?: (slideIndex: number) => void
}

type ReportTextEditRequest = {
  requestId: number
  selectionId?: string
  selector?: string
}

type ReportPreviewWindow = Window &
  typeof globalThis & {
    __easyideaStartTextEdit?: (request: ReportTextEditRequest) => boolean
  }

const ReportSlidePreviewFrame: FC<ReportSlidePreviewFrameProps> = ({
  html,
  baseHref,
  index,
  scale,
  selected,
  textEditRequest,
  onSelect,
  onElementSelect,
  onHtmlCommit,
  onUndo
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const activeEditRef = useRef<{ element: HTMLElement; originalHtml: string } | null>(null)
  const editFocusGuardUntilRef = useRef(0)
  const startTextEditRef = useRef<((request: ReportTextEditRequest) => boolean) | null>(null)
  const callbackRef = useRef({
    onSelect,
    onElementSelect,
    onHtmlCommit,
    onUndo
  })
  const dragRef = useRef<{
    element: HTMLElement | SVGElement
    startClientX: number
    startClientY: number
    originLeft: number
    originTop: number
    width: number
    height: number
    boundsWidth: number
    boundsHeight: number
    prepared: boolean
    dragging: boolean
  } | null>(null)
  const suppressClickUntilRef = useRef(0)
  const pendingClickSelectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const srcDoc = useMemo(() => buildReportSlideFrameSrcDoc(html, baseHref), [baseHref, html])
  const shellStyle = useMemo<CSSProperties>(
    () => ({
      transform: scale < 1 ? `scale(${scale})` : undefined,
      outlineColor: selected ? 'var(--color-primary)' : 'transparent',
      outlineStyle: 'solid'
    }),
    [scale, selected]
  )

  useEffect(() => {
    callbackRef.current = {
      onSelect,
      onElementSelect,
      onHtmlCommit,
      onUndo
    }
  }, [onSelect, onElementSelect, onHtmlCommit, onUndo])

  const bindFrameEvents = useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null
    const doc = iframeRef.current?.contentDocument
    const win = iframeRef.current?.contentWindow
    if (!doc || !win) return

    const commitHtml = () => {
      const commit = callbackRef.current.onHtmlCommit
      if (!commit) return
      commit(index, serializeReportPreviewDocument(doc))
    }
    const cancelPendingClickSelect = () => {
      if (pendingClickSelectTimerRef.current) {
        clearTimeout(pendingClickSelectTimerRef.current)
        pendingClickSelectTimerRef.current = null
      }
    }
    const frameWindow = win as ReportPreviewWindow
    const isFrameHtmlElement = (element: Element): element is HTMLElement => element instanceof frameWindow.HTMLElement
    const isFrameMovableElement = (element: Element): element is HTMLElement | SVGElement =>
      element instanceof frameWindow.HTMLElement || element instanceof frameWindow.SVGElement
    const clampDragCoordinate = (value: number, max: number) => Math.max(0, Math.min(value, Math.max(0, max)))
    const resolvePositioningParent = (element: HTMLElement | SVGElement): HTMLElement => {
      if (element instanceof frameWindow.HTMLElement && element.offsetParent instanceof frameWindow.HTMLElement) {
        return element.offsetParent
      }
      let current = element.parentElement
      while (current && current !== doc.body) {
        if (win.getComputedStyle(current).position !== 'static') return current
        current = current.parentElement
      }
      return doc.body
    }
    const resolveEditableTextElement = (element: Element): HTMLElement | null => {
      let current: Element | null = element
      while (current && current !== doc.body && current !== doc.documentElement) {
        if (isPureReportTextElement(current) && isFrameHtmlElement(current)) return current
        current = current.parentElement
      }

      const descendants = Array.from(element.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,span')).filter(
        (candidate): candidate is HTMLElement => isPureReportTextElement(candidate) && isFrameHtmlElement(candidate)
      )
      return descendants.length === 1 ? descendants[0] : null
    }
    const clearEditingAttributes = (element: HTMLElement) => {
      element.removeAttribute('contenteditable')
      element.removeAttribute('spellcheck')
      element.removeAttribute('data-easyidea-editable')
    }
    const finishEditing = (commit: boolean) => {
      const editing = activeEditRef.current
      if (!editing) return
      activeEditRef.current = null
      if (!commit) {
        editing.element.innerHTML = editing.originalHtml
      }
      clearEditingAttributes(editing.element)
      doc.body?.removeAttribute('data-easyidea-text-editing')
      if (commit) commitHtml()
    }
    const startEditing = (target: Element): boolean => {
      const textTarget = resolveEditableTextElement(target)
      if (!textTarget) return false
      if (activeEditRef.current?.element === textTarget) return true
      finishEditing(true)
      callbackRef.current.onElementSelect(textTarget, index, wrapperRef.current, { popover: null })
      doc.body?.setAttribute('data-easyidea-text-editing', 'true')
      textTarget.setAttribute('contenteditable', 'true')
      textTarget.setAttribute('spellcheck', 'false')
      textTarget.setAttribute('data-easyidea-editable', 'true')
      activeEditRef.current = { element: textTarget, originalHtml: textTarget.innerHTML }
      editFocusGuardUntilRef.current = Date.now() + 350
      win.getSelection()?.removeAllRanges()
      textTarget.focus()
      const range = doc.createRange()
      range.selectNodeContents(textTarget)
      range.collapse(false)
      const selection = win.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      return true
    }
    const prepareDrag = () => {
      const drag = dragRef.current
      if (!drag || drag.prepared) return
      const { element } = drag
      const computed = win.getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      const positioningParent = resolvePositioningParent(element)
      const parentRect = positioningParent.getBoundingClientRect()
      const visualLeft = rect.left - parentRect.left + positioningParent.scrollLeft
      const visualTop = rect.top - parentRect.top + positioningParent.scrollTop
      const computedLeft = Number.parseFloat(computed.left || '')
      const computedTop = Number.parseFloat(computed.top || '')
      drag.originLeft = Number.isFinite(computedLeft) && computed.position === 'absolute' ? computedLeft : visualLeft
      drag.originTop = Number.isFinite(computedTop) && computed.position === 'absolute' ? computedTop : visualTop
      drag.width = rect.width
      drag.height = rect.height
      drag.boundsWidth =
        positioningParent === doc.body
          ? REPORT_DECK_CANVAS.renderWidthPx
          : Math.max(positioningParent.clientWidth, parentRect.width)
      drag.boundsHeight =
        positioningParent === doc.body
          ? REPORT_DECK_CANVAS.renderHeightPx
          : Math.max(positioningParent.clientHeight, parentRect.height)
      if (computed.position !== 'absolute') {
        element.style.position = 'absolute'
        element.style.left = `${visualLeft}px`
        element.style.top = `${visualTop}px`
        if (!element.style.width && computed.width !== 'auto') element.style.width = computed.width
        if (!element.style.zIndex) element.style.zIndex = '5'
        drag.originLeft = visualLeft
        drag.originTop = visualTop
      }
      drag.prepared = true
    }
    const clearFrameSelection = () => {
      cancelPendingClickSelect()
      doc.querySelectorAll(`.element-selected,[${REPORT_UI_SELECTION_ATTR}]`).forEach((element) => {
        element.classList.remove('element-selected')
        element.removeAttribute(REPORT_UI_SELECTION_ATTR)
      })
      callbackRef.current.onSelect()
    }
    const isBlankSlideClick = (element: Element | null) => {
      if (!element || element === doc.body || element === doc.documentElement) return true
      return element === doc.body.firstElementChild
    }
    const handleClick = (event: MouseEvent) => {
      if (Date.now() < suppressClickUntilRef.current) {
        event.preventDefault()
        event.stopPropagation()
        cancelPendingClickSelect()
        return
      }
      if (activeEditRef.current) {
        return
      }
      const rawTarget = event.target instanceof frameWindow.Element ? event.target : null
      if (isBlankSlideClick(rawTarget)) {
        clearFrameSelection()
        return
      }
      const target = resolveReportSelectableElement(event.target, doc)
      if (!target) {
        clearFrameSelection()
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.detail >= 2) {
        cancelPendingClickSelect()
        if (startEditing(target)) return
      }
      cancelPendingClickSelect()
      pendingClickSelectTimerRef.current = setTimeout(() => {
        pendingClickSelectTimerRef.current = null
        if (!target.isConnected || activeEditRef.current) return
        callbackRef.current.onElementSelect(target, index, wrapperRef.current)
      }, REPORT_CLICK_SELECT_DELAY_MS)
    }
    const handleDoubleClick = (event: MouseEvent) => {
      const target = resolveReportSelectableElement(event.target, doc)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      cancelPendingClickSelect()
      startEditing(target)
    }
    const handleMouseDown = (event: MouseEvent) => {
      if (activeEditRef.current || event.detail < 2) return
      const target = resolveReportSelectableElement(event.target, doc)
      if (!target) return
      event.preventDefault()
      event.stopPropagation()
      cancelPendingClickSelect()
      startEditing(target)
    }
    const handleSelectStart = (event: Event) => {
      if (activeEditRef.current) return
      event.preventDefault()
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || activeEditRef.current) return
      const target = resolveReportSelectableElement(event.target, doc)
      if (event.detail >= 2) {
        if (target) {
          event.preventDefault()
          event.stopPropagation()
          cancelPendingClickSelect()
          startEditing(target)
        }
        return
      }
      if (!target || !isFrameMovableElement(target)) return
      dragRef.current = {
        element: target,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originLeft: 0,
        originTop: 0,
        width: 0,
        height: 0,
        boundsWidth: REPORT_DECK_CANVAS.renderWidthPx,
        boundsHeight: REPORT_DECK_CANVAS.renderHeightPx,
        prepared: false,
        dragging: false
      }
    }
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragRef.current
      if (!drag) return
      const deltaX = event.clientX - drag.startClientX
      const deltaY = event.clientY - drag.startClientY
      if (!drag.dragging && Math.hypot(deltaX, deltaY) < 3) return
      event.preventDefault()
      event.stopPropagation()
      drag.dragging = true
      prepareDrag()
      const maxLeft = drag.boundsWidth - Math.min(drag.width, drag.boundsWidth)
      const maxTop = drag.boundsHeight - Math.min(drag.height, drag.boundsHeight)
      drag.element.style.left = `${clampDragCoordinate(drag.originLeft + deltaX, maxLeft)}px`
      drag.element.style.top = `${clampDragCoordinate(drag.originTop + deltaY, maxTop)}px`
    }
    const handlePointerUp = (event: PointerEvent) => {
      const drag = dragRef.current
      dragRef.current = null
      if (!drag?.dragging) return
      cancelPendingClickSelect()
      event.preventDefault()
      event.stopPropagation()
      suppressClickUntilRef.current = Date.now() + 250
      callbackRef.current.onElementSelect(drag.element, index, wrapperRef.current)
      commitHtml()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
        if (!activeEditRef.current) {
          event.preventDefault()
          event.stopPropagation()
          callbackRef.current.onUndo?.(index)
        }
        return
      }
      if (event.key === 'Escape' && activeEditRef.current) {
        event.preventDefault()
        finishEditing(false)
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return
      event.preventDefault()
      const hadEditing = Boolean(activeEditRef.current)
      finishEditing(true)
      if (!hadEditing) commitHtml()
    }
    const handleFocusOut = (event: FocusEvent) => {
      const editing = activeEditRef.current
      if (!editing) return
      const relatedTarget = event.relatedTarget as Node | null
      if (relatedTarget && doc.contains(relatedTarget)) return
      if (Date.now() < editFocusGuardUntilRef.current) {
        window.setTimeout(() => {
          if (activeEditRef.current?.element !== editing.element) return
          editing.element.focus()
          win.getSelection()?.removeAllRanges()
          const range = doc.createRange()
          range.selectNodeContents(editing.element)
          range.collapse(false)
          win.getSelection()?.addRange(range)
        }, 0)
        return
      }
      finishEditing(true)
    }
    const resolveTextEditRequestTarget = (detail: ReportTextEditRequest): Element | null => {
      let target: Element | null = null
      if (detail.selectionId) {
        target = doc.querySelector(`[${REPORT_UI_SELECTION_ATTR}="${escapeReportCssAttribute(detail.selectionId)}"]`)
      }
      if (!target && detail.selector) {
        try {
          target = doc.querySelector(detail.selector)
        } catch {
          target = null
        }
      }
      target = target || doc.querySelector(`.element-selected,[${REPORT_UI_SELECTION_ATTR}]`)
      return target
    }
    const startEditingFromRequest = (detail: ReportTextEditRequest): boolean => {
      const target = resolveTextEditRequestTarget(detail)
      if (!target) return false
      cancelPendingClickSelect()
      return startEditing(target)
    }
    const handleStartTextEditRequest = (event: Event) => {
      startEditingFromRequest((event as CustomEvent<ReportTextEditRequest>).detail || {})
    }
    startTextEditRef.current = startEditingFromRequest
    frameWindow.__easyideaStartTextEdit = startEditingFromRequest
    doc.addEventListener('click', handleClick, true)
    doc.addEventListener('dblclick', handleDoubleClick, true)
    doc.addEventListener('mousedown', handleMouseDown, true)
    doc.addEventListener('selectstart', handleSelectStart, true)
    doc.addEventListener('pointerdown', handlePointerDown, true)
    doc.addEventListener('pointermove', handlePointerMove, true)
    doc.addEventListener('pointerup', handlePointerUp, true)
    doc.addEventListener('focusout', handleFocusOut, true)
    doc.addEventListener('keydown', handleKeyDown, true)
    doc.addEventListener(REPORT_START_TEXT_EDIT_EVENT, handleStartTextEditRequest as EventListener)
    cleanupRef.current = () => {
      doc.removeEventListener('click', handleClick, true)
      doc.removeEventListener('dblclick', handleDoubleClick, true)
      doc.removeEventListener('mousedown', handleMouseDown, true)
      doc.removeEventListener('selectstart', handleSelectStart, true)
      doc.removeEventListener('pointerdown', handlePointerDown, true)
      doc.removeEventListener('pointermove', handlePointerMove, true)
      doc.removeEventListener('pointerup', handlePointerUp, true)
      doc.removeEventListener('focusout', handleFocusOut, true)
      doc.removeEventListener('keydown', handleKeyDown, true)
      doc.removeEventListener(REPORT_START_TEXT_EDIT_EVENT, handleStartTextEditRequest as EventListener)
      if (startTextEditRef.current === startEditingFromRequest) startTextEditRef.current = null
      delete frameWindow.__easyideaStartTextEdit
      cancelPendingClickSelect()
      if (activeEditRef.current) clearEditingAttributes(activeEditRef.current.element)
      doc.body?.removeAttribute('data-easyidea-text-editing')
      activeEditRef.current = null
      dragRef.current = null
    }
  }, [index])

  useEffect(() => {
    bindFrameEvents()
  }, [bindFrameEvents])
  useEffect(() => () => cleanupRef.current?.(), [])
  useEffect(() => {
    if (!textEditRequest) return
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const animationFrame = window.requestAnimationFrame(() => {
      const started = startTextEditRef.current?.(textEditRequest)
      if (!started) {
        retryTimer = setTimeout(() => {
          startTextEditRef.current?.(textEditRequest)
        }, 50)
      }
    })
    return () => {
      window.cancelAnimationFrame(animationFrame)
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [textEditRequest])

  return (
    <SlideFrameShell ref={wrapperRef} className="html-deck-slide-frame" style={shellStyle} onClick={onSelect}>
      <iframe
        ref={iframeRef}
        title={`slide-${index + 1}`}
        srcDoc={srcDoc}
        sandbox="allow-same-origin allow-scripts"
        onLoad={bindFrameEvents}
      />
    </SlideFrameShell>
  )
}

const ReportSlideThumbnailFrame: FC<{ html: string; baseHref?: string; index: number }> = ({
  html,
  baseHref,
  index
}) => {
  const srcDoc = useMemo(() => buildReportSlideFrameSrcDoc(html, baseHref), [baseHref, html])
  return <iframe title={`slide-thumb-${index + 1}`} srcDoc={srcDoc} sandbox="allow-same-origin allow-scripts" />
}

function getContentStamp(value?: string): string {
  const text = String(value || '')
  let hash = 0
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0
  }
  return `${text.length}:${hash.toString(36)}`
}

function getReportItemSlideSignature(item?: ReportItem | null): string {
  if (!item) return ''
  return [
    item.id,
    item.htmlFilePath || '',
    item.htmlDeckUpdatedAt || '',
    item.style || '',
    item.htmlFilePath ? '' : getContentStamp(item.slidesJson),
    getContentStamp(item.slidesHtml),
    getContentStamp(item.speakerNotesJson)
  ].join('|')
}

function getSlidesJsonDeckSyncInfo(slidesJson?: string): {
  deckSyncVersion?: unknown
  deckUpdatedAt?: string
} | null {
  if (!slidesJson) return null
  try {
    const parsed = JSON.parse(slidesJson)
    return {
      deckSyncVersion: parsed?.deckSyncVersion,
      deckUpdatedAt: parsed?.deckManifest?.updatedAt
    }
  } catch {
    return null
  }
}

function isSlidesJsonFreshForHtmlDeck(item: ReportItem): boolean {
  if (!item.htmlFilePath) return Boolean(item.slidesJson)
  const syncInfo = getSlidesJsonDeckSyncInfo(item.slidesJson)
  if (!syncInfo || syncInfo.deckSyncVersion !== REPORT_DECK_SYNC_VERSION) return false
  if (!item.htmlDeckUpdatedAt) return false
  return syncInfo.deckUpdatedAt === item.htmlDeckUpdatedAt
}

// ============ Types ============
interface SlideAnnotation {
  id: string
  slideIndex: number
  elementSelector: string // CSS选择器，如 '.slide-heading', '.slide-list li:nth-child(2)'
  elementPath?: string // 可读的元素路径描述
  content: string
  resolved: boolean
  position?: { x: number; y: number } // 批注标记位置
}

type SelectedReportTextStyle = {
  fontSize?: string
  fontWeight?: string
  fontStyle?: string
  fontFamily?: string
  color?: string
}

type SelectedReportElement = {
  selector: string
  path: string
  selectionId?: string
  slideIndex?: number
  position?: { x: number; y: number }
  isTextElement?: boolean
  style?: SelectedReportTextStyle
}

type ReportTextFormatPatch = Partial<SelectedReportTextStyle>
type SelectedElementPopover = 'format' | 'annotation' | null

interface SpeakerNote {
  slideIndex: number
  content: string
}

interface SlideData {
  id?: string
  html: string
  title?: string
  baseHref?: string
  speakerNotes?: string
}

const REPORT_TEXT_FONT_OPTIONS = [
  { value: 'Microsoft YaHei, sans-serif', label: '微软雅黑' },
  { value: 'SimSun, serif', label: '宋体' },
  { value: 'Arial, sans-serif', label: 'Arial' },
  { value: 'Times New Roman, serif', label: 'Times New Roman' },
  { value: 'Cambria Math, serif', label: 'Cambria Math' }
]

function cssColorToHex(value?: string): string {
  const normalized = String(value || '').trim()
  if (/^#[0-9a-f]{6}$/i.test(normalized)) return normalized
  if (/^#[0-9a-f]{3}$/i.test(normalized)) {
    return `#${normalized
      .slice(1)
      .split('')
      .map((char) => `${char}${char}`)
      .join('')}`
  }
  const match = normalized.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i)
  if (!match) return '#000000'
  return `#${[match[1], match[2], match[3]]
    .map((part) =>
      Math.max(0, Math.min(255, Number(part)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

function escapeReportCssAttribute(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function makeReportUiSelectionId(): string {
  return `easyidea-selected-${uuid()}`
}

function areSelectedReportTextStylesEqual(
  left: SelectedReportTextStyle | undefined,
  right: SelectedReportTextStyle | undefined
): boolean {
  return (
    (left?.fontSize || '') === (right?.fontSize || '') &&
    (left?.fontWeight || '') === (right?.fontWeight || '') &&
    (left?.fontStyle || '') === (right?.fontStyle || '') &&
    (left?.fontFamily || '') === (right?.fontFamily || '') &&
    (left?.color || '') === (right?.color || '')
  )
}

function normalizeSpeakerNotesForSlides(
  rawNotes: unknown,
  slideCount: number,
  options?: { indexBase?: 'auto' | 'zero' | 'one' }
): SpeakerNote[] {
  if (!Array.isArray(rawNotes)) return []
  const mapped = rawNotes
    .map((note) => {
      const raw = note as Record<string, unknown>
      const rawIndex = raw.slideIndex ?? raw.pageIndex ?? raw.pageNumber ?? raw.page
      const rawContent = raw.content ?? raw.speakerNotes ?? raw.notes ?? raw.note ?? raw.text ?? raw.remark
      return {
        slideIndex: Number(rawIndex),
        content: String(rawContent || '').trim()
      }
    })
    .filter((note) => Number.isInteger(note.slideIndex) && note.slideIndex >= 0 && note.content)

  const hasZeroIndex = mapped.some((note) => note.slideIndex === 0)
  const indexBase = options?.indexBase || 'auto'
  const looksOneBased =
    indexBase === 'one' ||
    (indexBase === 'auto' &&
      slideCount > 0 &&
      !hasZeroIndex &&
      mapped.length > 0 &&
      mapped.every((note) => note.slideIndex <= slideCount))
  return mapped
    .map((note) => ({
      slideIndex: looksOneBased ? note.slideIndex - 1 : note.slideIndex,
      content: note.content
    }))
    .filter((note) => note.slideIndex >= 0 && note.slideIndex < slideCount)
    .sort((left, right) => left.slideIndex - right.slideIndex)
}

function parseSpeakerNotesFromAssistantText(text: string, slideCount: number): SpeakerNote[] {
  const bracketNotes: SpeakerNote[] = []
  const bracketRegex = /【第(\d+)页演讲稿】\s*([\s\S]*?)(?=【第\d+页演讲稿】|$)/g
  let bracketMatch: RegExpExecArray | null
  while ((bracketMatch = bracketRegex.exec(text)) !== null) {
    const slideIndex = Number.parseInt(bracketMatch[1], 10) - 1
    const content = bracketMatch[2].trim()
    if (Number.isInteger(slideIndex) && content) bracketNotes.push({ slideIndex, content })
  }
  if (bracketNotes.length) return normalizeSpeakerNotesForSlides(bracketNotes, slideCount, { indexBase: 'zero' })

  const numberedNotes: SpeakerNote[] = []
  const numberedRegex =
    /(?:^|\n)\s*\d+\.\s*\*\*第(\d+)页[\s\S]*?\*\*[：:]\s*([\s\S]*?)(?=\n\s*\d+\.\s*\*\*第\d+页|\n\s*现在开始|\n\s*已获取|\n\s*已成功|\n\s*演讲稿已|$)/g
  let numberedMatch: RegExpExecArray | null
  while ((numberedMatch = numberedRegex.exec(text)) !== null) {
    const slideIndex = Number.parseInt(numberedMatch[1], 10) - 1
    const content = numberedMatch[2].replace(/\n{3,}/g, '\n\n').trim()
    if (Number.isInteger(slideIndex) && content) numberedNotes.push({ slideIndex, content })
  }
  return normalizeSpeakerNotesForSlides(numberedNotes, slideCount, { indexBase: 'zero' })
}

// ============ Slide Templates ============
const SLIDE_TEMPLATES = {
  content: `<div class="slide content-slide" data-slide-type="content">
  <h2 class="slide-heading">章节标题</h2>
  <ul class="slide-list">
    <li>要点1</li>
    <li>要点2</li>
    <li>要点3</li>
  </ul>
</div>`
}

// ============ Main Component ============
const ReportPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const { t } = useTranslation()
  const { project } = useProject(id)

  useTour({
    tourId: 'report',
    steps: getReportTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  // Database queries
  const reportItems = useLiveQuery(() => (id ? db.report_items.where('projectId').equals(id).toArray() : []), [id])
  const references = useLiveQuery(() => (id ? db.references.where('projectId').equals(id).toArray() : []), [id])
  const authors = useLiveQuery(() => (id ? db.authors.where('projectId').equals(id).sortBy('orderIndex') : []), [id])
  const selfAuthor = authors?.find((a) => a.isSelf)

  // State
  const [activeItemId, setActiveItemId] = useState<string | null>(null)
  const [slides, setSlides] = useState<SlideData[]>([])
  const [selectedSlideIndex, setSelectedSlideIndex] = useState<number | null>(null)
  const [selectedElement, setSelectedElement] = useState<SelectedReportElement | null>(null)
  const [selectedElementPopover, setSelectedElementPopover] = useState<SelectedElementPopover>(null)
  const [textEditRequest, setTextEditRequest] = useState<ReportTextEditRequest | null>(null)
  const [annotations, setAnnotations] = useState<SlideAnnotation[]>([])
  const [speakerNotes, setSpeakerNotes] = useState<SpeakerNote[]>([])
  const [showAnnotations, setShowAnnotations] = useState(true) // 显示/隐藏批注卡片
  const [selectedStyleId, setSelectedStyleId] = useState('academic-blue') // HTML-first 风格ID
  const [customStylePrompt, setCustomStylePrompt] = useState('')
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false) // 模板选择抽屉
  const [slideNavCollapsed, setSlideNavCollapsed] = useState(false)
  const [speakerNotesCollapsed, setSpeakerNotesCollapsed] = useState(true)
  const [draggingSlideIndex, setDraggingSlideIndex] = useState<number | null>(null)
  const [slideEditorMode] = useState(false) // HTML deck iframe 预览为默认真源；旧编辑器仅保留兼容入口

  // SlideEditor hooks
  const { generating: aiSlideGenerating } = useAiSlideGeneration()
  // Subscribe to slide data store for context display
  const slideEditorSlideIndex = useSlideDataStore((s) => s.slideIndex)
  const slideEditorSlidesCount = useSlideDataStore((s) => s.slides.length)

  // Modal states
  const [createItemOpen, setCreateItemOpen] = useState(false)
  const [createFromRefOpen, setCreateFromRefOpen] = useState(false)
  const [annotationDrawerOpen, setAnnotationDrawerOpen] = useState(false)

  // Disk presentations (from reports/presentations/ folder)
  const [diskPresentations, setDiskPresentations] = useState<{ name: string; path: string }[]>([])

  // Slide reload trigger (incremented when AI finishes to force slide reload)
  const [slideReloadTrigger, setSlideReloadTrigger] = useState(0)

  // Loading states
  const [generating] = useState(false)
  const [applyingAnnotations, setApplyingAnnotations] = useState(false)
  const [generatingNotes, setGeneratingNotes] = useState(false)
  const [exporting, setExporting] = useState(false)

  // AI Chat state
  const [showChat, setShowChat] = useState(true)
  const [chatLoading, setChatLoading] = useState(false)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const [lastAssistantTurnContent, setLastAssistantTurnContent] = useState('')
  const lastAssistantTurnPartsRef = useRef<OpenCodeMessagePart[] | undefined>(undefined)
  const lastAssistantChangedFilesRef = useRef<string[]>([])
  const pendingAnnotationPromptRef = useRef<PendingReportInternalTask | null>(null)
  const lastLoadedSlideItemIdRef = useRef<string | null>(null)
  const lastLoadedSlideSignatureRef = useRef<string | null>(null)
  const handledSlideReloadTriggerRef = useRef(0)
  const hydratingSlideStoreRef = useRef(false)
  const lastSavedSlideDeckRef = useRef<{ itemId: string; value: string } | null>(null)
  const pendingLocalDeckCommitRef = useRef<{ itemId: string; updatedAt?: string; slideIndex: number } | null>(null)
  const slideDraftHtmlRef = useRef<Map<number, string>>(new Map())
  const silentSlideSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const silentSlideSaveStateRef = useRef<{ slideIndex: number; html: string; baseHtml: string } | null>(null)
  const slideUndoStackRef = useRef<Map<number, string[]>>(new Map())
  const annotationSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notesSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const notesSaveStateRef = useRef<{ slideIndex: number; content: string } | null>(null)
  const textEditRequestIdRef = useRef(0)
  const [triggerAnnotationSend, setTriggerAnnotationSend] = useState(0)
  // 从文献新建或自动创建主报告后待触发一秒生成
  const pendingRefCrossGenRef = useRef<{ itemId: string; request: CrossGeneratePromptRequest } | null>(null)

  // Forms
  const [form] = Form.useForm()
  const [messageApi, contextHolder] = message.useMessage()
  const slidesContainerRef = useRef<HTMLDivElement>(null)
  const [slidesContainerElement, setSlidesContainerElement] = useState<HTMLDivElement | null>(null)
  const [slideScale, setSlideScale] = useState(1)
  const slidesRef = useRef<SlideData[]>([])
  const setSlidesContainerRef = useCallback((node: HTMLDivElement | null) => {
    slidesContainerRef.current = node
    setSlidesContainerElement(node)
  }, [])

  useEffect(() => {
    slidesRef.current = slides
  }, [slides])

  useEffect(
    () => () => {
      if (silentSlideSaveTimerRef.current) clearTimeout(silentSlideSaveTimerRef.current)
      if (annotationSaveTimerRef.current) clearTimeout(annotationSaveTimerRef.current)
      if (notesSaveTimerRef.current) clearTimeout(notesSaveTimerRef.current)
    },
    []
  )

  const recalculateSlideScale = useCallback((container: HTMLDivElement) => {
    const style = window.getComputedStyle(container)
    const paddingX = Number.parseFloat(style.paddingLeft || '0') + Number.parseFloat(style.paddingRight || '0')
    const availableWidth = Math.max(1, container.clientWidth - paddingX - REPORT_PREVIEW_HORIZONTAL_GUTTER_PX)
    const nextScale = Math.max(0.25, Math.min(1, availableWidth / REPORT_DECK_CANVAS.renderWidthPx))

    setSlideScale((current) => (Math.abs(current - nextScale) < 0.001 ? current : nextScale))
  }, [])

  // HTML deck 预览按可见宽度缩放，保持 16:9 完整画布；高度不足时交给容器滚动。
  useLayoutEffect(() => {
    if (!slidesContainerElement) return undefined

    let frameId: number | null = null
    let timeoutId: number | null = null

    const updateScale = () => {
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId)
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = null
        recalculateSlideScale(slidesContainerElement)
      })
    }

    updateScale()
    timeoutId = window.setTimeout(updateScale, 0)

    const resizeObserver = new ResizeObserver(updateScale)
    resizeObserver.observe(slidesContainerElement)
    window.addEventListener('resize', updateScale)

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', updateScale)
      if (frameId !== null) {
        window.cancelAnimationFrame(frameId)
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [
    recalculateSlideScale,
    slidesContainerElement,
    slides.length,
    selectedSlideIndex,
    showChat,
    activeItemId,
    slideNavCollapsed,
    slideReloadTrigger
  ])

  const activeItem = reportItems?.find((r) => r.id === activeItemId)

  useEffect(() => {
    if (reportItems && reportItems.length > 0 && !activeItemId) {
      setActiveItemId(reportItems[0].id)
    }
  }, [reportItems, activeItemId])

  useEffect(() => {
    const handleDeckSaved = (event: Event) => {
      const detail = (event as CustomEvent<{ itemId?: string; projectId?: string }>).detail
      if (!detail?.itemId || detail.projectId !== id) return
      setActiveItemId(detail.itemId)
      setSlideReloadTrigger((value) => value + 1)
    }

    window.addEventListener(REPORT_DECK_SAVED_EVENT, handleDeckSaved)
    return () => window.removeEventListener(REPORT_DECK_SAVED_EVENT, handleDeckSaved)
  }, [id])

  // Scan disk presentations directory
  useEffect(() => {
    if (!project?.dataPath) return
    const presDir = `${project.dataPath}/reports/presentations`
    window.api.file
      .getDirectoryStructureAll(presDir)
      .then((files) => {
        const htmlFiles = (files || [])
          .filter((f) => f.type === 'file' && f.name.endsWith('.html'))
          .map((f) => ({ name: f.name, path: f.externalPath }))
        setDiskPresentations(htmlFiles)
      })
      .catch(() => setDiskPresentations([]))
  }, [project?.dataPath, activeItem?.id, activeItem?.htmlFilePath, reportItems, slideReloadTrigger])

  useEffect(() => {
    let cancelled = false

    if (activeItem) {
      const explicitSlideReload = slideReloadTrigger !== handledSlideReloadTriggerRef.current
      const activeSlideSignature = getReportItemSlideSignature(activeItem)
      const isSwitchingItem = lastLoadedSlideItemIdRef.current !== activeItem.id
      const pendingLocalCommit = pendingLocalDeckCommitRef.current
      const isSameLocalDeckCommit =
        pendingLocalCommit?.itemId === activeItem.id &&
        Boolean(pendingLocalCommit.updatedAt) &&
        pendingLocalCommit.updatedAt === activeItem.htmlDeckUpdatedAt
      const shouldReloadSlides =
        !isSameLocalDeckCommit &&
        (isSwitchingItem || lastLoadedSlideSignatureRef.current !== activeSlideSignature || explicitSlideReload)

      if (isSameLocalDeckCommit) {
        lastLoadedSlideItemIdRef.current = activeItem.id
        lastLoadedSlideSignatureRef.current = activeSlideSignature
        handledSlideReloadTriggerRef.current = slideReloadTrigger
        pendingLocalDeckCommitRef.current = null
      }

      if (shouldReloadSlides) {
        handledSlideReloadTriggerRef.current = slideReloadTrigger
        // Clear undo/redo history and editor state only when the deck is actually replaced.
        useHistoryStore.getState().clear()
        useEditorStateStore.getState().setActiveElementIdList([])
        useEditorStateStore.getState().setEditingElementId('')
      }

      const loadSlides = async () => {
        if (!shouldReloadSlides) return
        let loaded = false
        slideDraftHtmlRef.current.clear()
        const markSlidesLoaded = (loadedItem: ReportItem) => {
          lastLoadedSlideItemIdRef.current = loadedItem.id
          lastLoadedSlideSignatureRef.current = getReportItemSlideSignature(loadedItem)
        }

        // When triggered by slideReloadTrigger, fetch fresh data from DB
        // because the Dexie live query may not have updated yet
        const item = explicitSlideReload ? ((await db.report_items.get(activeItem.id)) ?? activeItem) : activeItem

        if (cancelled) return

        // 旧编辑器兼容：只读取已经显式 resync 的 fresh slidesJson，不在预览加载时自动生成。
        const canUseSlidesJson = slideEditorMode && item.slidesJson && isSlidesJsonFreshForHtmlDeck(item)
        if (canUseSlidesJson) {
          try {
            const parsed = JSON.parse(item.slidesJson || '{}')
            const loadedSlides = parsed?.slides ?? []
            const loadedTheme = parsed?.theme
            if (loadedSlides.length > 0) {
              const store = useSlideDataStore.getState()
              const previousIndex = store.slideIndex
              const shouldResetIndex = lastLoadedSlideItemIdRef.current !== item.id
              hydratingSlideStoreRef.current = true
              try {
                store.setSlides(loadedSlides, loadedTheme)
                store.updateSlideIndex(
                  shouldResetIndex ? 0 : Math.max(0, Math.min(previousIndex, loadedSlides.length - 1))
                )
              } finally {
                hydratingSlideStoreRef.current = false
              }
              lastSavedSlideDeckRef.current = { itemId: item.id, value: stringifySlideEditorDeckState() }
              markSlidesLoaded(item)
              loaded = true
            }
          } catch (e) {
            logger.error(
              'slidesJson parse failed, falling back to HTML',
              e instanceof Error ? e : new Error(String(e)),
              {
                itemId: item.id
              }
            )
          }
        }

        // HTML deck 真源：优先从 manifest + slides/*.html 读取，而不是解析 index.html 或旧 slidesJson。
        if (!loaded && item.htmlFilePath) {
          try {
            const deck = await reportGetDeck(item.id, { includeHtml: true })
            if (deck.success && deck.slides?.length) {
              const baseHref = toReportPreviewBaseHref(deck.deckDir)
              setSlides(
                deck.slides.map((slide, index) => ({
                  id: slide.id || `slide-${index + 1}`,
                  html: slide.html || '',
                  title: slide.title || `Slide ${index + 1}`,
                  baseHref,
                  speakerNotes: slide.speakerNotes || ''
                }))
              )
              loaded = true
            }
          } catch (error) {
            logger.warn('Failed to read report deck from manifest for preview', {
              itemId: item.id,
              error: String(error)
            })
          }
        }

        // 从磁盘HTML文件读取（legacy 单文件 / 非 slideEditorMode）
        if (!loaded && item.htmlFilePath) {
          try {
            const html = await window.api.fs.readText(item.htmlFilePath)
            if (html) {
              const { slides: parsed } = parseGeneratedHtml(html)
              if (parsed.length > 0) {
                setSlides(parsed)
                loaded = true
              }
            }
          } catch {
            /* 降级到DB */
          }
        }
        // 降级：从DB的slidesHtml读取
        if (!loaded && item.slidesHtml) {
          const { slides: parsed } = parseGeneratedHtml(item.slidesHtml)
          setSlides(parsed.length > 0 ? parsed : [])
          loaded = parsed.length > 0
        }
        if (!loaded) {
          setSlides([])
          // Also clear the Zustand slide store so the editor doesn't show stale data
          if (slideEditorMode) {
            const store = useSlideDataStore.getState()
            hydratingSlideStoreRef.current = true
            try {
              store.setSlides([])
              store.updateSlideIndex(0)
            } finally {
              hydratingSlideStoreRef.current = false
            }
            lastSavedSlideDeckRef.current = { itemId: activeItem.id, value: stringifySlideEditorDeckState() }
            markSlidesLoaded(activeItem)
          }
        }
        // 恢复步骤进度
        if (loaded) {
          if (!slideEditorMode) markSlidesLoaded(item)
          setSelectedSlideIndex((current) => current ?? 0)
        }
        // 恢复风格 / legacy 模板选择
        setSelectedStyleId(normalizeReportStyleId(item.style || item.templateId))
        setCustomStylePrompt(item.customStylePrompt || '')
        if (item.slideTemplateId) {
          useEditorStateStore.getState().setTemplateId(item.slideTemplateId)
        }
      }
      loadSlides()
      if (shouldReloadSlides && isSwitchingItem) {
        setSelectedSlideIndex(null)
      }
      try {
        setAnnotations(JSON.parse(activeItem.annotationsJson || '[]'))
      } catch {
        setAnnotations([])
      }
      try {
        setSpeakerNotes(JSON.parse(activeItem.speakerNotesJson || '[]'))
      } catch {
        setSpeakerNotes([])
      }
    } else {
      setSlides([])
      setAnnotations([])
      setSpeakerNotes([])
      slideDraftHtmlRef.current.clear()
      lastLoadedSlideItemIdRef.current = null
      lastLoadedSlideSignatureRef.current = null
      setSelectedSlideIndex(null)
    }
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Also reload when the current report item content changes in Dexie
  }, [
    activeItem?.id,
    activeItem?.slidesJson,
    activeItem?.slidesHtml,
    activeItem?.htmlFilePath,
    activeItem?.htmlDeckUpdatedAt,
    activeItem?.style,
    activeItem?.customStylePrompt,
    activeItem?.annotationsJson,
    activeItem?.speakerNotesJson,
    activeItem?.templateId,
    activeItem?.slideTemplateId,
    slideEditorMode,
    slideReloadTrigger
  ])

  useEffect(() => {
    if (!activeItem?.speakerNotesJson || !slidesRef.current.length) return
    let normalizedNotes: SpeakerNote[] = []
    try {
      normalizedNotes = normalizeSpeakerNotesForSlides(
        JSON.parse(activeItem.speakerNotesJson || '[]'),
        slidesRef.current.length,
        { indexBase: 'zero' }
      )
    } catch {
      normalizedNotes = []
    }
    const currentSignature = speakerNotes.map((note) => `${note.slideIndex}:${note.content}`).join('\n')
    const nextSignature = normalizedNotes.map((note) => `${note.slideIndex}:${note.content}`).join('\n')
    if (currentSignature === nextSignature) return
    const notesMap = new Map(normalizedNotes.map((note) => [note.slideIndex, note.content]))
    setSpeakerNotes(normalizedNotes)
    setSlides((currentSlides) => {
      const nextSlides = currentSlides.map((slide, index) => ({
        ...slide,
        speakerNotes: notesMap.get(index) ?? ''
      }))
      slidesRef.current = nextSlides
      return nextSlides
    })
  }, [activeItem?.speakerNotesJson, slides.length, speakerNotes])

  // Bridge: when HTML slides are loaded and slideEditorMode is active, populate Zustand store
  useEffect(() => {
    if (!slideEditorMode || slides.length === 0) return
    if (activeItem?.slidesJson && (!activeItem.htmlFilePath || isSlidesJsonFreshForHtmlDeck(activeItem))) return
    const { slides: mappedSlides, theme } = htmlSlidesToSlides(slides)
    const store = useSlideDataStore.getState()
    const previousIndex = store.slideIndex
    const shouldResetIndex = lastLoadedSlideItemIdRef.current !== activeItem?.id
    hydratingSlideStoreRef.current = true
    try {
      store.setSlides(mappedSlides, theme)
      store.updateSlideIndex(shouldResetIndex ? 0 : Math.max(0, Math.min(previousIndex, mappedSlides.length - 1)))
    } finally {
      hydratingSlideStoreRef.current = false
    }
    if (activeItem?.id) {
      lastSavedSlideDeckRef.current = { itemId: activeItem.id, value: stringifySlideEditorDeckState() }
      lastLoadedSlideSignatureRef.current = getReportItemSlideSignature(activeItem)
    }
    lastLoadedSlideItemIdRef.current = activeItem?.id || null
  }, [activeItem, slideEditorMode, slides])

  // Auto-update slides when AI finishes processing annotations via chat
  const prevChatLoadingRef = useRef(chatLoading)
  const activeChatSessionIdRef = useRef<string | null>(null)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const { queueSend: queueModuleChatSend } = useDeferredModuleChatSend({
    chatPanelRef,
    onModeChange: setChatMode,
    onShowChat: () => setShowChat(true),
    ready: Boolean(id && showChat)
  })
  // 其他地方（如本周进展）交过来的起点文字：填进报告助手输入框，由用户确认后发送
  useEffect(() => {
    if (!id) {
      return
    }
    const timers: number[] = []
    const fillSeed = () => {
      const seed = consumeReportAssistantSeed(id)
      if (!seed) {
        return
      }
      setShowChat(true)
      let attempts = 0
      const tryFill = () => {
        if (chatPanelRef.current) {
          chatPanelRef.current.appendToInput(seed)
          return
        }
        attempts += 1
        if (attempts < 40) {
          timers.push(window.setTimeout(tryFill, 150))
        }
      }
      tryFill()
    }
    const handleStorage = (event: StorageEvent) => {
      if (isReportSeedStorageKey(event.key, id) && event.newValue) {
        fillSeed()
      }
    }
    fillSeed()
    window.addEventListener(REPORT_SEED_EVENT, fillSeed)
    window.addEventListener('storage', handleStorage)
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer))
      window.removeEventListener(REPORT_SEED_EVENT, fillSeed)
      window.removeEventListener('storage', handleStorage)
    }
  }, [id])
  useEffect(() => {
    const wasChatLoading = prevChatLoadingRef.current
    prevChatLoadingRef.current = chatLoading
    // Only proceed when chatLoading transitions from true -> false while applyingAnnotations is true
    if (!applyingAnnotations || chatLoading || !wasChatLoading) return
    const assistantParts = lastAssistantTurnPartsRef.current
    const changedFiles = lastAssistantChangedFilesRef.current
    const reportMutationToolCalled = hasReportMutationToolCall(assistantParts)
    const reportMutationToolSucceeded = hasSuccessfulReportMutationToolCall(assistantParts)
    const rawReportDeckMutation = hasRawReportDeckMutation(assistantParts, changedFiles)
    const text = lastAssistantTurnContent.trim()
    if (!text && !reportMutationToolCalled && !rawReportDeckMutation) {
      setApplyingAnnotations(false)
      return
    }

    // Parse ```slide-html:N ... ``` fenced blocks
    const slideHtmlRegex = /```slide-html:(\d+)\s*\n([\s\S]*?)```/g
    const updates: Record<number, string> = {}
    let match: RegExpExecArray | null
    while ((match = slideHtmlRegex.exec(text)) !== null) {
      const pageNum = parseInt(match[1]) - 1 // 1-based → 0-based
      updates[pageNum] = match[2].trim()
    }

    // Fallback 1: match ```html ... ``` blocks containing slide divs
    if (Object.keys(updates).length === 0) {
      const htmlBlockRegex = /```html\s*\n([\s\S]*?)```/g
      while ((match = htmlBlockRegex.exec(text)) !== null) {
        const htmlContent = match[1].trim()
        // Extract slide-id from the HTML
        const slideIdMatch = htmlContent.match(/data-slide-id="slide-(\d+)"/)
        if (slideIdMatch) {
          const idx = parseInt(slideIdMatch[1])
          updates[idx] = htmlContent
        }
      }
    }

    // Fallback 2: match raw <div class="slide" ...> blocks (not in code blocks)
    if (Object.keys(updates).length === 0) {
      const rawDivRegex =
        /<div\s+class="slide[^"]*"[^>]*data-slide-id="slide-(\d+)"[^>]*>[\s\S]*?<\/div>\s*(?=<div\s+class="slide|$)/gi
      while ((match = rawDivRegex.exec(text)) !== null) {
        const idx = parseInt(match[1])
        updates[idx] = match[0].trim()
      }
    }

    if (Object.keys(updates).length > 0) {
      setSlides((prev) => {
        const updated = [...prev]
        for (const [idxStr, html] of Object.entries(updates)) {
          const idx = parseInt(idxStr)
          if (idx >= 0 && idx < updated.length) {
            updated[idx] = { ...updated[idx], html }
          }
        }
        return updated
      })
      messageApi.success(t('report.toast.auto_applied', { num: Object.keys(updates).length }))
    } else if (reportMutationToolSucceeded) {
      setSlideReloadTrigger((value) => value + 1)
      messageApi.success(t('report.toast.mutation_succeeded'))
    } else if (reportMutationToolCalled) {
      messageApi.warning(t('report.toast.mutation_incomplete'), 6)
    } else if (rawReportDeckMutation) {
      messageApi.warning(t('report.toast.raw_deck_mutation'), 8)
    } else if (slideEditorMode) {
      messageApi.warning(t('report.toast.no_save_tool'), 6)
    } else {
      messageApi.info(t('report.toast.manual_copy_html'))
    }
    setApplyingAnnotations(false)
  }, [applyingAnnotations, chatLoading, lastAssistantTurnContent, messageApi, slideEditorMode, t])

  // Auto-parse speaker notes when AI finishes generating them via chat
  useEffect(() => {
    if (!generatingNotes || chatLoading) return
    // generatingNotes is true but chatLoading just finished
    const text = lastAssistantTurnContent.trim()
    if (!text) {
      setGeneratingNotes(false)
      return
    }

    // Check if tool call was successful (report_update_notes was called)
    // AI response may contain: "成功", "已保存", "已更新", "success", or tool result showing success
    const toolCallSuccess =
      text.includes('report_update_notes') &&
      (text.includes('成功') ||
        text.includes('已保存') ||
        text.includes('已更新') ||
        text.includes('success') ||
        text.includes('Success') ||
        text.includes('已成功'))

    if (toolCallSuccess) {
      // Tool saved notes to DB, reload from DB
      if (activeItemId) {
        // Add a small delay to ensure DB write is complete
        setTimeout(() => {
          db.report_items.get(activeItemId).then((item) => {
            if (item?.speakerNotesJson && item.speakerNotesJson !== '[]') {
              try {
                let notes = normalizeSpeakerNotesForSlides(
                  JSON.parse(item.speakerNotesJson),
                  slidesRef.current.length || slides.length,
                  { indexBase: 'zero' }
                )
                if (!notes.length) {
                  notes = parseSpeakerNotesFromAssistantText(text, slidesRef.current.length || slides.length)
                  if (notes.length) {
                    reportUpdateHtmlDeckSpeakerNotes(activeItemId, notes, { suppressUiRefresh: true })
                  }
                }
                if (Array.isArray(notes) && notes.length > 0) {
                  setSpeakerNotes(notes)
                  setSlides((currentSlides) => {
                    const notesMap = new Map(
                      notes.map((note: SpeakerNote) => [note.slideIndex, String(note.content || '')])
                    )
                    const nextSlides = currentSlides.map((slide, index) => ({
                      ...slide,
                      speakerNotes: notesMap.get(index) ?? slide.speakerNotes ?? ''
                    }))
                    slidesRef.current = nextSlides
                    return nextSlides
                  })
                  // Also update slide remarks for PPTX export in slideEditorMode
                  if (slideEditorMode) {
                    const store = useSlideDataStore.getState()
                    for (const note of notes) {
                      const slide = store.slides[note.slideIndex]
                      if (slide) {
                        // remark 需要是 HTML 格式（含<p>标签），导出时用 DOMParser 解析
                        const remarkHtml = `<p>${note.content.replace(/\n/g, '</p><p>')}</p>`
                        store.updateSlide({ remark: remarkHtml }, slide.id)
                      }
                    }
                  }
                  messageApi.success(t('report.toast.notes_saved', { num: notes.length }))
                } else {
                  logger.warn('speaker notes payload is an empty array', {
                    itemId: activeItemId,
                    speakerNotesJson: item.speakerNotesJson
                  })
                  messageApi.warning(t('report.toast.notes_save_failed_empty'))
                }
              } catch (e) {
                logger.error('speaker notes JSON parse failed', e instanceof Error ? e : new Error(String(e)), {
                  itemId: activeItemId,
                  speakerNotesJson: item.speakerNotesJson
                })
                messageApi.error(t('report.toast.notes_save_failed_format'))
              }
            } else {
              const fallbackNotes = parseSpeakerNotesFromAssistantText(text, slidesRef.current.length || slides.length)
              if (fallbackNotes.length) {
                setSpeakerNotes(fallbackNotes)
                setSlides((currentSlides) => {
                  const notesMap = new Map(fallbackNotes.map((note) => [note.slideIndex, note.content]))
                  const nextSlides = currentSlides.map((slide, index) => ({
                    ...slide,
                    speakerNotes: notesMap.get(index) ?? slide.speakerNotes ?? ''
                  }))
                  slidesRef.current = nextSlides
                  return nextSlides
                })
                reportUpdateHtmlDeckSpeakerNotes(activeItemId, fallbackNotes, { suppressUiRefresh: true })
                messageApi.success(t('report.toast.notes_saved', { num: fallbackNotes.length }))
                return
              }
              logger.warn('speaker notes are empty in database', {
                itemId: activeItemId,
                speakerNotesJson: item?.speakerNotesJson
              })
              messageApi.warning(t('report.toast.notes_save_failed_db_empty'))
            }
          })
        }, 500)
      }
      setGeneratingNotes(false)
      return
    }

    // Fallback: Parse 【第N页演讲稿】... format from text
    const noteRegex = /【第(\d+)页演讲稿】\s*([\s\S]*?)(?=【第\d+页演讲稿】|$)/g
    const newNotes: SpeakerNote[] = []
    let match: RegExpExecArray | null
    while ((match = noteRegex.exec(text)) !== null) {
      const pageNum = parseInt(match[1]) - 1 // 1-based → 0-based
      const content = match[2].trim()
      if (content) {
        newNotes.push({ slideIndex: pageNum, content })
      }
    }

    if (newNotes.length > 0) {
      setSpeakerNotes(newNotes)
      setSlides((currentSlides) => {
        const notesMap = new Map(newNotes.map((note) => [note.slideIndex, note.content]))
        const nextSlides = currentSlides.map((slide, index) => ({
          ...slide,
          speakerNotes: notesMap.get(index) ?? slide.speakerNotes ?? ''
        }))
        slidesRef.current = nextSlides
        return nextSlides
      })
      // Save to database
      if (activeItemId) {
        reportUpdateHtmlDeckSpeakerNotes(activeItemId, newNotes, { suppressUiRefresh: true })
      }
      // Also update slide remarks for PPTX export in slideEditorMode
      if (slideEditorMode) {
        const store = useSlideDataStore.getState()
        for (const note of newNotes) {
          const slide = store.slides[note.slideIndex]
          if (slide) {
            // remark 需要是 HTML 格式（含<p>标签），导出时用 DOMParser 解析
            const remarkHtml = `<p>${note.content.replace(/\n/g, '</p><p>')}</p>`
            store.updateSlide({ remark: remarkHtml }, slide.id)
          }
        }
      }
      messageApi.success(t('report.toast.notes_generated', { num: newNotes.length }))
    }
    setGeneratingNotes(false)
  }, [generatingNotes, chatLoading, lastAssistantTurnContent, activeItemId, messageApi, slideEditorMode, t])

  const createMainReportItem = useCallback(
    async (input?: { notes?: string; showToast?: boolean; title?: string }) => {
      if (!id) return null
      const newItem: ReportItem = {
        id: uuid(),
        projectId: id,
        itemType: 'main',
        title: input?.title || '主汇报PPT',
        slidesHtml: '',
        notesJson: JSON.stringify({ userNotes: input?.notes || '' }),
        annotationsJson: '[]',
        speakerNotesJson: '[]',
        style: selectedStyleId,
        customStylePrompt: selectedStyleId === CUSTOM_REPORT_STYLE_ID ? customStylePrompt : '',
        version: 1,
        createdAt: new Date().toISOString()
      }
      await db.report_items.add(newItem)
      setActiveItemId(newItem.id)
      if (input?.showToast !== false) {
        messageApi.success(t('report.created', '创建成功'))
      }
      return newItem
    },
    [customStylePrompt, id, messageApi, selectedStyleId, t]
  )

  const handleCreateMain = useCallback(async () => {
    if (!id) return
    try {
      const values = await form.validateFields()
      await createMainReportItem({
        notes: values.notes,
        title: values.title || '主汇报PPT'
      })
      setCreateItemOpen(false)
      form.resetFields()
    } catch (error) {
      logger.error('Failed to create report item', error instanceof Error ? error : new Error(String(error)), {
        projectId: id
      })
    }
  }, [createMainReportItem, form, id])

  const handleCreateFromReference = useCallback(
    async (referenceId: string) => {
      if (!id) return
      const ref = references?.find((r) => r.id === referenceId)
      if (!ref) return
      const newItem: ReportItem = {
        id: uuid(),
        projectId: id,
        itemType: 'reference_ppt',
        title: `文献PPT: ${ref.title?.substring(0, 30) || '未命名'}`,
        referenceId,
        slidesHtml: '',
        notesJson: '{}',
        annotationsJson: '[]',
        speakerNotesJson: '[]',
        style: selectedStyleId,
        customStylePrompt: selectedStyleId === CUSTOM_REPORT_STYLE_ID ? customStylePrompt : '',
        version: 1,
        createdAt: new Date().toISOString()
      }
      await db.report_items.add(newItem)
      setActiveItemId(newItem.id)
      setCreateFromRefOpen(false)
      messageApi.success(t('report.refPptCreated', '文献PPT创建成功，正在自动生成...'))

      // 记录待触发的一秒生成，等 activeItem 就绪后由 useEffect 触发
      const request = buildCrossGeneratePromptRequest('report', [
        {
          moduleType: 'references',
          items: [{ id: ref.id, name: ref.title || '未命名文献', type: 'reference', moduleType: 'references' }]
        }
      ])
      pendingRefCrossGenRef.current = { itemId: newItem.id, request }
    },
    [customStylePrompt, id, references, selectedStyleId, t, messageApi]
  )

  const handleDeleteItem = useCallback(
    async (itemId: string) => {
      await db.report_items.delete(itemId)
      await db.report_releases.where('itemId').equals(itemId).delete()
      if (activeItemId === itemId) {
        const remaining = reportItems?.filter((i) => i.id !== itemId)
        setActiveItemId(remaining && remaining.length > 0 ? remaining[0].id : null)
      }
      messageApi.success(t('common.deleted', '已删除'))
    },
    [activeItemId, reportItems, t, messageApi]
  )

  // Auto-save for slide editor mode: debounced save on slide data changes
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!slideEditorMode || !activeItemId) return
    const unsub = useSlideDataStore.subscribe(() => {
      if (hydratingSlideStoreRef.current) return
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
      autoSaveTimerRef.current = setTimeout(async () => {
        try {
          const slidesJsonStr = stringifySlideEditorDeckState()
          if (
            lastSavedSlideDeckRef.current?.itemId === activeItemId &&
            lastSavedSlideDeckRef.current.value === slidesJsonStr
          ) {
            return
          }
          await db.report_items.update(activeItemId, {
            slidesJson: slidesJsonStr,
            style: selectedStyleId,
            customStylePrompt: selectedStyleId === CUSTOM_REPORT_STYLE_ID ? customStylePrompt : ''
          })
          lastSavedSlideDeckRef.current = { itemId: activeItemId, value: slidesJsonStr }
        } catch (err) {
          logger.warn('slide editor auto-save failed', { error: String(err) })
        }
      }, 2000)
    })
    return () => {
      unsub()
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current)
    }
  }, [slideEditorMode, activeItemId, customStylePrompt, selectedStyleId])

  // Auto-save annotations when they change
  useEffect(() => {
    if (!activeItemId) return
    if (annotationSaveTimerRef.current) clearTimeout(annotationSaveTimerRef.current)
    annotationSaveTimerRef.current = setTimeout(async () => {
      try {
        await db.report_items.update(activeItemId, { annotationsJson: JSON.stringify(annotations) })
      } catch (err) {
        logger.warn('auto-save annotations failed', { itemId: activeItemId, error: String(err) })
      }
    }, 1500)
    return () => {
      if (annotationSaveTimerRef.current) clearTimeout(annotationSaveTimerRef.current)
    }
  }, [annotations, activeItemId])
  // 当 triggerAnnotationSend 变化时，发送 pendingAnnotationPromptRef 中的 prompt
  useEffect(() => {
    if (triggerAnnotationSend === 0) return
    const pending = pendingAnnotationPromptRef.current
    if (!pending) return
    pendingAnnotationPromptRef.current = null
    queueModuleChatSend(pending.visiblePrompt, {
      internalSystemPrompt: pending.internalSystemPrompt,
      mode: chatMode
    })
  }, [chatMode, queueModuleChatSend, triggerAnnotationSend])

  // Cross-module generate → 走执行型一秒报告会话
  const buildReportCrossGenerateInternalPrompt = useCallback(
    (request: CrossGeneratePromptRequest, item: ReportItem) => {
      return [
        request.internalSystemPrompt,
        [
          '## 当前报告落库目标',
          `- 当前报告 ID (itemId): "${item.id}"`,
          `- 当前报告标题: ${item.title || '主汇报PPT'}`,
          '- 本轮必须把生成结果保存到这个 itemId；不要因为 report_get_items 为空或多项而改用其它报告项。',
          '- 这是执行型一秒报告生成，不是计划审批或纯思路整理；除非工具报错或缺少关键输入，不要在只读取来源后就结束本轮。',
          REPORT_OFFICIAL_SAVE_PROMPT_RULES,
          '- 生成或重做整套报告时，首选 report_save_html_slide 逐页写入该 itemId：第1页 mode="replace"，后续页 mode="append"；不要一次提交整套大 slides 数组。',
          '- 每次 report_save_html_slide 返回成功后再继续下一页；如果单页 HTML 仍然过大，可把该单页写成临时 HTML 文件，再用 report_save_html_slide(htmlFilePath=...) 导入正式 deck。',
          '- report_save_html_slide / report_save_html_deck 只负责校验并保存 HTML deck 真源；只有确实需要旧编辑态 slidesJson 时，才额外调用 report_resync_html_deck_slides_json。',
          '- 如果 report_get_items 暂时没有返回 UI 已创建的条目，先重试读取；仍失败再说明具体工具错误，不要只在聊天里输出报告正文。',
          '- 只有当报告保存工具成功并完成至少一轮 report_get_slides 校验后，才算本轮真正完成；临时文件或聊天正文不算完成。'
        ].join('\n')
      ]
        .filter(Boolean)
        .join('\n\n')
    },
    []
  )

  const handleCrossGenerate = useCallback(
    async (request: CrossGeneratePromptRequest) => {
      if (!id || !project) return
      const targetItem: ReportItem | null | undefined =
        activeItem ||
        (activeItemId ? ((await db.report_items.get(activeItemId)) as ReportItem | undefined) : undefined) ||
        ((await db.report_items.where('projectId').equals(id).first()) as ReportItem | undefined)

      if (!targetItem) {
        const createdItem = await createMainReportItem({ showToast: false, title: '主汇报PPT' })
        if (!createdItem) return
        pendingRefCrossGenRef.current = { itemId: createdItem.id, request }
        messageApi.success(t('report.toast.main_created'))
        return
      }

      if (activeItem?.id !== targetItem.id) {
        setActiveItemId(targetItem.id)
        pendingRefCrossGenRef.current = { itemId: targetItem.id, request }
        return
      }

      queueModuleChatSend(request.visiblePrompt, {
        internalSystemPrompt: buildReportCrossGenerateInternalPrompt(request, targetItem),
        mode: 'vibe'
      })
    },
    [
      activeItem,
      activeItemId,
      buildReportCrossGenerateInternalPrompt,
      createMainReportItem,
      id,
      messageApi,
      project,
      queueModuleChatSend,
      t
    ]
  )

  // 从文献新建后，等 activeItem 就绪再自动触发一秒生成
  useEffect(() => {
    const pending = pendingRefCrossGenRef.current
    if (!pending) return
    // 等待 activeItem 更新为新创建的报告项
    if (activeItem?.id !== pending.itemId) return
    pendingRefCrossGenRef.current = null
    handleCrossGenerate(pending.request)
  }, [activeItem?.id, handleCrossGenerate])

  const buildDeckSaveSlides = useCallback(
    (sourceSlides: SlideData[] = slidesRef.current) =>
      sourceSlides.map((slide, index) => {
        const noteFromState = speakerNotes.find((note) => note.slideIndex === index)?.content
        return {
          id: slide.id || `slide-${index + 1}`,
          title: slide.title || `Slide ${index + 1}`,
          html: slideDraftHtmlRef.current.get(index) || slide.html,
          speakerNotes: slide.speakerNotes ?? noteFromState ?? ''
        }
      }),
    [speakerNotes]
  )

  const persistSlidesToDeck = useCallback(
    async (nextSlides: SlideData[], options?: { silent?: boolean; selectedIndex?: number }) => {
      if (!activeItemId) return
      const localUpdatedAt = options?.silent ? new Date().toISOString() : undefined
      if (localUpdatedAt) {
        pendingLocalDeckCommitRef.current = {
          itemId: activeItemId,
          updatedAt: localUpdatedAt,
          slideIndex: options?.selectedIndex ?? selectedSlideIndex ?? 0
        }
      }
      const result = await reportSaveHtmlDeck({
        itemId: activeItemId,
        styleId: selectedStyleId,
        customStylePrompt,
        suppressUiRefresh: Boolean(options?.silent),
        updatedAt: localUpdatedAt,
        mode: 'replace',
        slides: buildDeckSaveSlides(nextSlides)
      })

      if (!result.success) {
        if (localUpdatedAt) pendingLocalDeckCommitRef.current = null
        const errorText = typeof result.error === 'string' ? result.error : JSON.stringify(result.error || {})
        logger.warn('HTML slide edit save failed', {
          itemId: activeItemId,
          slideIndex: options?.selectedIndex,
          error: errorText,
          warnings: result.warnings
        })
        messageApi.error(errorText || t('report.toast.save_change_failed'))
        return
      }

      pendingLocalDeckCommitRef.current = {
        itemId: activeItemId,
        updatedAt: result.updatedAt,
        slideIndex: options?.selectedIndex ?? selectedSlideIndex ?? 0
      }
      slidesRef.current = nextSlides
      if (options?.silent) {
        return
      }
      slideDraftHtmlRef.current.clear()
      setSlides(nextSlides)
      setSelectedSlideIndex((current) =>
        current === null
          ? Math.max(0, Math.min(options?.selectedIndex ?? 0, nextSlides.length - 1))
          : Math.max(0, Math.min(current, nextSlides.length - 1))
      )
    },
    [activeItemId, buildDeckSaveSlides, customStylePrompt, messageApi, selectedSlideIndex, selectedStyleId, t]
  )

  const pushSlideUndoSnapshot = useCallback((slideIndex: number, html: string) => {
    if (!html) return
    const stack = slideUndoStackRef.current.get(slideIndex) || []
    if (stack[stack.length - 1] === html) return
    const nextStack = [...stack, html].slice(-REPORT_SLIDE_UNDO_LIMIT)
    slideUndoStackRef.current.set(slideIndex, nextStack)
  }, [])

  const restoreHtmlSlideFromUndo = useCallback(
    async (slideIndex: number) => {
      const stack = slideUndoStackRef.current.get(slideIndex) || []
      const previousHtml = stack.pop()
      if (!previousHtml) return
      slideUndoStackRef.current.set(slideIndex, stack)
      if (silentSlideSaveTimerRef.current) clearTimeout(silentSlideSaveTimerRef.current)
      silentSlideSaveTimerRef.current = null
      silentSlideSaveStateRef.current = null

      slideDraftHtmlRef.current.set(slideIndex, previousHtml)
      const nextSlides = slidesRef.current.map((slide, index) =>
        index === slideIndex
          ? { ...slide, html: previousHtml }
          : { ...slide, html: slideDraftHtmlRef.current.get(index) || slide.html }
      )
      slidesRef.current = nextSlides
      setSlides(nextSlides)
      setSelectedSlideIndex(slideIndex)
      slidesContainerRef.current
        ?.querySelectorAll<HTMLIFrameElement>('.html-deck-slide-frame iframe')
        .forEach((frame) => {
          frame.contentDocument
            ?.querySelectorAll(`.element-selected,[${REPORT_UI_SELECTION_ATTR}]`)
            .forEach((element) => {
              element.classList.remove('element-selected')
              element.removeAttribute(REPORT_UI_SELECTION_ATTR)
            })
        })
      setSelectedElement(null)
      setSelectedElementPopover(null)
      await persistSlidesToDeck(nextSlides, { silent: true, selectedIndex: slideIndex })
    },
    [persistSlidesToDeck]
  )

  const scheduleSilentSlideSave = useCallback(
    (slideIndex: number, html: string) => {
      if (!activeItemId) return
      const currentSlides = slidesRef.current
      const currentSlide = currentSlides[slideIndex]
      if (!currentSlide) return
      const previousHtml = slideDraftHtmlRef.current.get(slideIndex) || currentSlide.html
      if (previousHtml === html) return

      const existingPending = silentSlideSaveStateRef.current
      const baseHtml =
        existingPending?.slideIndex === slideIndex && existingPending.baseHtml ? existingPending.baseHtml : previousHtml
      if (!existingPending || existingPending.slideIndex !== slideIndex) {
        pushSlideUndoSnapshot(slideIndex, previousHtml)
      }
      slideDraftHtmlRef.current.set(slideIndex, html)
      silentSlideSaveStateRef.current = { slideIndex, html, baseHtml }
      if (silentSlideSaveTimerRef.current) clearTimeout(silentSlideSaveTimerRef.current)
      silentSlideSaveTimerRef.current = setTimeout(async () => {
        const pending = silentSlideSaveStateRef.current
        silentSlideSaveStateRef.current = null
        silentSlideSaveTimerRef.current = null
        if (!pending) return
        const latestSlides = slidesRef.current.map((slide, index) =>
          index === pending.slideIndex ? { ...slide, html: pending.html } : slide
        )
        await persistSlidesToDeck(latestSlides, { silent: true, selectedIndex: pending.slideIndex })
      }, REPORT_SILENT_SAVE_DEBOUNCE_MS)
    },
    [activeItemId, persistSlidesToDeck, pushSlideUndoSnapshot]
  )

  const handleHtmlSlideCommit = useCallback(
    (slideIndex: number, html: string) => {
      scheduleSilentSlideSave(slideIndex, html)
    },
    [scheduleSilentSlideSave]
  )

  useEffect(() => {
    const handleUndoShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return
      const target = event.target as HTMLElement | null
      if (target?.closest('input,textarea,[contenteditable="true"],.ant-select-selector')) return
      if (!slidesRef.current.length) return
      const slideIndex = Math.max(0, Math.min(selectedSlideIndex ?? 0, slidesRef.current.length - 1))
      event.preventDefault()
      restoreHtmlSlideFromUndo(slideIndex)
    }
    window.addEventListener('keydown', handleUndoShortcut)
    return () => window.removeEventListener('keydown', handleUndoShortcut)
  }, [restoreHtmlSlideFromUndo, selectedSlideIndex])

  const clearSelectedPreviewElement = useCallback(() => {
    slidesContainerRef.current
      ?.querySelectorAll<HTMLIFrameElement>('.html-deck-slide-frame iframe')
      .forEach((frame) => {
        frame.contentDocument
          ?.querySelectorAll(`.element-selected,[${REPORT_UI_SELECTION_ATTR}]`)
          .forEach((element) => {
            element.classList.remove('element-selected')
            element.removeAttribute(REPORT_UI_SELECTION_ATTR)
          })
      })
    setSelectedElement(null)
    setSelectedElementPopover(null)
  }, [])

  const handleSpeakerNoteChange = useCallback(
    (slideIndex: number, content: string) => {
      const baseSlides = slidesRef.current.map((slide, index) => ({
        ...slide,
        html: slideDraftHtmlRef.current.get(index) || slide.html
      }))
      const nextSlides = baseSlides.map((slide, index) =>
        index === slideIndex ? { ...slide, speakerNotes: content } : slide
      )
      slidesRef.current = nextSlides
      setSlides(nextSlides)
      setSpeakerNotes((currentNotes) => {
        const notesMap = new Map(currentNotes.map((note) => [note.slideIndex, note.content]))
        if (content.trim()) {
          notesMap.set(slideIndex, content)
        } else {
          notesMap.delete(slideIndex)
        }
        return Array.from(notesMap.entries())
          .sort(([left], [right]) => left - right)
          .map(([noteSlideIndex, noteContent]) => ({ slideIndex: noteSlideIndex, content: noteContent }))
      })

      if (!activeItemId) return
      notesSaveStateRef.current = { slideIndex, content }
      if (notesSaveTimerRef.current) clearTimeout(notesSaveTimerRef.current)
      notesSaveTimerRef.current = setTimeout(async () => {
        const pending = notesSaveStateRef.current
        notesSaveStateRef.current = null
        notesSaveTimerRef.current = null
        if (!pending || !activeItemId) return
        const updatedAt = new Date().toISOString()
        pendingLocalDeckCommitRef.current = {
          itemId: activeItemId,
          updatedAt,
          slideIndex: pending.slideIndex
        }
        const result = await reportUpdateHtmlDeckSpeakerNotes(
          activeItemId,
          { slideIndex: pending.slideIndex, content: pending.content },
          { suppressUiRefresh: true, updatedAt }
        )
        if (!result.success) {
          pendingLocalDeckCommitRef.current = null
          messageApi.error(result.error || t('report.toast.notes_save_failed'))
          return
        }
        pendingLocalDeckCommitRef.current = {
          itemId: activeItemId,
          updatedAt: result.updatedAt,
          slideIndex: pending.slideIndex
        }
      }, REPORT_NOTES_SAVE_DEBOUNCE_MS)
    },
    [activeItemId, messageApi, t]
  )

  const selectSlideElement = useCallback(
    (
      target: Element,
      slideIndex: number,
      wrapperElement?: HTMLElement | null,
      options?: { popover?: SelectedElementPopover }
    ) => {
      if (!target || target.classList.contains('annotation-marker')) return

      const doc = target.ownerDocument
      doc
        .querySelectorAll(`[${REPORT_UI_SELECTION_ATTR}]`)
        .forEach((element) => element.removeAttribute(REPORT_UI_SELECTION_ATTR))
      const selectionId = makeReportUiSelectionId()
      target.setAttribute(REPORT_UI_SELECTION_ATTR, selectionId)
      const descriptor = buildReportElementSelection(target)
      const computed = target.ownerDocument?.defaultView?.getComputedStyle(target)
      const selected: SelectedReportElement = {
        selector: descriptor.selector,
        path: descriptor.path,
        selectionId,
        slideIndex,
        isTextElement: descriptor.isTextElement,
        style: computed
          ? {
              fontSize: computed.fontSize,
              fontWeight: computed.fontWeight,
              fontStyle: computed.fontStyle,
              fontFamily: computed.fontFamily,
              color: computed.color
            }
          : undefined
      }

      setSelectedSlideIndex(slideIndex)
      setSelectedElementPopover(options?.popover ?? 'format')

      // Calculate element position relative to slide container for element-level input
      const slideWrapper =
        wrapperElement || target.closest('[class*="SlideWrapper"]') || target.closest('.slide')?.parentElement
      if (slideWrapper) {
        const elRect = target.getBoundingClientRect()
        const wrapperRect = slideWrapper.getBoundingClientRect()
        const frameElement = target.ownerDocument?.defaultView?.frameElement as HTMLElement | null
        const frameRect = frameElement?.getBoundingClientRect()
        const scaleX = frameRect?.width ? frameRect.width / REPORT_DECK_CANVAS.renderWidthPx : 1
        const scaleY = frameRect?.height ? frameRect.height / REPORT_DECK_CANVAS.renderHeightPx : 1
        const absoluteLeft = (frameRect?.left || 0) + elRect.left * scaleX
        const absoluteBottom = (frameRect?.top || 0) + elRect.bottom * scaleY
        setSelectedElement({
          ...selected,
          position: {
            x: absoluteLeft - wrapperRect.left,
            y: absoluteBottom - wrapperRect.top + 4
          }
        })
      } else {
        setSelectedElement(selected)
      }

      // 高亮选中元素
      const allFrames = slidesContainerRef.current?.querySelectorAll<HTMLIFrameElement>('.html-deck-slide-frame iframe')
      allFrames?.forEach((frame) => {
        frame.contentDocument
          ?.querySelectorAll('.element-selected')
          .forEach((el) => el.classList.remove('element-selected'))
      })
      target.classList.add('element-selected')
    },
    []
  )

  const getActivePreviewFrameDocument = useCallback((): { doc: Document; slideIndex: number } | null => {
    const currentSlides = slidesRef.current
    if (!currentSlides.length) return null
    const slideIndex = Math.max(0, Math.min(selectedSlideIndex ?? 0, currentSlides.length - 1))
    const frame = slidesContainerRef.current?.querySelector<HTMLIFrameElement>('.html-deck-slide-frame iframe')
    const doc = frame?.contentDocument
    return doc ? { doc, slideIndex } : null
  }, [selectedSlideIndex])

  const resolveSelectedElementInDocument = useCallback(
    (doc: Document, element: SelectedReportElement): Element | null => {
      if (element.selectionId) {
        const selectedById = doc.querySelector(
          `[${REPORT_UI_SELECTION_ATTR}="${escapeReportCssAttribute(element.selectionId)}"]`
        )
        if (selectedById) return selectedById
      }
      try {
        return doc.querySelector(element.selector)
      } catch {
        return null
      }
    },
    []
  )

  const handleApplySelectedElementFormat = useCallback(
    (patch: ReportTextFormatPatch) => {
      if (!selectedElement?.isTextElement) return
      const frame = getActivePreviewFrameDocument()
      if (!frame) return
      const target = resolveSelectedElementInDocument(frame.doc, selectedElement)
      const win = frame.doc.defaultView
      if (!target || !win || !(target instanceof win.HTMLElement)) return

      if (patch.fontSize) target.style.fontSize = patch.fontSize
      if (patch.fontWeight) target.style.fontWeight = patch.fontWeight
      if (patch.fontStyle) target.style.fontStyle = patch.fontStyle
      if (patch.fontFamily) target.style.fontFamily = patch.fontFamily
      if (patch.color) target.style.color = patch.color

      const computed = win.getComputedStyle(target)
      const nextStyle = {
        fontSize: computed.fontSize,
        fontWeight: computed.fontWeight,
        fontStyle: computed.fontStyle,
        fontFamily: computed.fontFamily,
        color: computed.color
      }
      setSelectedElement((current) =>
        current && !areSelectedReportTextStylesEqual(current.style, nextStyle)
          ? { ...current, style: nextStyle }
          : current
      )
      scheduleSilentSlideSave(frame.slideIndex, serializeReportPreviewDocument(frame.doc))
    },
    [getActivePreviewFrameDocument, resolveSelectedElementInDocument, scheduleSilentSlideSave, selectedElement]
  )

  const handleStartSelectedElementTextEdit = useCallback(() => {
    if (!selectedElement?.isTextElement) return
    const frame = getActivePreviewFrameDocument()
    if (!frame) return
    const request: ReportTextEditRequest = {
      requestId: (textEditRequestIdRef.current += 1),
      selectionId: selectedElement.selectionId,
      selector: selectedElement.selector
    }
    setTextEditRequest(request)
    const previewWindow = frame.doc.defaultView as ReportPreviewWindow | null
    const started = previewWindow?.__easyideaStartTextEdit?.(request)
    if (started) {
      setSelectedElementPopover(null)
      return
    }
    const TextEditEvent = frame.doc.defaultView?.CustomEvent || CustomEvent
    frame.doc.dispatchEvent(
      new TextEditEvent(REPORT_START_TEXT_EDIT_EVENT, {
        detail: request
      })
    )
    setSelectedElementPopover(null)
  }, [getActivePreviewFrameDocument, selectedElement])

  const handleAddAnnotation = useCallback(
    (content: string) => {
      if (selectedSlideIndex === null) return

      const newAnnotation: SlideAnnotation = {
        id: uuid(),
        slideIndex: selectedSlideIndex,
        elementSelector: selectedElement?.selector || '.slide',
        elementPath: selectedElement?.path || '整页',
        content,
        resolved: false,
        position: selectedElement?.position ? { ...selectedElement.position } : undefined
      }

      setAnnotations((prev) => [...prev, newAnnotation])
      setSelectedElement(null)
      setSelectedElementPopover(null)
      messageApi.success(t('report.annotationAdded', '批注已添加'))
    },
    [selectedSlideIndex, selectedElement, t, messageApi]
  )

  const handleAddPageAnnotation = useCallback(
    (content: string) => {
      if (!slidesRef.current.length) return
      const slideIndex = Math.max(0, Math.min(selectedSlideIndex ?? 0, slidesRef.current.length - 1))

      const newAnnotation: SlideAnnotation = {
        id: uuid(),
        slideIndex,
        elementSelector: '.slide',
        elementPath: '整页',
        content,
        resolved: false
      }

      setAnnotations((prev) => [...prev, newAnnotation])
      messageApi.success(t('report.annotationAdded', '批注已添加'))
    },
    [selectedSlideIndex, t, messageApi]
  )

  // Add annotation for slide editor mode (uses slide editor state for context)
  const handleAddSlideEditorAnnotation = useCallback(
    (content: string) => {
      const store = useSlideDataStore.getState()
      const editorState = useEditorStateStore.getState()
      const slideIdx = store.slideIndex
      const activeIds = editorState.activeElementIdList
      const currentSlide = store.getCurrentSlide()

      // Determine if this is an element-level or page-level annotation
      let elementSelector = '.slide'
      let elementPath = '整页'
      if (activeIds.length === 1 && currentSlide) {
        const el = currentSlide.elements.find((e) => e.id === activeIds[0])
        if (el) {
          elementSelector = el.id
          const typeNames: Record<string, string> = {
            text: '文字',
            image: '图片',
            shape: '形状',
            chart: '图表',
            table: '表格',
            line: '线条'
          }
          elementPath = typeNames[el.type] || el.type
        }
      }

      const newAnnotation: SlideAnnotation = {
        id: uuid(),
        slideIndex: slideIdx,
        elementSelector,
        elementPath,
        content,
        resolved: false
      }

      setAnnotations((prev) => [...prev, newAnnotation])
      messageApi.success(t('report.annotationAdded', '批注已添加'))
    },
    [messageApi, t]
  )

  const handleEditAnnotation = useCallback((annId: string, newContent: string) => {
    setAnnotations((prev) => prev.map((a) => (a.id === annId ? { ...a, content: newContent } : a)))
  }, [])

  const handleDeleteAnnotation = useCallback((annId: string) => {
    setAnnotations((prev) => prev.filter((a) => a.id !== annId))
  }, [])

  const handleAnnotationPositionChange = useCallback((annId: string, position: { x: number; y: number }) => {
    setAnnotations((prev) => prev.map((a) => (a.id === annId ? { ...a, position } : a)))
  }, [])

  // 单条批注直接AI修改：已保存批注必须由报告批注删除工具在成功处理后清除。
  const handleDirectAIModify = useCallback(
    async (
      content: string,
      slideIndex: number,
      elementSelector?: string,
      elementPath?: string,
      annotationId?: string
    ) => {
      if (!activeItem || chatLoading || slideIndex < 0) return
      if (annotationId) {
        if (annotationSaveTimerRef.current) {
          clearTimeout(annotationSaveTimerRef.current)
          annotationSaveTimerRef.current = null
        }
        await db.report_items.update(activeItem.id, { annotationsJson: JSON.stringify(annotations) }).catch((error) => {
          logger.warn('flush report annotation before direct AI modify failed', {
            itemId: activeItem.id,
            annotationId,
            error: String(error)
          })
        })
      }

      const referenceContext =
        activeItem.itemType === 'reference_ppt' && activeItem.referenceId
          ? (() => {
              const ref = references?.find((r) => r.id === activeItem.referenceId)
              return ref
                ? `## 文献上下文\n本报告基于文献「${ref.title}」创建。若需补图或修正文献内容，请优先参考该文献；可先调用 references_get_markdown(refId="${ref.id}") 获取文献 Markdown 预览，必要时再用 file_read_lines 深读全文。`
                : ''
            })()
          : ''

      const prompt = [
        '请直接完成一次报告修改。',
        `报告ID (itemId): "${activeItem.id}"`,
        `目标页: 第${slideIndex + 1}页 (slideIndex: ${slideIndex})`,
        `目标区域线索: ${elementPath || '整页'}${elementSelector && elementSelector !== '.slide' ? `；旧定位线索: ${elementSelector}` : ''}`,
        annotationId ? `批注ID (annotationId): "${annotationId}"` : '',
        `用户要求: ${content}`,
        referenceContext,
        REPORT_OFFICIAL_SAVE_PROMPT_RULES,
        '请调用真实报告工具完成修改，不要只输出建议：',
        '1. 先调用 report_get_slide_details 检查该页元素、editableKinds、canBindAsset 和 recommendedAction。',
        '2. 插入图片/图表时，只能使用 references_get_images 或 datahub_get_item 返回的 asset；不要把目录、路径或 imagePath 文本写进正文。',
        '3. 仅改颜色/字号/文字/属性时，用 report_patch_html_slide，并优先使用旧定位线索 selector 做 set_style。',
        '4. recommendedAction=bind_asset 用 report_bind_slide_asset；recommendedAction=update_element 用 report_update_slide_elements；recommendedAction=replace_slide 或局部无法落地时用 report_replace_slide。',
        '5. HTML deck 没有稳定元素 id 且 report_patch_html_slide 不适配时，不要尝试直接改文件；必须用 report_get_deck(includeHtml=true) 取完整 slideHtml 后调用 report_replace_slide。',
        '6. 必须调用报告保存工具、校验目标页确实变化后再结束回复。',
        annotationId
          ? '7. 只有在这条批注确实完成并校验通过后，必须调用 report_delete_annotations 删除该 annotationId；失败或未完成时必须保留批注。'
          : ''
      ]
        .filter(Boolean)
        .join('\n\n')

      setSelectedElement(null)
      setApplyingAnnotations(true)
      setShowChat(true)
      setChatMode('vibe')
      pendingAnnotationPromptRef.current = {
        visiblePrompt: '请根据批注修改当前报告',
        internalSystemPrompt: prompt
      }
      setTriggerAnnotationSend((n) => n + 1)
    },
    [activeItem, annotations, chatLoading, references]
  )

  const handleApplyAnnotations = useCallback(async () => {
    const pendingAnnotations = annotations.filter((a) => !a.resolved)
    if (pendingAnnotations.length === 0) {
      messageApi.info(t('report.toast.no_pending_annotations'))
      return
    }
    if (chatLoading || !activeItem) return
    if (annotationSaveTimerRef.current) {
      clearTimeout(annotationSaveTimerRef.current)
      annotationSaveTimerRef.current = null
    }
    await db.report_items.update(activeItem.id, { annotationsJson: JSON.stringify(annotations) }).catch((error) => {
      logger.warn('flush report annotations before AI apply failed', {
        itemId: activeItem.id,
        error: String(error)
      })
    })

    const annotationsBySlide = pendingAnnotations.reduce(
      (acc, ann) => {
        if (!acc[ann.slideIndex]) acc[ann.slideIndex] = []
        acc[ann.slideIndex].push(ann)
        return acc
      },
      {} as Record<number, SlideAnnotation[]>
    )

    const referenceContext =
      activeItem.itemType === 'reference_ppt' && activeItem.referenceId
        ? (() => {
            const ref = references?.find((r) => r.id === activeItem.referenceId)
            return ref
              ? `## 文献上下文\n本报告基于文献「${ref.title}」创建。若需补图或修正文献内容，请优先参考该文献；可先调用 references_get_markdown(refId="${ref.id}") 获取文献 Markdown 预览，必要时再用 file_read_lines 深读全文。`
              : ''
          })()
        : ''

    let prompt = [
      '请根据以下批注批量修改报告。',
      `报告ID (itemId): "${activeItem.id}"`,
      referenceContext,
      REPORT_OFFICIAL_SAVE_PROMPT_RULES,
      '请逐页调用真实报告工具完成修改，不要只输出建议。',
      '每页先调用 report_get_slide_details 检查元素与 recommendedAction；插图只能使用 references_get_images 或 datahub_get_item 返回的 asset，不要把目录、路径或 imagePath 文本写进正文。',
      '仅改颜色/字号/文字/属性时，用 report_patch_html_slide，并优先使用批注里的旧定位线索 selector 做 set_style。',
      'recommendedAction=bind_asset 用 report_bind_slide_asset；recommendedAction=update_element 用 report_update_slide_elements；recommendedAction=replace_slide 或局部不兼容时用 report_replace_slide。',
      'HTML deck 没有稳定元素 id 时，必须用 report_get_deck(includeHtml=true) 取完整 slideHtml 后调用 report_replace_slide。',
      '每成功处理并校验通过一条批注后，必须立刻调用 report_delete_annotations 删除对应 annotationId；未完成、无法确定或工具失败的批注必须保留。',
      '最终回复必须逐条列出 annotationId、实际修改动作、校验方式，以及是否已调用 report_delete_annotations 删除。'
    ]
      .filter(Boolean)
      .join('\n\n')

    for (const [indexStr, slideAnnotations] of Object.entries(annotationsBySlide)) {
      const index = parseInt(indexStr)
      const details = slideAnnotations
        .map(
          (ann, i) =>
            `${i + 1}. annotationId="${ann.id}" 【${ann.elementPath || '整页'}】${ann.elementSelector && ann.elementSelector !== '.slide' ? `(旧定位: ${ann.elementSelector})` : ''}: ${ann.content}`
        )
        .join('\n')

      prompt += `\n\n### 第${index + 1}页 (slideIndex: ${index})\n${details}`
    }

    prompt +=
      '\n\n请依次处理所有可落地批注：每次实际修改必须调用报告保存工具；修改成功并用 report_get_slides 或 report_get_slide_details 校验后，立即调用 report_delete_annotations 删除对应 annotationId。直接编辑磁盘 HTML 文件不算完成。'

    setApplyingAnnotations(true)
    setShowChat(true)
    setChatMode('vibe')
    pendingAnnotationPromptRef.current = {
      visiblePrompt: '请根据批注修改当前报告',
      internalSystemPrompt: prompt
    }
    setTriggerAnnotationSend((n) => n + 1)
  }, [annotations, messageApi, chatLoading, activeItem, references])

  // Apply annotations for slide editor mode (element-based)
  const handleApplySlideEditorAnnotations = useCallback(async () => {
    const pendingAnnotations = annotations.filter((a) => !a.resolved)
    if (pendingAnnotations.length === 0) {
      messageApi.info(t('report.toast.no_pending_annotations'))
      return
    }
    if (chatLoading || !activeItem) return

    if (annotationSaveTimerRef.current) {
      clearTimeout(annotationSaveTimerRef.current)
      annotationSaveTimerRef.current = null
    }
    await db.report_items.update(activeItem.id, { annotationsJson: JSON.stringify(annotations) }).catch((error) => {
      logger.warn('flush report annotations before slide editor AI apply failed', {
        itemId: activeItem.id,
        error: String(error)
      })
    })

    const store = useSlideDataStore.getState()
    const allSlides = store.slides

    // Group annotations by slide index
    const annotationsBySlide = pendingAnnotations.reduce(
      (acc, ann) => {
        if (!acc[ann.slideIndex]) acc[ann.slideIndex] = []
        acc[ann.slideIndex].push(ann)
        return acc
      },
      {} as Record<number, SlideAnnotation[]>
    )

    let prompt = `请根据以下批注修改对应的幻灯片元素。
报告ID (itemId): "${activeItem.id}"

请直接调用真实报告工具完成修改，不要只输出建议；目标页定位、资产绑定、元素微调与整页替换规则以内置 Skill 和工具返回结果为准。
${
  activeItem.itemType === 'reference_ppt' && activeItem.referenceId
    ? (
        () => {
          const ref = references?.find((r) => r.id === activeItem.referenceId)
          return ref
            ? `\n## 🎯 文献上下文\n本报告基于文献「${ref.title}」创建，修改内容时请优先参考该文献。\n可先使用 references_get_markdown(refId="${ref.id}") 获取文献 Markdown 预览，必要时再用 file_read_lines 深读全文。\n`
            : ''
        }
      )()
    : ''
}
`

    for (const [indexStr, slideAnnotations] of Object.entries(annotationsBySlide)) {
      const index = parseInt(indexStr)
      const slide = allSlides[index]
      if (!slide) continue

      const elementsDesc = slide.elements
        .map((el) => {
          let desc = `  - ID: ${el.id}, 类型: ${el.type}`
          if (el.type === 'text') desc += `, 内容: ${(el as any).content || ''}`
          if (el.type === 'chart')
            desc += `, 图表类型: ${(el as any).chartType}, 数据: ${JSON.stringify((el as any).data)}`
          if (el.type === 'table') desc += `, ${(el as any).data?.length}行${(el as any).colWidths?.length}列`
          if (el.type === 'latex') desc += `, 公式: ${(el as any).latex || ''}`
          desc += `, 位置: left=${el.left} top=${el.top} width=${el.width} height=${(el as any).height ?? 0}`
          return desc
        })
        .join('\n')

      const details = slideAnnotations
        .map(
          (ann, i) =>
            `${i + 1}. annotationId="${ann.id}" 【${ann.elementPath || '整页'}】${ann.elementSelector !== '.slide' ? `(元素ID: ${ann.elementSelector})` : ''}: ${ann.content}`
        )
        .join('\n')

      prompt += `### 第${index + 1}页 (slideIndex: ${index})
元素列表:
${elementsDesc}

批注:
${details}

`
    }

    prompt += `请分析每个批注，然后根据页面能力提示调用合适的真实报告工具执行修改。每成功修改并校验通过一条批注后，必须调用 report_delete_annotations 删除对应 annotationId；失败或未完成的批注必须保留。注意：你必须调用工具，不要只输出JSON文本。`

    setApplyingAnnotations(true)
    setShowChat(true)
    setChatMode('vibe')
    pendingAnnotationPromptRef.current = {
      visiblePrompt: '请处理当前幻灯片批注',
      internalSystemPrompt: prompt
    }
    setTriggerAnnotationSend((n) => n + 1)
  }, [annotations, messageApi, chatLoading, activeItem, references])

  const handleGenerateSpeakerNotes = useCallback(async () => {
    if (chatLoading || !activeItem) return

    // 检查是否有幻灯片
    if (slideEditorMode) {
      const store = useSlideDataStore.getState()
      if (store.slides.length === 0) {
        messageApi.warning(t('report.toast.no_slide_content'))
        return
      }
    } else {
      if (slides.length === 0) {
        messageApi.warning(t('report.toast.no_slide_content'))
        return
      }
    }

    // 构建演讲稿生成prompt - 让AI自己调用工具获取内容
    const prompt = `请为报告「${activeItem.title}」生成演讲稿。

## 步骤
1. 调用 report_get_slides 工具获取页目录（itemId: "${activeItem.id}"），拿到总页数、每页ID、预览文本。
2. 分批调用 report_get_slide_details 工具获取每页详情：
   - 通过 pageNumbers 传入需要读取的页号列表（从1开始）
   - 每次最多15页，如总页数超过15，请分批读取直到覆盖所有页面
3. 仔细阅读每页详情（包括文本、图表数据、表格等），针对具体内容生成演讲稿：
   - 标题页/目录页/致谢页：约30字简洁引导
   - 内容页：约100-200字，结合页面具体文字、图表数据、表格内容进行讲解
   - 要求：精炼扼要，口语化表达，针对每页的具体内容展开
4. 调用 report_update_notes 工具保存演讲稿（itemId同上）。speakerNotesJson 必须是 JSON 数组，推荐格式：
   [{"pageNumber":1,"content":"本页演讲稿内容"},{"pageNumber":2,"content":"本页演讲稿内容"}]
   也可以用 slideIndex，但 slideIndex 从0开始；不要只在聊天里输出演讲稿。

注意：必须根据获取到的实际内容生成，不要凭空编造。`

    // 发送到AI聊天面板
    setShowChat(true)
    setChatMode('vibe')
    setGeneratingNotes(true)
    pendingAnnotationPromptRef.current = {
      visiblePrompt: '请为当前报告生成演讲稿',
      internalSystemPrompt: prompt
    }
    setTriggerAnnotationSend((n) => n + 1)
  }, [slides, messageApi, activeItem, chatLoading, slideEditorMode, t])

  // Import a disk HTML presentation into the current report item
  const handleImportDiskPresentation = useCallback(
    async (filePath: string) => {
      if (!activeItemId) return
      try {
        const htmlContent = await window.api.fs.readText(filePath)
        if (!htmlContent) {
          messageApi.error(t('report.toast.file_empty'))
          return
        }
        // Parse slides from the full HTML document
        const parser = new DOMParser()
        const doc = parser.parseFromString(htmlContent, 'text/html')
        // Try reveal.js sections first, then fall back to .slide elements
        let slideElements = doc.querySelectorAll('section')
        if (slideElements.length === 0) {
          slideElements = doc.querySelectorAll('.slide')
        }
        if (slideElements.length > 0) {
          const importedSlides: SlideData[] = Array.from(slideElements)
            .filter((el) => !el.querySelector('section')) // skip parent sections in nested reveal.js
            .map((el, index) => {
              const heading = el.querySelector('h1, h2, h3')?.textContent || undefined
              // Wrap in our slide div format
              const isTitle = index === 0
              const isThanks = el.textContent?.includes('感谢') || el.textContent?.includes('Thank')
              const slideType = isTitle ? 'title' : isThanks ? 'thanks' : 'content'
              return {
                html: `<div class="slide ${slideType}-slide" data-slide-type="${slideType}" data-slide-id="slide-${index}">${el.innerHTML}<span class="slide-number">${index + 1}</span></div>`,
                title: heading
              }
            })
          setSlides(importedSlides)
          const slidesHtml = importedSlides.map((s) => s.html).join('\n')
          await db.report_items.update(activeItemId, {
            slidesHtml
          })
          messageApi.success(t('report.toast.imported_slides', { num: importedSlides.length }))
        } else {
          // No structured slides found, import as single slide
          const bodyContent = doc.body.innerHTML
          const singleSlide: SlideData[] = [
            {
              html: `<div class="slide content-slide" data-slide-type="content" data-slide-id="slide-0">${bodyContent}<span class="slide-number">1</span></div>`,
              title: doc.title || undefined
            }
          ]
          setSlides(singleSlide)
          const slidesHtml = singleSlide.map((s) => s.html).join('\n')
          await db.report_items.update(activeItemId, {
            slidesHtml
          })
          messageApi.success(t('report.toast.imported_single'))
        }
      } catch (error) {
        logger.error('Failed to import disk presentation', error instanceof Error ? error : new Error(String(error)), {
          itemId: activeItemId,
          filePath
        })
        messageApi.error(t('report.toast.import_failed'))
      }
    },
    [activeItemId, activeItem?.version, messageApi, t]
  )

  // Open a disk presentation in external browser/viewer
  const handleOpenDiskPresentation = useCallback((filePath: string) => {
    window.api.file.openPath(filePath)
  }, [])

  const handleExportDeckFormat = useCallback(
    async (format: 'pptx' | 'pdf' | 'html') => {
      if (!activeItem) return
      if (!activeItem.htmlFilePath) {
        messageApi.warning(t('report.toast.no_exportable_deck'))
        return
      }

      try {
        const outputPath = await window.api.file.selectSavePath(getReportExportFileName(activeItem.title, format), {
          filters: getReportExportFilters(format)
        })
        if (!outputPath) {
          messageApi.info(t('report.toast.export_cancelled'))
          return
        }
        setExporting(true)
        const result = await reportExportDeck({ itemId: activeItem.id, format, outputPath })
        if (!result.success) {
          messageApi.error(result.error || t('report.toast.export_failed'))
          return
        }
        if (result.outputPath) {
          await window.api.file.openPath(result.outputPath)
        }
        if (result.warnings?.length) {
          messageApi.warning(result.warnings.slice(0, 2).join('；'))
        } else {
          messageApi.success(
            format === 'pptx'
              ? t('report.toast.exported_pptx')
              : format === 'pdf'
                ? t('report.toast.exported_pdf')
                : t('report.toast.exported_html')
          )
        }
      } catch (error) {
        logger.error('HTML deck export failed', error instanceof Error ? error : new Error(String(error)), {
          itemId: activeItem.id,
          format
        })
        messageApi.error(t('report.toast.export_failed'))
      } finally {
        setExporting(false)
      }
    },
    [activeItem, messageApi, t]
  )

  const exportMenuItems = useMemo<MenuProps['items']>(
    () => [
      { key: 'pdf', label: t('report.exportPdf') },
      { key: 'html', label: t('report.exportHtml') }
    ],
    [t]
  )

  const handleExportMenuClick = useCallback<NonNullable<MenuProps['onClick']>>(
    ({ key }) => {
      if (key === 'pdf' || key === 'html') {
        handleExportDeckFormat(key)
      }
    },
    [handleExportDeckFormat]
  )

  const getMaterializedSlides = useCallback(
    () =>
      slidesRef.current.map((slide, index) => ({ ...slide, html: slideDraftHtmlRef.current.get(index) || slide.html })),
    []
  )

  const syncSpeakerNotesFromSlides = useCallback((nextSlides: SlideData[]) => {
    setSpeakerNotes(
      nextSlides
        .map((slide, index) => ({ slideIndex: index, content: String(slide.speakerNotes || '').trim() }))
        .filter((note) => note.content)
    )
  }, [])

  const persistStructuralSlides = useCallback(
    async (nextSlides: SlideData[], selectedIndex: number) => {
      if (silentSlideSaveTimerRef.current) clearTimeout(silentSlideSaveTimerRef.current)
      silentSlideSaveTimerRef.current = null
      silentSlideSaveStateRef.current = null
      slideDraftHtmlRef.current.clear()
      slidesRef.current = nextSlides
      setSlides(nextSlides)
      setSelectedSlideIndex(Math.max(0, Math.min(selectedIndex, nextSlides.length - 1)))
      setSelectedElement(null)
      setSelectedElementPopover(null)
      syncSpeakerNotesFromSlides(nextSlides)
      await persistSlidesToDeck(nextSlides, {
        selectedIndex: Math.max(0, Math.min(selectedIndex, nextSlides.length - 1))
      })
    },
    [persistSlidesToDeck, syncSpeakerNotesFromSlides]
  )

  const remapAnnotationsAfterDelete = useCallback((deletedIndex: number) => {
    setAnnotations((current) =>
      current
        .filter((annotation) => annotation.slideIndex !== deletedIndex)
        .map((annotation) =>
          annotation.slideIndex > deletedIndex ? { ...annotation, slideIndex: annotation.slideIndex - 1 } : annotation
        )
    )
  }, [])

  const remapAnnotationsAfterInsert = useCallback((insertIndex: number) => {
    setAnnotations((current) =>
      current.map((annotation) =>
        annotation.slideIndex > insertIndex ? { ...annotation, slideIndex: annotation.slideIndex + 1 } : annotation
      )
    )
  }, [])

  const remapAnnotationsAfterReorder = useCallback((fromIndex: number, toIndex: number, slideCount: number) => {
    const order = Array.from({ length: slideCount }, (_, index) => index)
    const [moved] = order.splice(fromIndex, 1)
    order.splice(toIndex, 0, moved)
    const oldToNew = new Map<number, number>()
    order.forEach((oldIndex, newIndex) => oldToNew.set(oldIndex, newIndex))
    setAnnotations((current) =>
      current.map((annotation) => ({
        ...annotation,
        slideIndex: oldToNew.get(annotation.slideIndex) ?? annotation.slideIndex
      }))
    )
  }, [])

  const handleAddHtmlDeckSlide = useCallback(async () => {
    const baseSlides = getMaterializedSlides()
    const nextSlide: SlideData = {
      id: `slide-${uuid()}`,
      title: `Slide ${baseSlides.length + 1}`,
      html: SLIDE_TEMPLATES.content,
      baseHref: baseSlides[0]?.baseHref,
      speakerNotes: ''
    }
    await persistStructuralSlides([...baseSlides, nextSlide], baseSlides.length)
  }, [getMaterializedSlides, persistStructuralSlides])

  const handleDeleteHtmlDeckSlide = useCallback(
    async (slideIndex: number) => {
      const baseSlides = getMaterializedSlides()
      if (baseSlides.length <= 1) {
        messageApi.warning(t('report.toast.keep_one_slide'))
        return
      }
      const nextSlides = baseSlides.filter((_, index) => index !== slideIndex)
      remapAnnotationsAfterDelete(slideIndex)
      await persistStructuralSlides(nextSlides, Math.min(slideIndex, nextSlides.length - 1))
    },
    [getMaterializedSlides, messageApi, persistStructuralSlides, remapAnnotationsAfterDelete, t]
  )

  const handleDuplicateHtmlDeckSlide = useCallback(
    async (slideIndex: number) => {
      const baseSlides = getMaterializedSlides()
      const sourceSlide = baseSlides[slideIndex]
      if (!sourceSlide) return
      const nextSlide: SlideData = {
        ...sourceSlide,
        id: `slide-${uuid()}`,
        title: `${sourceSlide.title || `Slide ${slideIndex + 1}`} 副本`
      }
      const nextSlides = [...baseSlides]
      nextSlides.splice(slideIndex + 1, 0, nextSlide)
      remapAnnotationsAfterInsert(slideIndex)
      await persistStructuralSlides(nextSlides, slideIndex + 1)
    },
    [getMaterializedSlides, persistStructuralSlides, remapAnnotationsAfterInsert]
  )

  const handleReorderHtmlDeckSlide = useCallback(
    async (fromIndex: number, toIndex: number) => {
      const baseSlides = getMaterializedSlides()
      if (fromIndex === toIndex || !baseSlides[fromIndex] || !baseSlides[toIndex]) return
      const nextSlides = [...baseSlides]
      const [moved] = nextSlides.splice(fromIndex, 1)
      nextSlides.splice(toIndex, 0, moved)
      remapAnnotationsAfterReorder(fromIndex, toIndex, baseSlides.length)
      await persistStructuralSlides(nextSlides, toIndex)
    },
    [getMaterializedSlides, persistStructuralSlides, remapAnnotationsAfterReorder]
  )

  const pendingAnnotationsCount = useMemo(() => annotations.filter((a) => !a.resolved).length, [annotations])
  const selectedStylePreset = useMemo(
    () => getReportStylePreset(selectedStyleId, customStylePrompt),
    [customStylePrompt, selectedStyleId]
  )
  const selectedStyleLabel =
    selectedStyleId === CUSTOM_REPORT_STYLE_ID ? t('report.custom') : getReportStyleDisplayName(selectedStylePreset, t)
  const reportImagePptModeEnabled = useAppSelector((state) => state.datahubAi.reportImagePptModeEnabled)
  const reportImagePptContextPrompt = useMemo(() => {
    if (!reportImagePptModeEnabled) return ''
    return buildReportImagePptModeContextPrompt({
      activeItemId: activeItem?.id,
      activeItemTitle: activeItem?.title,
      projectName: project?.name,
      selectedSlideIndex: slideEditorMode ? slideEditorSlideIndex : selectedSlideIndex,
      selectedStyleLabel,
      slideCount: slideEditorMode ? slideEditorSlidesCount : slides.length
    })
  }, [
    activeItem?.id,
    activeItem?.title,
    project?.name,
    reportImagePptModeEnabled,
    selectedSlideIndex,
    selectedStyleLabel,
    slideEditorMode,
    slideEditorSlideIndex,
    slideEditorSlidesCount,
    slides.length
  ])
  const reportDefaultSelectedSkills = useMemo<SelectedSkillReference[] | undefined>(
    () => (reportImagePptModeEnabled ? [REPORT_IMAGE_PPT_WORKFLOW_SKILL] : undefined),
    [reportImagePptModeEnabled]
  )
  const reportContextPromptBuilder = useMemo<(() => string) | undefined>(() => {
    const prompt = reportImagePptContextPrompt.trim()
    return prompt ? () => prompt : undefined
  }, [reportImagePptContextPrompt])
  const activePreviewSlideIndex =
    slides.length > 0 ? Math.max(0, Math.min(selectedSlideIndex ?? 0, slides.length - 1)) : null
  const activePreviewSlide = activePreviewSlideIndex === null ? null : slides[activePreviewSlideIndex]
  const activePreviewSlideHtml =
    activePreviewSlideIndex === null
      ? ''
      : slideDraftHtmlRef.current.get(activePreviewSlideIndex) || activePreviewSlide?.html || ''

  return (
    <Container>
      {contextHolder}
      <Splitter>
        <Splitter.Panel defaultSize={220} min={180} max={320}>
          <LeftPanel>
            <ItemsHeader data-tour="report-items-header">
              <span>{t('report.items', '报告列表')}</span>
              <Space size={4}>
                <Tooltip title={t('report.createMain', '新建主报告')}>
                  <HeaderButton onClick={() => setCreateItemOpen(true)}>
                    <Plus size={14} />
                  </HeaderButton>
                </Tooltip>
                <Tooltip title={t('report.createFromRef', '从文献新建')}>
                  <HeaderButton onClick={() => setCreateFromRefOpen(true)}>
                    <BookOpen size={14} />
                  </HeaderButton>
                </Tooltip>
              </Space>
            </ItemsHeader>
            <ItemsList>
              {reportItems?.map((item) => (
                <ItemCard key={item.id} $active={item.id === activeItemId} onClick={() => setActiveItemId(item.id)}>
                  <ItemIcon>
                    {item.itemType === 'reference_ppt' ? <BookOpen size={16} /> : <Presentation size={16} />}
                  </ItemIcon>
                  <ItemInfo>
                    <ItemTitle>{item.title || t('report.untitled', '未命名')}</ItemTitle>
                    <ItemMeta>
                      <Tag color={item.itemType === 'main' ? 'blue' : 'purple'} style={{ fontSize: 10 }}>
                        {item.itemType === 'main' ? 'Main' : t('report.reference_ppt_tag')}
                      </Tag>
                    </ItemMeta>
                  </ItemInfo>
                  <ItemActions className="item-actions">
                    <Popconfirm
                      title={t('common.delete_confirm', '确定删除?')}
                      onConfirm={(e) => {
                        e?.stopPropagation()
                        handleDeleteItem(item.id)
                      }}
                      onCancel={(e) => e?.stopPropagation()}>
                      <ActionBtn onClick={(e) => e.stopPropagation()}>
                        <Trash size={12} />
                      </ActionBtn>
                    </Popconfirm>
                  </ItemActions>
                </ItemCard>
              ))}
              {(!reportItems || reportItems.length === 0) && (
                <EmptyItems>
                  <Presentation size={32} opacity={0.3} />
                  <span>{t('report.noItems', '暂无报告')}</span>
                  <Button type="primary" size="small" onClick={() => setCreateItemOpen(true)}>
                    {t('report.createFirst', '创建第一个')}
                  </Button>
                </EmptyItems>
              )}
            </ItemsList>
            {selfAuthor && (
              <PresenterCard>
                <User size={14} />
                <span>{selfAuthor.name}</span>
                {selfAuthor.supervisor && (
                  <span style={{ fontSize: 11 }}>{t('report.supervisor', { name: selfAuthor.supervisor })}</span>
                )}
              </PresenterCard>
            )}
          </LeftPanel>
        </Splitter.Panel>

        <Splitter.Panel>
          {activeItem ? (
            <MainPanel>
              <Toolbar data-tour="report-toolbar">
                <ToolbarLeft>
                  <span style={{ fontWeight: 600 }}>{activeItem.title || t('report.untitled', '未命名')}</span>
                </ToolbarLeft>
                <ToolbarRight>
                  <Tooltip title={t('report.ai_assistant')}>
                    <Button
                      type={showChat ? 'primary' : 'text'}
                      icon={<Chat size={14} />}
                      onClick={() => setShowChat((v) => !v)}
                    />
                  </Tooltip>
                </ToolbarRight>
              </Toolbar>
              <ActionBar>
                <Space wrap>
                  {id && (
                    <CrossGenerateButton
                      targetModule="report"
                      projectId={id}
                      onGenerate={handleCrossGenerate}
                      disabled={generating || aiSlideGenerating || chatLoading}
                    />
                  )}
                  <Button icon={<Palette size={14} />} onClick={() => setTemplatePickerOpen(true)}>
                    <StyleButtonContent>
                      <StyleSwatch
                        $color={selectedStylePreset.accentColor || '#1677ff'}
                        $background={selectedStylePreset.backgroundColor || '#ffffff'}
                      />
                      <span>
                        {t('report.selectStyle', '风格')}: {selectedStyleLabel}
                      </span>
                    </StyleButtonContent>
                  </Button>
                  <Badge count={pendingAnnotationsCount}>
                    <Button icon={<Chat size={14} />} onClick={() => setAnnotationDrawerOpen(true)}>
                      {t('report.viewAnnotations', '查看批注')}
                    </Button>
                  </Badge>
                  <Tooltip title={showAnnotations ? t('report.hide_annotations') : t('report.show_annotations')}>
                    <Button
                      type={showAnnotations ? 'default' : 'dashed'}
                      icon={showAnnotations ? <Eye size={14} /> : <EyeSlash size={14} />}
                      onClick={() => setShowAnnotations((v) => !v)}
                    />
                  </Tooltip>
                  <Button
                    type="primary"
                    icon={<MagicWand size={14} />}
                    loading={applyingAnnotations}
                    onClick={slideEditorMode ? handleApplySlideEditorAnnotations : handleApplyAnnotations}
                    disabled={pendingAnnotationsCount === 0}>
                    {t('report.applyAnnotations', 'AI应用批注')}
                  </Button>
                  <Tooltip
                    title={
                      speakerNotes.length > 0
                        ? t('report.regenerateNotes', '重新生成演讲稿')
                        : t('report.generateNotes', 'AI生成演讲稿')
                    }>
                    <Button icon={<Sparkle size={14} />} loading={generatingNotes} onClick={handleGenerateSpeakerNotes}>
                      {t('report.generateNotesShort', '生成备注')}
                    </Button>
                  </Tooltip>
                  <Space.Compact>
                    <Button
                      type="primary"
                      icon={<Download size={14} />}
                      loading={exporting}
                      onClick={() => handleExportDeckFormat('pptx')}>
                      {t('report.exportPptx', '导出PPTX')}
                    </Button>
                    <Dropdown menu={{ items: exportMenuItems, onClick: handleExportMenuClick }} trigger={['click']}>
                      <Button loading={exporting}>{t('report.moreExports', '更多')}</Button>
                    </Dropdown>
                  </Space.Compact>
                </Space>
              </ActionBar>
              {slideEditorMode ? (
                <div style={{ flex: 1, overflow: 'hidden' }} data-tour="report-canvas">
                  <SlideEditor
                    onExport={() => handleExportDeckFormat('pptx')}
                    annotations={annotations}
                    showAnnotations={showAnnotations}
                    onAddAnnotation={handleAddSlideEditorAnnotation}
                    onDeleteAnnotation={handleDeleteAnnotation}
                  />
                </div>
              ) : (
                <HtmlDeckWorkspace>
                  {slides.length > 0 && (
                    <HtmlDeckSlideNav $collapsed={slideNavCollapsed}>
                      <HtmlDeckSlideNavHeader $collapsed={slideNavCollapsed}>
                        {!slideNavCollapsed && <span>{t('report.slides')}</span>}
                        <HtmlDeckSlideNavHeaderActions>
                          <Tooltip title={t('report.addSlide', '添加页')}>
                            <HeaderButton onClick={handleAddHtmlDeckSlide}>
                              <Plus size={14} />
                            </HeaderButton>
                          </Tooltip>
                          <Tooltip
                            title={slideNavCollapsed ? t('report.expand_slide_list') : t('report.collapse_slide_list')}>
                            <HeaderButton onClick={() => setSlideNavCollapsed((value) => !value)}>
                              <CaretRight
                                size={14}
                                style={{ transform: slideNavCollapsed ? 'rotate(0deg)' : 'rotate(180deg)' }}
                              />
                            </HeaderButton>
                          </Tooltip>
                        </HtmlDeckSlideNavHeaderActions>
                      </HtmlDeckSlideNavHeader>
                      {slideNavCollapsed ? (
                        <CollapsedSlideNavList>
                          {slides.map((slide, index) => (
                            <Dropdown
                              key={slide.id || `${slide.title || 'slide'}-${index}`}
                              trigger={['contextMenu']}
                              menu={{
                                items: [
                                  { key: 'duplicate', label: t('report.duplicate_insert') },
                                  {
                                    key: 'delete',
                                    label: t('common.delete'),
                                    danger: true,
                                    disabled: slides.length <= 1
                                  }
                                ],
                                onClick: ({ key }) => {
                                  if (key === 'delete') handleDeleteHtmlDeckSlide(index)
                                  if (key === 'duplicate') handleDuplicateHtmlDeckSlide(index)
                                }
                              }}>
                              <CollapsedSlideNavItem
                                type="button"
                                title={slide.title || t('report.page_n', { num: index + 1 })}
                                $active={activePreviewSlideIndex === index}
                                onClick={() => {
                                  setSelectedSlideIndex(index)
                                  clearSelectedPreviewElement()
                                }}>
                                {index + 1}
                              </CollapsedSlideNavItem>
                            </Dropdown>
                          ))}
                        </CollapsedSlideNavList>
                      ) : (
                        <HtmlDeckSlideNavList>
                          {slides.map((slide, index) => (
                            <Dropdown
                              key={slide.id || `${slide.title || 'slide'}-${index}`}
                              trigger={['contextMenu']}
                              menu={{
                                items: [
                                  { key: 'duplicate', label: t('report.duplicate_insert') },
                                  {
                                    key: 'delete',
                                    label: t('common.delete'),
                                    danger: true,
                                    disabled: slides.length <= 1
                                  }
                                ],
                                onClick: ({ key }) => {
                                  if (key === 'delete') handleDeleteHtmlDeckSlide(index)
                                  if (key === 'duplicate') handleDuplicateHtmlDeckSlide(index)
                                }
                              }}>
                              <HtmlDeckSlideNavItem
                                type="button"
                                draggable
                                $active={activePreviewSlideIndex === index}
                                $dragging={draggingSlideIndex === index}
                                onDragStart={(event) => {
                                  setDraggingSlideIndex(index)
                                  event.dataTransfer.effectAllowed = 'move'
                                  event.dataTransfer.setData('text/plain', String(index))
                                }}
                                onDragOver={(event) => {
                                  event.preventDefault()
                                  event.dataTransfer.dropEffect = 'move'
                                }}
                                onDragEnd={() => setDraggingSlideIndex(null)}
                                onDrop={(event) => {
                                  event.preventDefault()
                                  const fromIndex = Number(event.dataTransfer.getData('text/plain'))
                                  setDraggingSlideIndex(null)
                                  if (Number.isInteger(fromIndex)) handleReorderHtmlDeckSlide(fromIndex, index)
                                }}
                                onClick={() => {
                                  setSelectedSlideIndex(index)
                                  clearSelectedPreviewElement()
                                }}>
                                <HtmlDeckSlideNavNumber>{index + 1}</HtmlDeckSlideNavNumber>
                                <HtmlDeckSlideThumb>
                                  <ReportSlideThumbnailFrame
                                    html={slideDraftHtmlRef.current.get(index) || slide.html}
                                    baseHref={slide.baseHref}
                                    index={index}
                                  />
                                </HtmlDeckSlideThumb>
                                <HtmlDeckSlideNavTitle>
                                  {slide.title || t('report.page_n', { num: index + 1 })}
                                </HtmlDeckSlideNavTitle>
                              </HtmlDeckSlideNavItem>
                            </Dropdown>
                          ))}
                        </HtmlDeckSlideNavList>
                      )}
                    </HtmlDeckSlideNav>
                  )}
                  <SlidesContainer
                    ref={setSlidesContainerRef}
                    onClick={(event) => {
                      if (event.target === event.currentTarget) clearSelectedPreviewElement()
                    }}>
                    <style>{`
                  .element-selected {
                    outline: 2px solid var(--color-primary) !important;
                    outline-offset: 2px;
                    background: rgba(var(--color-primary-rgb), 0.1) !important;
                  }
                  .html-deck-slide-frame {
                    cursor: move;
                  }
                `}</style>
                    <SlidesViewport
                      onClick={(event) => {
                        if (event.target === event.currentTarget) clearSelectedPreviewElement()
                      }}>
                      {activePreviewSlide && activePreviewSlideIndex !== null ? (
                        <SlideWrapper
                          key={activePreviewSlideIndex}
                          $scale={slideScale}
                          onClick={(event) => {
                            if (event.target === event.currentTarget) {
                              setSelectedSlideIndex(activePreviewSlideIndex)
                              clearSelectedPreviewElement()
                            }
                          }}>
                          <SlideStage $scale={slideScale}>
                            <ReportSlidePreviewFrame
                              html={activePreviewSlideHtml}
                              baseHref={activePreviewSlide.baseHref}
                              index={activePreviewSlideIndex}
                              scale={slideScale}
                              selected
                              textEditRequest={
                                textEditRequest && selectedElement?.slideIndex === activePreviewSlideIndex
                                  ? textEditRequest
                                  : null
                              }
                              onSelect={() => {
                                setSelectedSlideIndex(activePreviewSlideIndex)
                                clearSelectedPreviewElement()
                              }}
                              onElementSelect={selectSlideElement}
                              onHtmlCommit={handleHtmlSlideCommit}
                              onUndo={restoreHtmlSlideFromUndo}
                            />
                            {showAnnotations &&
                              annotations
                                .filter(
                                  (a) =>
                                    a.slideIndex === activePreviewSlideIndex && a.position && a.elementPath !== '整页'
                                )
                                .map((ann) => (
                                  <FloatingAnnotationCard
                                    key={ann.id}
                                    annotation={ann}
                                    onDelete={handleDeleteAnnotation}
                                    onSendToAI={(annotation) =>
                                      handleDirectAIModify(
                                        annotation.content,
                                        annotation.slideIndex,
                                        annotation.elementSelector,
                                        annotation.elementPath,
                                        annotation.id
                                      )
                                    }
                                    onPositionChange={handleAnnotationPositionChange}
                                  />
                                ))}
                            {selectedElementPopover === 'format' && selectedElement?.position && (
                              <ElementQuickToolbar
                                style={{ left: selectedElement.position.x, top: selectedElement.position.y }}>
                                <ElementQuickToolbarHeader>
                                  <Cursor size={12} />
                                  <span>{selectedElement.path}</span>
                                  {selectedElement.isTextElement && (
                                    <Button
                                      size="small"
                                      onMouseDown={(event) => event.preventDefault()}
                                      onClick={handleStartSelectedElementTextEdit}>
                                      {t('report.edit_text')}
                                    </Button>
                                  )}
                                  <Button size="small" onClick={() => setSelectedElementPopover('annotation')}>
                                    {t('report.annotation.badge')}
                                  </Button>
                                </ElementQuickToolbarHeader>
                                {selectedElement.isTextElement && (
                                  <ElementTextControls>
                                    <Input
                                      size="small"
                                      type="number"
                                      min={8}
                                      max={96}
                                      value={Number.parseInt(selectedElement.style?.fontSize || '16', 10)}
                                      prefix={<TextAa size={12} />}
                                      onChange={(event) => {
                                        const next = Number(event.target.value)
                                        if (Number.isFinite(next) && next >= 8) {
                                          handleApplySelectedElementFormat({ fontSize: `${next}px` })
                                        }
                                      }}
                                    />
                                    <Tooltip title={t('report.bold')}>
                                      <Button
                                        size="small"
                                        type={
                                          Number.parseInt(selectedElement.style?.fontWeight || '400', 10) >= 600
                                            ? 'primary'
                                            : 'default'
                                        }
                                        onClick={() =>
                                          handleApplySelectedElementFormat({
                                            fontWeight:
                                              Number.parseInt(selectedElement.style?.fontWeight || '400', 10) >= 600
                                                ? '400'
                                                : '700'
                                          })
                                        }>
                                        B
                                      </Button>
                                    </Tooltip>
                                    <Tooltip title={t('report.italic')}>
                                      <Button
                                        size="small"
                                        type={selectedElement.style?.fontStyle === 'italic' ? 'primary' : 'default'}
                                        onClick={() =>
                                          handleApplySelectedElementFormat({
                                            fontStyle:
                                              selectedElement.style?.fontStyle === 'italic' ? 'normal' : 'italic'
                                          })
                                        }>
                                        I
                                      </Button>
                                    </Tooltip>
                                    <Select
                                      size="small"
                                      value={selectedElement.style?.fontFamily || REPORT_TEXT_FONT_OPTIONS[0].value}
                                      options={REPORT_TEXT_FONT_OPTIONS}
                                      onChange={(fontFamily) => handleApplySelectedElementFormat({ fontFamily })}
                                    />
                                    <ColorInputLabel
                                      title={t('report.text_color')}
                                      style={{ color: cssColorToHex(selectedElement.style?.color) }}>
                                      <Palette size={12} />
                                      <input
                                        type="color"
                                        value={cssColorToHex(selectedElement.style?.color)}
                                        onInput={(event) =>
                                          handleApplySelectedElementFormat({
                                            color: (event.currentTarget as HTMLInputElement).value
                                          })
                                        }
                                        onChange={(event) =>
                                          handleApplySelectedElementFormat({ color: event.target.value })
                                        }
                                      />
                                    </ColorInputLabel>
                                  </ElementTextControls>
                                )}
                              </ElementQuickToolbar>
                            )}
                            {selectedElementPopover === 'annotation' && selectedElement?.position && (
                              <ElementAnnotationInput
                                position={{ x: selectedElement.position.x, y: selectedElement.position.y + 44 }}
                                elementPath={selectedElement.path}
                                onSubmit={(content) => {
                                  handleAddAnnotation(content)
                                  setSelectedElementPopover(null)
                                }}
                                onAIModify={(content) => {
                                  handleDirectAIModify(
                                    content,
                                    activePreviewSlideIndex,
                                    selectedElement.selector,
                                    selectedElement.path
                                  )
                                  setSelectedElementPopover(null)
                                }}
                                onCancel={() => setSelectedElementPopover(null)}
                              />
                            )}
                          </SlideStage>
                          {showAnnotations &&
                            annotations
                              .filter(
                                (a) =>
                                  a.slideIndex === activePreviewSlideIndex && (!a.position || a.elementPath === '整页')
                              )
                              .map((ann) => (
                                <FloatingAnnotationCard
                                  key={ann.id}
                                  annotation={ann}
                                  onDelete={handleDeleteAnnotation}
                                  onSendToAI={(annotation) =>
                                    handleDirectAIModify(
                                      annotation.content,
                                      annotation.slideIndex,
                                      annotation.elementSelector,
                                      annotation.elementPath,
                                      annotation.id
                                    )
                                  }
                                  onPositionChange={handleAnnotationPositionChange}
                                />
                              ))}
                          <PageAnnotationInput
                            onSubmit={handleAddPageAnnotation}
                            onAIModify={(content) => {
                              handleDirectAIModify(content, activePreviewSlideIndex)
                            }}
                          />
                          <SlideSpeakerNotesBox $collapsed={speakerNotesCollapsed}>
                            <SlideSpeakerNotesLabel
                              type="button"
                              onClick={() => setSpeakerNotesCollapsed((value) => !value)}>
                              <span>
                                <Microphone size={13} />
                                {t('report.notes.label')}
                              </span>
                              <CaretRight
                                size={13}
                                style={{ transform: speakerNotesCollapsed ? 'rotate(0deg)' : 'rotate(90deg)' }}
                              />
                            </SlideSpeakerNotesLabel>
                            {!speakerNotesCollapsed && (
                              <Input.TextArea
                                value={activePreviewSlide.speakerNotes || ''}
                                placeholder={t('report.page_notes_placeholder')}
                                autoSize={{ minRows: 2, maxRows: 6 }}
                                onChange={(event) =>
                                  handleSpeakerNoteChange(activePreviewSlideIndex, event.currentTarget.value)
                                }
                              />
                            )}
                          </SlideSpeakerNotesBox>
                        </SlideWrapper>
                      ) : (
                        <EmptySlides>
                          {diskPresentations.length > 0 ? (
                            <>
                              <Presentation size={36} opacity={0.4} />
                              <span style={{ fontWeight: 500 }}>
                                {t('report.disk_presentations_found', { num: diskPresentations.length })}
                              </span>
                              <span style={{ fontSize: 12, color: 'var(--color-text-3)' }}>
                                {t('report.disk_presentations_source')}
                              </span>
                              <DiskPresentationList>
                                {diskPresentations.map((pres) => (
                                  <DiskPresentationItem key={pres.path}>
                                    <FileText size={14} />
                                    <span
                                      style={{
                                        flex: 1,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                      }}>
                                      {pres.name}
                                    </span>
                                    <Space size={4}>
                                      <Button size="small" onClick={() => handleOpenDiskPresentation(pres.path)}>
                                        {t('report.open')}
                                      </Button>
                                      <Button
                                        size="small"
                                        type="primary"
                                        onClick={() => handleImportDiskPresentation(pres.path)}>
                                        {t('report.import')}
                                      </Button>
                                    </Space>
                                  </DiskPresentationItem>
                                ))}
                              </DiskPresentationList>
                            </>
                          ) : (
                            <>
                              <EmptyStateIllustration name="report" height={128} invertInDark={false} />
                              <span>{t('report.noSlides', '暂无幻灯片')}</span>
                            </>
                          )}
                        </EmptySlides>
                      )}
                    </SlidesViewport>
                  </SlidesContainer>
                </HtmlDeckWorkspace>
              )}
            </MainPanel>
          ) : (
            <EmptyMain>
              <Empty description={t('report.selectOrCreate', '选择或创建一个报告')} />
            </EmptyMain>
          )}
        </Splitter.Panel>

        {id && showChat && (
          <Splitter.Panel defaultSize={420} min={300} max="45%">
            <ModuleChatPanel
              ref={chatPanelRef}
              onActiveSessionIdChange={(sessionId) => {
                activeChatSessionIdRef.current = sessionId
              }}
              projectId={id}
              moduleType="report"
              data-tour="report-ai-chat"
              extraInputToolbarLeft={<ReportImagePptModeToggle disabled={chatLoading} />}
              defaultSelectedSkills={reportDefaultSelectedSkills}
              contextPromptBuilder={reportContextPromptBuilder}
              onBusyChange={setChatLoading}
              onAssistantTurnSettled={({ changedFiles, content, openCodeParts }) => {
                lastAssistantTurnPartsRef.current = openCodeParts
                lastAssistantChangedFilesRef.current = changedFiles || []
                setLastAssistantTurnContent(content)
                setSlideReloadTrigger((value) => value + 1)
              }}
              onClose={() => {
                setShowChat(false)
              }}
              selectedContext={
                slideEditorMode
                  ? slideEditorSlidesCount > 0
                    ? [
                        {
                          id: String(slideEditorSlideIndex),
                          label: t('report.page_n', { num: slideEditorSlideIndex + 1 }),
                          type: 'slide' as const
                        }
                      ]
                    : undefined
                  : selectedSlideIndex !== null && slides[selectedSlideIndex]
                    ? [
                        {
                          id: String(selectedSlideIndex),
                          label: t('report.page_n', { num: selectedSlideIndex + 1 }),
                          type: 'slide' as const
                        }
                      ]
                    : undefined
              }
              selectedContextTitle={t('report.current_page')}
              chatMode={chatMode}
              onChatModeChange={setChatMode}
              crossGenerateSlot={
                slideEditorMode ? (
                  slideEditorSlidesCount === 0 ? (
                    <CrossGenerateButton
                      targetModule="report"
                      projectId={id}
                      onGenerate={handleCrossGenerate}
                      disabled={generating || chatLoading}
                      tourId="report-cross-generate-btn"
                    />
                  ) : null
                ) : selectedSlideIndex === null || !slides[selectedSlideIndex] ? (
                  <CrossGenerateButton
                    targetModule="report"
                    projectId={id}
                    onGenerate={handleCrossGenerate}
                    disabled={generating || chatLoading}
                    tourId="report-cross-generate-btn"
                  />
                ) : null
              }
            />
          </Splitter.Panel>
        )}
      </Splitter>

      <Modal
        title={t('report.createMain', '新建主报告')}
        open={createItemOpen}
        onOk={handleCreateMain}
        onCancel={() => setCreateItemOpen(false)}>
        <Form form={form} layout="vertical">
          <Form.Item name="title" label={t('report.title', '标题')} initialValue="主汇报PPT">
            <Input placeholder={t('report.titlePlaceholder', '我的研究汇报')} />
          </Form.Item>
          <Form.Item name="notes" label={t('report.userNotes', '备注（AI生成时会考虑）')}>
            <Input.TextArea
              rows={4}
              placeholder={t('report.notesPlaceholder', '描述你想要的PPT内容方向...')}
              style={{ resize: 'vertical', minHeight: 80 }}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t('report.createFromRef', '从文献新建PPT')}
        open={createFromRefOpen}
        onCancel={() => setCreateFromRefOpen(false)}
        footer={null}>
        <List
          dataSource={references || []}
          renderItem={(ref: Reference) => (
            <List.Item
              actions={[
                <Button key="select" type="primary" size="small" onClick={() => handleCreateFromReference(ref.id)}>
                  {t('common.select', '选择')}
                </Button>
              ]}>
              <List.Item.Meta
                title={ref.title || t('report.untitledRef', '未命名文献')}
                description={t('report.importance', { value: ref.importance })}
              />
            </List.Item>
          )}
          locale={{ emptyText: t('report.noRefs', '暂无参考文献') }}
        />
      </Modal>

      <Drawer
        title={t('report.annotations', '批注列表')}
        open={annotationDrawerOpen}
        onClose={() => setAnnotationDrawerOpen(false)}
        width={450}>
        {annotations.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {annotations.map((ann) => (
              <AnnotationCard
                key={ann.id}
                annotation={ann}
                onEdit={handleEditAnnotation}
                onDelete={handleDeleteAnnotation}
                onSendToAI={(annotation) =>
                  handleDirectAIModify(
                    annotation.content,
                    annotation.slideIndex,
                    annotation.elementSelector,
                    annotation.elementPath,
                    annotation.id
                  )
                }
              />
            ))}
          </div>
        ) : (
          <Empty description={t('report.noAnnotationsYet', '暂无批注')} />
        )}
      </Drawer>

      {/* 风格选择抽屉 */}
      <Drawer
        title={
          <Space>
            <Layout size={16} />
            {t('report.stylePicker', '选择PPT风格')}
          </Space>
        }
        open={templatePickerOpen}
        onClose={() => setTemplatePickerOpen(false)}
        width={520}>
        <TemplateGrid>
          {REPORT_STYLE_PRESETS.map((tpl) => (
            <TemplateCard
              key={tpl.id}
              $active={tpl.id === selectedStyleId}
              onClick={() => {
                setSelectedStyleId(tpl.id)
                setCustomStylePrompt('')
                setTemplatePickerOpen(false)
                if (activeItemId) db.report_items.update(activeItemId, { style: tpl.id, customStylePrompt: '' })
                messageApi.success(t('report.toast.style_switched', { name: getReportStyleDisplayName(tpl, t) }))
              }}>
              <TemplatePreviewBar $primary={tpl.backgroundColor || '#ffffff'} $accent={tpl.accentColor || '#2563eb'} />
              <TemplateInfo>
                <TemplateName>{getReportStyleDisplayName(tpl, t)}</TemplateName>
                <TemplateDesc>{getReportStyleDisplayDescription(tpl, t)}</TemplateDesc>
              </TemplateInfo>
              {tpl.id === selectedStyleId && (
                <TemplateCheck>
                  <Check size={14} />
                </TemplateCheck>
              )}
            </TemplateCard>
          ))}
        </TemplateGrid>
        <CustomStyleSection>
          <CustomStyleHeader>
            <div>
              <TemplateName>{t('report.customStyle', '自定义风格')}</TemplateName>
              <TemplateDesc>{t('report.customStyleDesc', '输入你希望 AI 遵循的视觉方向。')}</TemplateDesc>
            </div>
            {selectedStyleId === CUSTOM_REPORT_STYLE_ID && <Tag color="blue">{t('report.currentStyle', '当前')}</Tag>}
          </CustomStyleHeader>
          <Input.TextArea
            value={customStylePrompt}
            onChange={(event) => setCustomStylePrompt(event.target.value)}
            placeholder={t('report.custom_style_placeholder')}
            autoSize={{ minRows: 3, maxRows: 6 }}
          />
          <CustomStyleActions>
            <Button
              type="primary"
              disabled={!customStylePrompt.trim()}
              onClick={async () => {
                const nextPrompt = customStylePrompt.trim()
                setCustomStylePrompt(nextPrompt)
                setSelectedStyleId(CUSTOM_REPORT_STYLE_ID)
                if (activeItemId) {
                  await db.report_items.update(activeItemId, {
                    style: CUSTOM_REPORT_STYLE_ID,
                    customStylePrompt: nextPrompt
                  })
                }
                setTemplatePickerOpen(false)
                messageApi.success(t('report.customStyleSaved', '已应用自定义风格'))
              }}>
              {t('report.useCustomStyle', '使用自定义风格')}
            </Button>
          </CustomStyleActions>
        </CustomStyleSection>
      </Drawer>
    </Container>
  )
}

// ============ Styled Components ============
const Container = styled.div`display: flex; flex: 1; height: 100%; overflow: hidden;`
const LeftPanel = styled.div`display: flex; flex-direction: column; height: 100%; background: var(--color-background); border-right: 0.5px solid var(--color-border);`
const ItemsHeader = styled.div`display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; font-size: 12px; font-weight: 600; border-bottom: 0.5px solid var(--color-border); color: var(--color-text-2);`
const HeaderButton = styled.button`display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: none; border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer; &:hover { background: var(--color-background-soft); color: var(--color-text); }`
const ItemsList = styled.div`flex: 1; overflow-y: auto; padding: 8px;`
const ItemCard = styled.div<{
  $active: boolean
}>`display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 8px; cursor: pointer; margin-bottom: 4px; background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')}; border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')}; transition: all 0.15s; &:hover { background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background-soft)')}; .item-actions { opacity: 1; } }`
const ItemIcon = styled.div`display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; background: var(--color-background-soft); border-radius: 6px; color: var(--color-text-2);`
const ItemInfo = styled.div`flex: 1; min-width: 0;`
const ItemTitle = styled.div`font-size: 13px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`
const ItemMeta = styled.div`display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 11px; color: var(--color-text-3);`
const ItemActions = styled.div`opacity: 0; transition: opacity 0.15s;`
const ActionBtn = styled.button`display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; border: none; border-radius: 4px; background: transparent; color: var(--color-text-3); cursor: pointer; &:hover { background: var(--color-error); color: white; }`
const EmptyItems = styled.div`display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 40px 20px; color: var(--color-text-3); font-size: 12px;`
const PresenterCard = styled.div`display: flex; flex-direction: column; gap: 4px; padding: 12px; margin: 8px; background: var(--color-primary-bg); border: 1px solid var(--color-primary); border-radius: 8px; font-size: 12px; color: var(--color-primary);`
const MainPanel = styled.div`display: flex; flex-direction: column; flex: 1; height: 100%; overflow: hidden;`
const Toolbar = styled.div`display: flex; justify-content: space-between; align-items: center; padding: 8px 16px; border-bottom: 0.5px solid var(--color-border);`
const ToolbarLeft = styled.div`display: flex; align-items: center; gap: 8px;`
const ToolbarRight = styled.div`display: flex; align-items: center; gap: 16px;`
const ActionBar = styled.div`display: flex; align-items: center; padding: 10px 16px; background: var(--color-background-soft); border-bottom: 0.5px solid var(--color-border);`
const StyleButtonContent = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 6px;
`
const StyleSwatch = styled.span<{ $color: string; $background: string }>`
  width: 14px;
  height: 14px;
  display: inline-block;
  flex-shrink: 0;
  border-radius: 3px;
  border: 1px solid var(--color-border);
  background:
    linear-gradient(135deg, ${({ $background }) => $background} 0 58%, ${({ $color }) => $color} 58% 100%);
`
const HtmlDeckWorkspace = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--color-background-soft);
`
const HtmlDeckSlideNav = styled.aside<{ $collapsed?: boolean }>`
  width: ${({ $collapsed }) => ($collapsed ? '44px' : '220px')};
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-border);
  background: var(--color-background);
  transition: width 0.16s ease;
`
const HtmlDeckSlideNavHeader = styled.div<{ $collapsed?: boolean }>`
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: ${({ $collapsed }) => ($collapsed ? 'center' : 'space-between')};
  padding: 0 ${({ $collapsed }) => ($collapsed ? '4px' : '10px')};
  border-bottom: 1px solid var(--color-border);
  color: var(--color-text-3);
  font-size: 11px;
  font-weight: 600;
`
const HtmlDeckSlideNavHeaderActions = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;
`
const CollapsedSlideNavList = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
`
const CollapsedSlideNavItem = styled.button<{ $active: boolean }>`
  width: 32px;
  height: 28px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 6px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background)')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;

  &:hover {
    border-color: var(--color-primary);
  }
`
const HtmlDeckSlideNavList = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
`
const HtmlDeckSlideNavItem = styled.button<{ $active: boolean; $dragging?: boolean }>`
  position: relative;
  width: 100%;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 8px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background)')};
  padding: 8px;
  cursor: pointer;
  opacity: ${({ $dragging }) => ($dragging ? 0.55 : 1)};
  text-align: left;
  transition:
    border-color 0.15s,
    background 0.15s;

  &:hover {
    border-color: var(--color-primary);
  }
`
const HtmlDeckSlideNavNumber = styled.span`
  position: absolute;
  left: 8px;
  top: 8px;
  z-index: 1;
  min-width: 18px;
  height: 18px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.72);
  color: white;
  font-size: 10px;
  font-weight: 700;
`
const HtmlDeckSlideThumb = styled.div`
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 6px;
  background: white;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);

  iframe {
    width: ${REPORT_DECK_CANVAS.renderWidthPx}px;
    height: ${REPORT_DECK_CANVAS.renderHeightPx}px;
    border: 0;
    display: block;
    transform: scale(${190 / REPORT_DECK_CANVAS.renderWidthPx});
    transform-origin: top left;
    pointer-events: none;
    background: white;
  }
`
const HtmlDeckSlideNavTitle = styled.div`
  margin-top: 6px;
  color: var(--color-text-2);
  font-size: 11px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`
const SlidesContainer = styled.div`
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  overflow-x: hidden;
  overflow-y: auto;
  background: #f0f0f0;
`
const SlidesViewport = styled.div`
  min-height: 100%;
  width: 100%;
  box-sizing: border-box;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 16px;
`
const SlideWrapper = styled.div<{
  $scale?: number
}>`
  position: relative;
  width: ${({ $scale }) => `${REPORT_DECK_CANVAS.renderWidthPx * ($scale || 1)}px`};
  display: flex;
  flex-direction: column;
  flex: none;
  margin: auto;
  overflow: visible;
`
const SlideStage = styled.div<{
  $scale?: number
}>`
  position: relative;
  width: ${({ $scale }) => `${REPORT_DECK_CANVAS.renderWidthPx * ($scale || 1)}px`};
  height: ${({ $scale }) => `${REPORT_DECK_CANVAS.renderHeightPx * ($scale || 1)}px`};
  flex: none;
  overflow: visible;
`
const ElementQuickToolbar = styled.div`
  position: absolute;
  z-index: 35;
  min-width: 330px;
  max-width: 480px;
  padding: 7px;
  border: 1px solid rgba(22, 119, 255, 0.24);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.98);
  box-shadow:
    0 12px 32px rgba(15, 23, 42, 0.18),
    0 0 0 1px rgba(255, 255, 255, 0.72) inset;
`
const ElementQuickToolbarHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 5px;
  padding: 0 2px;
  color: var(--color-text-2);
  font-size: 11px;

  span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ant-btn {
    flex: none;
  }
`
const ElementTextControls = styled.div`
  display: grid;
  grid-template-columns: 78px 30px 30px minmax(128px, 1fr) 32px;
  gap: 5px;
  align-items: center;
  padding: 5px;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  background: #f8fafc;

  .ant-input-affix-wrapper {
    width: 78px;
    background: white;
  }

  .ant-btn {
    font-family: Georgia, 'Times New Roman', serif;
    font-weight: 700;
  }
`
const ColorInputLabel = styled.label`
  width: 30px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  position: relative;
  border: 1px solid var(--color-border);
  border-radius: 6px;
  color: var(--color-text-2);
  background: white;
  cursor: pointer;

  svg {
    position: relative;
    z-index: 1;
    color: var(--color-text-2);
  }

  &::after {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: 4px;
    height: 3px;
    border-radius: 2px;
    background: currentColor;
  }

  input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
`
const SlideFrameShell = styled.div`
  position: absolute;
  left: 0;
  top: 0;
  width: ${REPORT_DECK_CANVAS.renderWidthPx}px;
  height: ${REPORT_DECK_CANVAS.renderHeightPx}px;
  background: white;
  overflow: hidden;
  border: 0;
  outline: 2px solid transparent;
  transform-origin: top left;
  border-radius: 0;
  box-sizing: border-box;

  iframe {
    width: ${REPORT_DECK_CANVAS.renderWidthPx}px;
    height: ${REPORT_DECK_CANVAS.renderHeightPx}px;
    border: 0;
    display: block;
    background: white;
    pointer-events: auto;
  }
`
const EmptySlides = styled.div`display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; height: 100%; color: var(--color-text-3); font-size: 14px;`
const DiskPresentationList = styled.div`display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 480px; margin-top: 8px;`
const DiskPresentationItem = styled.div`display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: white; border-radius: 8px; box-shadow: 0 1px 4px rgba(0,0,0,0.06); font-size: 13px; color: var(--color-text);`
const EmptyMain = styled.div`display: flex; align-items: center; justify-content: center; flex: 1;`
const SlideSpeakerNotesBox = styled.div<{ $collapsed?: boolean }>`
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  padding: ${({ $collapsed }) => ($collapsed ? '0' : '0 0 10px 0')};
  border: 1px solid var(--color-border);
  border-radius: 0;
  background: white;
  overflow: hidden;

  .ant-input {
    border: 0;
    border-top: 1px solid var(--color-border);
    border-radius: 0;
    box-shadow: none;
    padding: 12px 14px;
    background: #ffffff;
  }
`
const SlideSpeakerNotesLabel = styled.button`
  width: 100%;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 0;
  padding: 0 12px;
  background: #f8fafc;
  color: var(--color-text-2);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;

  span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
`

// 模板选择样式
const TemplateGrid = styled.div`display: flex; flex-direction: column; gap: 12px;`
const TemplateCard = styled.div<{ $active: boolean }>`
  display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-radius: 10px; cursor: pointer; position: relative;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'var(--color-background-soft)')};
  border: 1.5px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
  transition: all 0.15s;
  &:hover { border-color: var(--color-primary); }
`
const TemplatePreviewBar = styled.div<{ $primary: string; $accent: string }>`
  width: 48px; height: 48px; border-radius: 8px; flex-shrink: 0;
  background: linear-gradient(135deg, ${({ $primary }) => $primary} 0%, ${({ $accent }) => $accent} 100%);
`
const TemplateInfo = styled.div`flex: 1; min-width: 0;`
const TemplateName = styled.div`font-size: 14px; font-weight: 600; margin-bottom: 4px;`
const TemplateDesc = styled.div`font-size: 12px; color: var(--color-text-3); line-height: 1.4;`
const TemplateCheck = styled.div`
  display: flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  background: var(--color-primary); color: white; border-radius: 50%; flex-shrink: 0;
`
const CustomStyleSection = styled.div`
  margin-top: 18px;
  padding: 14px 16px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: var(--color-background-soft);
`
const CustomStyleHeader = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
`
const CustomStyleActions = styled.div`
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
`

export default ReportPage
