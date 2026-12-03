import { loggerService } from '@logger'
import {
  ArrowSquareOut,
  CheckCircle,
  FileArrowUp,
  FloppyDisk,
  FolderOpen,
  MagicWand,
  SpinnerGap,
  WarningCircle
} from '@phosphor-icons/react'
import { useSettings } from '@renderer/hooks/useSettings'
import {
  BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  BUILTIN_WRITING_AI_RATE_DETECT_SKILL_FILENAME,
  ensureBuiltInModuleSkills
} from '@renderer/services/BuiltInSkillService'
import type { OpenCodeSurfaceSupplementalFile } from '@renderer/services/OpenCodeSurfaceService'
import type { SlashReferenceIndexItem } from '@renderer/services/SlashReferenceService'
import type { SelectedSkillReference } from '@renderer/types/plugin'
import type {
  WritingDocxReportImportRequest,
  WritingDocxReviewKind,
  WritingDocxReviewTarget
} from '@shared/writingDocx'
import type { MenuProps } from 'antd'
import { App as AntdApp, Button, Dropdown, Empty, Input, Modal, Space, Tooltip } from 'antd'
import type { ErrorInfo, FC, ReactNode } from 'react'
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

import { DocxEditor, type DocxEditorEvent, type DocxEditorHandle, docxEngineAdapter } from './docx-editor'
import { createDocxLiveSession, type DocxLiveCheckpoint, toSelectionSnapshot } from './docxLiveSession'
import { applyWordDocxWorkbenchStatusPayload } from './wordDocxWorkbenchStatus'
import { formatDocxByteSize } from './writingDocxLimits'
import {
  registerDocxEditorSession,
  unregisterDocxEditorSession,
  type WordDocxSelectionContext,
  type WordDocxSessionEvent
} from './writingDocxSessionStore'

const logger = loggerService.withContext('WordDocxWorkbench')

const DOCX_LIVE_DIRECT_TOOLS = {
  acceptTarget: 'easyidea-domain_writing_docx_accept_target',
  createTarget: 'easyidea-domain_writing_docx_create_target',
  executeAction: 'easyidea-domain_writing_docx_execute_action',
  getCapabilities: 'easyidea-domain_writing_docx_get_capabilities',
  getContext: 'easyidea-domain_writing_docx_get_context',
  getStructure: 'easyidea-domain_writing_docx_get_structure',
  insertImage: 'easyidea-domain_writing_docx_insert_image',
  importReport: 'easyidea-domain_writing_docx_import_report',
  aiRateBeginDetection: 'easyidea-domain_writing_docx_ai_rate_begin_detection',
  aiRateRecordResult: 'easyidea-domain_writing_docx_ai_rate_record_result',
  aiRateExportReport: 'easyidea-domain_writing_docx_ai_rate_export_report',
  listTargets: 'easyidea-domain_writing_docx_list_targets',
  abortOfflineTransaction: 'easyidea-domain_writing_docx_abort_offline_transaction',
  beginOfflineTransaction: 'easyidea-domain_writing_docx_begin_offline_transaction',
  commitOfflineTransaction: 'easyidea-domain_writing_docx_commit_offline_transaction',
  getOfflineTransaction: 'easyidea-domain_writing_docx_get_offline_transaction',
  offlineExecuteAction: 'easyidea-domain_writing_docx_offline_execute_action',
  offlineGetStructure: 'easyidea-domain_writing_docx_offline_get_structure',
  rejectTarget: 'easyidea-domain_writing_docx_reject_target',
  replaceImage: 'easyidea-domain_writing_docx_replace_image',
  resolveInsertPosition: 'easyidea-domain_writing_docx_resolve_insert_position',
  retryTarget: 'easyidea-domain_writing_docx_retry_target',
  saveRevision: 'easyidea-domain_writing_docx_save_revision',
  selectTarget: 'easyidea-domain_writing_docx_select_target'
} as const

const DOCX_LIVE_REGISTRY_IDS = {
  acceptTarget: 'domain:easyidea-domain:writing_docx_accept_target',
  createTarget: 'domain:easyidea-domain:writing_docx_create_target',
  executeAction: 'domain:easyidea-domain:writing_docx_execute_action',
  getCapabilities: 'domain:easyidea-domain:writing_docx_get_capabilities',
  getContext: 'domain:easyidea-domain:writing_docx_get_context',
  getStructure: 'domain:easyidea-domain:writing_docx_get_structure',
  insertImage: 'domain:easyidea-domain:writing_docx_insert_image',
  importReport: 'domain:easyidea-domain:writing_docx_import_report',
  aiRateBeginDetection: 'domain:easyidea-domain:writing_docx_ai_rate_begin_detection',
  aiRateRecordResult: 'domain:easyidea-domain:writing_docx_ai_rate_record_result',
  aiRateExportReport: 'domain:easyidea-domain:writing_docx_ai_rate_export_report',
  listTargets: 'domain:easyidea-domain:writing_docx_list_targets',
  abortOfflineTransaction: 'domain:easyidea-domain:writing_docx_abort_offline_transaction',
  beginOfflineTransaction: 'domain:easyidea-domain:writing_docx_begin_offline_transaction',
  commitOfflineTransaction: 'domain:easyidea-domain:writing_docx_commit_offline_transaction',
  getOfflineTransaction: 'domain:easyidea-domain:writing_docx_get_offline_transaction',
  offlineExecuteAction: 'domain:easyidea-domain:writing_docx_offline_execute_action',
  offlineGetStructure: 'domain:easyidea-domain:writing_docx_offline_get_structure',
  rejectTarget: 'domain:easyidea-domain:writing_docx_reject_target',
  replaceImage: 'domain:easyidea-domain:writing_docx_replace_image',
  resolveInsertPosition: 'domain:easyidea-domain:writing_docx_resolve_insert_position',
  retryTarget: 'domain:easyidea-domain:writing_docx_retry_target',
  saveRevision: 'domain:easyidea-domain:writing_docx_save_revision',
  selectTarget: 'domain:easyidea-domain:writing_docx_select_target'
} as const

const EASYIDEA_DOCX_SKILL: SelectedSkillReference = {
  filename: BUILTIN_DOCX_WORKBENCH_LIVE_SKILL_FILENAME,
  name: '内置 Skill · DOCX Workbench',
  description: '只操作当前打开的 DOCX session；固定审阅通过 live 候选批注预览写回。'
}

const EASYIDEA_DOCX_AI_RATE_DETECT_SKILL: SelectedSkillReference = {
  filename: BUILTIN_WRITING_AI_RATE_DETECT_SKILL_FILENAME,
  name: '内置 Skill · AI率检测',
  description: 'OpenCode 逐段判断 AI 写作率，MCP 留档生成报告并自动导入当前 DOCX。'
}

export type WordDocxWorkbenchContext = {
  contextPrompt: string
  selectedContext: Array<{
    id: string
    label: string
    type: 'custom' | 'file'
    filePath?: string
    metadata?: Record<string, unknown>
    preview?: string
    text?: string
  }>
  selectedContextTitle: string
}

type WordDocxWorkbenchProps = {
  active?: boolean
  /**
   * 宿主是否提供 AI 助手（项目写作页有右侧对话面板）。为 false 时隐藏需要派发给助手的按钮和右键项
   * （全文润色/降低/查 AI 率/加入对话），例如不属于任何项目的「快速打开」视图。默认 true。
   */
  aiEnabled?: boolean
  // 右侧通用 AI 助手是否正忙（非空闲）；忙时禁用会向其派发任务的按钮（如「全文润色」）。
  chatBusy?: boolean
  onAddChatImageAttachment?: (attachment: { dataUrl: string; name: string }) => void
  filePath: string
  onAddChatReference?: (reference: unknown) => void
  onAppendChatInput?: (text: string) => void
  onContextChange?: (context: WordDocxWorkbenchContext | null) => void
  onDirtyChange?: (dirty: boolean) => void
  onPersist?: (result: { filePath: string; size: number }) => void | Promise<void>
  onQueueChatSend?: (
    text: string,
    options?: {
      assistantTextMode?: 'full' | 'tools_only'
      includeCurrentContext?: boolean
      internalSystemPrompt?: string
      selectedSkills?: SelectedSkillReference[]
      supplementalFiles?: OpenCodeSurfaceSupplementalFile[]
      requireFreshSession?: boolean
    }
  ) => void
  projectDataPath?: string
}

type DocxLoadStage = 'reading' | 'ready' | 'crashed' | 'error'
type DocxAiActionKind = WritingDocxReviewKind
type DocxRewriteMode = 'polish' | 'rewrite'
type DocxReduceIntensity = 'deep' | 'light' | 'medium'
type DocxReduceKind = Extract<WritingDocxReviewKind, 'ai_rate' | 'plagiarism'>
type DocxReportImportStage = 'idle' | 'matching' | 'reading' | 'rendering'

type DocxRewriteDialogState = {
  intensity: DocxReduceIntensity
  kind: WritingDocxReviewKind
  mode: DocxRewriteMode
  notes: string
  open: boolean
  selectedKinds: DocxReduceKind[]
  targets: WritingDocxReviewTarget[]
  title: string
}

type WordDocxImageReferencePayload = {
  anchor?: Record<string, unknown>
  image?: {
    alt?: unknown
    height?: unknown
    runtimeImageSelectionId?: unknown
    source?: unknown
    src?: unknown
    type?: unknown
    width?: unknown
  }
  mediaType?: unknown
  runtimeImageSelectionId?: unknown
  source?: unknown
  title?: unknown
}

type SpecialCommentActionPayload = {
  action?: unknown
  commentId?: unknown
  runtimeSelectionId?: unknown
  selectionAnchorId?: unknown
  targetId?: unknown
}

const DOCX_TARGET_PAGE_LIMIT = 5
const DOCX_POLISH_MIN_PARAGRAPH_LENGTH = 24

function getFileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath
}

function nowIso(): string {
  return new Date().toISOString()
}

function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0)
      return
    }
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  })
}

function compactText(value: unknown, maxLength = 240): string {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}...` : text
}

function formatDocxReviewKind(kind: WritingDocxReviewKind): string {
  if (kind === 'ai_rate') return '降AI率'
  if (kind === 'plagiarism') return '降重复率'
  return '润色'
}

function isOpenDocxTarget(target: WritingDocxReviewTarget): boolean {
  return !['accepted', 'reverted', 'resolved'].includes(target.status)
}

function isDocxTargetActionable(target: WritingDocxReviewTarget): boolean {
  return ['pending', 'rewriting', 'stale'].includes(target.status) && target.revisionState !== 'pending'
}

function isDocxReduceKind(kind: WritingDocxReviewKind): kind is DocxReduceKind {
  return kind === 'ai_rate' || kind === 'plagiarism'
}

function uniqueDocxReduceKinds(kinds: Array<WritingDocxReviewKind | undefined>): DocxReduceKind[] {
  const result: DocxReduceKind[] = []
  for (const kind of kinds) {
    if (kind && isDocxReduceKind(kind) && !result.includes(kind)) {
      result.push(kind)
    }
  }
  return result
}

function getDocxTargetPreview(target: WritingDocxReviewTarget): string {
  return target.text || target.sourceExcerpt || target.comment || ''
}

function getDocxTargetRuntimeSelectionId(target: WritingDocxReviewTarget): string | undefined {
  return [target.anchor?.runtimeSelectionId, target.metadata?.runtimeSelectionId, target.metadata?.selectionAnchorId]
    .map((item) => String(item || '').trim())
    .find(Boolean)
}

function findDocxTargetForSpecialCommentAction(
  targets: WritingDocxReviewTarget[],
  payload: SpecialCommentActionPayload
): WritingDocxReviewTarget | undefined {
  const targetId = String(payload.targetId || '').trim()
  if (targetId) {
    const target = targets.find((item) => item.id === targetId)
    if (target) return target
  }

  const commentId = String(payload.commentId || '').trim()
  if (commentId) {
    const target = targets.find((item) => item.commentId === commentId || item.anchor?.commentId === commentId)
    if (target) return target
  }

  const runtimeSelectionId = String(payload.runtimeSelectionId || payload.selectionAnchorId || '').trim()
  if (runtimeSelectionId) {
    return targets.find((item) => getDocxTargetRuntimeSelectionId(item) === runtimeSelectionId)
  }

  return undefined
}

function reduceKindsForDocxTarget(target: WritingDocxReviewTarget): DocxReduceKind[] {
  return isDocxReduceKind(target.kind) ? [target.kind] : []
}

function formatDocxIntensity(intensity: DocxReduceIntensity): string {
  if (intensity === 'light') return '轻度'
  if (intensity === 'deep') return '重度'
  return '中度'
}

function getReviewKindColors(kind: WritingDocxReviewKind): { background: string; border: string; text: string } {
  if (kind === 'plagiarism') {
    return { background: '#fff4cc', border: '#f3d27a', text: '#8a5a00' }
  }
  if (kind === 'ai_rate') {
    return { background: '#e0f2fe', border: '#7dd3fc', text: '#0369a1' }
  }
  return { background: '#dbeafe', border: '#93c5fd', text: '#175cd3' }
}

function getReportImportStageText(t: ReturnType<typeof useTranslation>['t'], stage: DocxReportImportStage): string {
  if (stage === 'reading') return t('writing.docx.reportImporting.reading', '正在读取检测报告')
  if (stage === 'matching') return t('writing.docx.reportImporting.matching', '正在提取并匹配原文片段')
  if (stage === 'rendering') return t('writing.docx.reportImporting.rendering', '正在生成审阅标注')
  return t('writing.docx.reportImporting.title', '正在导入检测报告')
}

function buildDocxWorkbenchContext(
  filePath: string,
  fileName: string,
  projectDataPath: string | undefined,
  selection: WordDocxSelectionContext | null | undefined,
  t: ReturnType<typeof useTranslation>['t']
): WordDocxWorkbenchContext {
  const basePrompt = createDocxContextPrompt(filePath, projectDataPath)
  if (!selection?.text?.trim()) {
    return {
      contextPrompt: basePrompt,
      selectedContext: [
        {
          id: filePath,
          label: fileName,
          type: 'custom',
          filePath,
          metadata: {
            contextOnly: true,
            source: 'docx-workbench'
          },
          preview: t('writing.docx.currentDocxDocument', '当前 DOCX 文档'),
          text: `当前 DOCX 文档：${fileName}`
        }
      ],
      selectedContextTitle: t('writing.docx.currentDocx', '当前 DOCX')
    }
  }
  const text = selection.text.trim()
  return {
    contextPrompt: [
      basePrompt,
      '',
      '当前 DOCX 选区：',
      `- 文件：${fileName}`,
      selection.before ? `- 前文：${compactText(selection.before, 500)}` : '',
      `- 选中文本：${text}`,
      selection.after ? `- 后文：${compactText(selection.after, 500)}` : ''
    ]
      .filter(Boolean)
      .join('\n'),
    selectedContext: [
      {
        id: `docx-selection:${filePath}:${selection.range.start}-${selection.range.end}`,
        label: t('writing.docx.selectionLabel', '{{fileName}} 选区', { fileName }),
        type: 'custom',
        filePath,
        preview: compactText(text, 160),
        metadata: {
          contextOnly: true,
          source: 'docx-workbench',
          kind: 'selection'
        },
        text: [`文件：${fileName}`, `选中文本：${text}`].join('\n')
      }
    ],
    selectedContextTitle: t('writing.docx.currentDocxSelection', '当前 DOCX 选区')
  }
}

function createDocxContextPrompt(filePath: string, projectDataPath?: string): string {
  return ['当前 DOCX 上下文：', `- 当前 DOCX: ${filePath}`, projectDataPath ? `- 项目路径: ${projectDataPath}` : '']
    .filter(Boolean)
    .join('\n')
}

function buildDocxChatReference(
  filePath: string,
  selection: WordDocxSelectionContext,
  targetId?: string
): SlashReferenceIndexItem {
  const rangeLabel = `${selection.range.start}-${selection.range.end}`
  const selectedText = selection.text.trim()
  const runtimeSelectionId = String(
    selection.anchor?.runtimeSelectionId ||
      (selection as { metadata?: { runtimeSelectionId?: unknown } }).metadata?.runtimeSelectionId ||
      ''
  ).trim()
  const contentKind = selection.contentKind || 'plainText'
  const requiresOfflineTransaction =
    contentKind === 'equationInTable' ||
    contentKind === 'equation' ||
    contentKind === 'tableRange' ||
    contentKind === 'tableCell'
  const recommendedAction =
    selection.recommendedAction || (requiresOfflineTransaction ? 'writing_docx_begin_offline_transaction' : '')
  const liveAnchorArgs = {
    filePath,
    targetId: targetId || undefined,
    runtimeSelectionId: runtimeSelectionId || undefined,
    selectionAnchorId: runtimeSelectionId || undefined,
    contentKind,
    recommendedAction: recommendedAction || undefined
  }
  const metadata: Record<string, unknown> = {
    kind: 'docx-live-selection',
    docxLive: true,
    filePath,
    targetId: targetId || undefined,
    runtimeSelectionId: runtimeSelectionId || undefined,
    selectionAnchorId: runtimeSelectionId || undefined,
    contentKind,
    recommendedAction: recommendedAction || undefined,
    forbiddenActions: selection.forbiddenActions || [],
    structureWarnings: selection.structureWarnings || [],
    equationContext: selection.equationContext || null,
    tableContext: selection.tableContext || null,
    selectionSnapshot: buildFrozenDocxSelectionSnapshot(selection, 'chat-reference'),
    text: selectedText,
    sourceExcerpt: selectedText,
    range: selection.range
  }
  return {
    key: `writing:docx:${rangeLabel}:${uuid()}`,
    moduleType: 'writing',
    itemId: `docx:${filePath}:${rangeLabel}`,
    title: `${getFileName(filePath)} 选区`,
    subtitle: 'DOCX 引用',
    description: compactText(selectedText, 140),
    metadata,
    contextText: [
      `- 来源：${getFileName(filePath)}`,
      targetId ? `- Live targetId：${targetId}` : '',
      targetId ? `- targetId: ${targetId}` : '',
      runtimeSelectionId ? `- Live runtimeSelectionId：${runtimeSelectionId}` : '',
      runtimeSelectionId ? `- runtimeSelectionId: ${runtimeSelectionId}` : '',
      `- contentKind: ${contentKind}`,
      recommendedAction ? `- recommendedAction: ${recommendedAction}` : '',
      '- DOCX live anchor args:',
      '```json',
      JSON.stringify(liveAnchorArgs, null, 2),
      '```',
      '- 选中文本：',
      selectedText
    ]
      .filter(Boolean)
      .join('\n')
  }
}

function buildDocxImageChatReference(
  filePath: string,
  payload: WordDocxImageReferencePayload
): SlashReferenceIndexItem {
  const image = payload.image || {}
  const src = String(image.src || '').trim()
  const width = Number(image.width || 0)
  const height = Number(image.height || 0)
  const source = String(image.source || payload.source || 'native-context-menu').trim()
  const imageType = String(image.type || payload.mediaType || 'image').trim()
  const runtimeImageSelectionId = String(
    payload.runtimeImageSelectionId || image.runtimeImageSelectionId || payload.anchor?.runtimeImageSelectionId || ''
  ).trim()
  const dimensions = width > 0 && height > 0 ? `${Math.round(width)}x${Math.round(height)}` : ''
  const replaceArgs = [
    `filePath: ${filePath}`,
    runtimeImageSelectionId ? `imageSelectionAnchorId: ${runtimeImageSelectionId}` : '',
    width > 0 ? `width: ${Math.round(width)}` : '',
    height > 0 ? `height: ${Math.round(height)}` : ''
  ]
    .filter(Boolean)
    .join('\n')
  return {
    key: `writing:docx-image:${uuid()}`,
    moduleType: 'writing',
    itemId: `docx-image:${filePath}:${Date.now()}`,
    title: `${getFileName(filePath)} 图片`,
    subtitle: 'DOCX 图片引用',
    description: dimensions ? `图片对象 · ${dimensions}` : '图片对象',
    contextText: [
      `- 来源：${getFileName(filePath)}`,
      '- 类型：当前 DOCX 中右键选中的图片/图形对象',
      dimensions ? `- 尺寸：${dimensions}` : '',
      source ? `- 捕获方式：${source}` : '',
      imageType ? `- 对象类型：${imageType}` : '',
      runtimeImageSelectionId ? `- Live imageSelectionAnchorId：${runtimeImageSelectionId}` : '',
      src && !src.startsWith('data:') ? `- 图片源：${src}` : '',
      '- 写回调用参数：',
      replaceArgs
    ]
      .filter(Boolean)
      .join('\n')
  }
}

function buildFrozenDocxSelectionSnapshot(
  selection: WordDocxSelectionContext,
  source?: string
): WordDocxSelectionContext {
  return {
    after: selection.after || '',
    anchor: selection.anchor,
    before: selection.before || '',
    contentKind: selection.contentKind,
    equationContext: selection.equationContext,
    forbiddenActions: selection.forbiddenActions,
    range: {
      start: Math.max(0, Math.floor(selection.range.start)),
      end: Math.max(Math.max(0, Math.floor(selection.range.start)), Math.floor(selection.range.end))
    },
    recommendedAction: selection.recommendedAction,
    source,
    structureWarnings: selection.structureWarnings,
    tableContext: selection.tableContext,
    text: selection.text.trim()
  }
}

function getImageContentType(filePath: string): string {
  const extension = filePath.split('.').pop()?.toLowerCase() || ''
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'gif') return 'image/gif'
  if (extension === 'bmp') return 'image/bmp'
  if (extension === 'svg') return 'image/svg+xml'
  if (extension === 'webp') return 'image/webp'
  return 'image/png'
}

class DocxEditorErrorBoundary extends Component<
  { children: ReactNode; onCrash: (error: Error) => void; resetKey: number },
  { failed: boolean; resetKey: number }
> {
  state = { failed: false, resetKey: this.props.resetKey }

  static getDerivedStateFromProps(
    props: { resetKey: number },
    state: { failed: boolean; resetKey: number }
  ): { failed: boolean; resetKey: number } | null {
    return props.resetKey !== state.resetKey ? { failed: false, resetKey: props.resetKey } : null
  }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error('DOCX editor crashed', error, { componentStack: info.componentStack })
    this.props.onCrash(error)
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

const EXTERNAL_CHANGE_POLL_MS = 15 * 1000

const WordDocxWorkbench: FC<WordDocxWorkbenchProps> = ({
  active = true,
  aiEnabled = true,
  chatBusy = false,
  filePath,
  onAddChatImageAttachment,
  onAddChatReference,
  onContextChange,
  onDirtyChange,
  onPersist,
  onQueueChatSend,
  projectDataPath
}) => {
  const { t } = useTranslation()
  const { message, modal } = AntdApp.useApp()
  const { userName } = useSettings()
  const [osUserName, setOsUserName] = useState<string>('')
  // author of the user's own comments / tracked changes: display name, else the OS account; AI edits
  // are written as "EasyIdea AI" by the editor itself
  const editorAuthor = (userName || '').trim() || osUserName || 'User'
  const editorRef = useRef<DocxEditorHandle | null>(null)
  const reviewTargetsRef = useRef<WritingDocxReviewTarget[]>([])
  const currentSelectionRef = useRef<WordDocxSelectionContext | null>(null)
  const frozenSelectionRef = useRef<WordDocxSelectionContext | null>(null)
  const activeTargetIdRef = useRef<string | null>(null)
  const reportImportJobRef = useRef(0)
  const aiRateDetectionConfirmOpenRef = useRef(false)
  const aiRateDetectionQueueingRef = useRef(false)
  const specialCommentActionHandlerRef = useRef<((data: SpecialCommentActionPayload) => void) | null>(null)
  const savingRef = useRef(false)
  const onAddChatReferenceRef = useRef(onAddChatReference)
  const onAddChatImageRef = useRef(onAddChatImageAttachment)
  const onContextChangeRef = useRef(onContextChange)
  const onDirtyChangeRef = useRef(onDirtyChange)
  const onPersistRef = useRef(onPersist)
  const activeRef = useRef(active)
  const emittedContextSignatureRef = useRef('__initial__')
  const selectionContextSignatureRef = useRef('')
  const dirtyStateRef = useRef(false)
  /** A rolled-back transaction restored a checkpoint that had unsaved edits. */
  const restoredDirtyRef = useRef(false)
  const fileHashRef = useRef<string | null>(null)
  const warnedExternalHashRef = useRef<string | null>(null)
  const pendingRestoreRef = useRef<{ checkpoint: DocxLiveCheckpoint; resolve: (ok: boolean) => void } | null>(null)
  const targetsRefreshTimerRef = useRef<number | null>(null)
  /** Real reason of the last failed write (locked file, permissions...), surfaced instead of "保存失败". */
  const lastSaveErrorRef = useRef<string | null>(null)
  /** >0 while a host-initiated save runs: its caller shows the failure, the workbench must not toast it too. */
  const quietSaveDepthRef = useRef(0)
  const [bytes, setBytes] = useState<Uint8Array | null>(null)
  const [editorGeneration, setEditorGeneration] = useState(0)
  const [loadStage, setLoadStage] = useState<DocxLoadStage>('reading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [documentSize, setDocumentSize] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirtyIndicator, setDirtyIndicator] = useState(false)
  const [reviewTargets, setReviewTargets] = useState<WritingDocxReviewTarget[]>([])
  const [currentSelection, setCurrentSelection] = useState<WordDocxSelectionContext | null>(null)
  const [transactionLock, setTransactionLock] = useState<string | null>(null)
  const [activeTargetId, setActiveTargetId] = useState<string | null>(null)
  const [retryingTarget, setRetryingTarget] = useState<WritingDocxReviewTarget | null>(null)
  const [retryNotes, setRetryNotes] = useState('')
  const [importingReport, setImportingReport] = useState(false)
  const [reportImportStage, setReportImportStage] = useState<DocxReportImportStage>('idle')
  const [rewriteDialog, setRewriteDialog] = useState<DocxRewriteDialogState>({
    intensity: 'medium',
    kind: 'plagiarism',
    mode: 'rewrite',
    notes: '',
    open: false,
    selectedKinds: ['plagiarism'],
    targets: [],
    title: ''
  })

  const fileName = useMemo(() => getFileName(filePath), [filePath])
  const documentSizeLabel = useMemo(() => formatDocxByteSize(documentSize), [documentSize])
  const activeTarget = useMemo(
    () => reviewTargets.find((target) => target.id === activeTargetId) || null,
    [activeTargetId, reviewTargets]
  )
  const pendingProposalCount = useMemo(
    () => reviewTargets.filter((target) => target.revisionState === 'pending').length,
    [reviewTargets]
  )
  const actionableReduceTargets = useMemo(
    () => reviewTargets.filter((target) => isDocxReduceKind(target.kind) && isDocxTargetActionable(target)),
    [reviewTargets]
  )
  const actionableReduceCounts = useMemo(
    () => ({
      plagiarism: actionableReduceTargets.filter((target) => target.kind === 'plagiarism').length,
      aiRate: actionableReduceTargets.filter((target) => target.kind === 'ai_rate').length
    }),
    [actionableReduceTargets]
  )
  const docxActionsDisabled = loadStage !== 'ready' || Boolean(transactionLock)

  useEffect(() => {
    activeRef.current = active
  }, [active])

  useEffect(() => {
    onAddChatImageRef.current = onAddChatImageAttachment
    onAddChatReferenceRef.current = onAddChatReference
    onContextChangeRef.current = onContextChange
    onDirtyChangeRef.current = onDirtyChange
    onPersistRef.current = onPersist
  }, [onAddChatImageAttachment, onAddChatReference, onContextChange, onDirtyChange, onPersist])

  const emitWorkbenchContext = useCallback(
    (selection: WordDocxSelectionContext | null) => {
      if (!activeRef.current) return
      const context = buildDocxWorkbenchContext(filePath, fileName, projectDataPath, selection, t)
      const signature = JSON.stringify(context)
      if (emittedContextSignatureRef.current === signature) return
      emittedContextSignatureRef.current = signature
      onContextChangeRef.current?.(context)
    },
    [fileName, filePath, projectDataPath, t]
  )

  const clearEmittedWorkbenchContext = useCallback(() => {
    if (emittedContextSignatureRef.current === '') return
    emittedContextSignatureRef.current = ''
    onContextChangeRef.current?.(null)
  }, [])

  const setDirtyState = useCallback((dirty: boolean) => {
    const next = dirty || restoredDirtyRef.current
    if (dirtyStateRef.current === next) return
    dirtyStateRef.current = next
    setDirtyIndicator(next)
    onDirtyChangeRef.current?.(next)
  }, [])

  // ---------------------------------------------------------------------------- live session

  const liveSession = useMemo(
    () =>
      createDocxLiveSession({
        filePath,
        getHandle: () => editorRef.current,
        save: async (options) => {
          if (options?.quiet) quietSaveDepthRef.current += 1
          try {
            return (await editorRef.current?.save()) ?? false
          } finally {
            if (options?.quiet) quietSaveDepthRef.current -= 1
          }
        },
        lastSaveError: () => lastSaveErrorRef.current,
        restoreCheckpoint: (checkpoint) =>
          new Promise<boolean>((resolve) => {
            pendingRestoreRef.current?.resolve(false)
            pendingRestoreRef.current = { checkpoint, resolve }
            restoredDirtyRef.current = checkpoint.dirty
            setLoadStage('reading')
            setBytes(checkpoint.bytes)
            setEditorGeneration((value) => value + 1)
          }),
        setTransactionLock: (transactionId) => setTransactionLock(transactionId),
        readImage: async (imagePath) => {
          try {
            const read = await window.api.file.readExternalBinary(imagePath)
            return { bytes: read.data, contentType: getImageContentType(imagePath) }
          } catch (error) {
            logger.warn('Failed to read image for DOCX insertion', { imagePath, error: (error as Error).message })
            return null
          }
        }
      }),
    [filePath]
  )

  useEffect(() => () => liveSession.dispose(), [liveSession])

  const refreshTargets = useCallback(async () => {
    if (!editorRef.current?.isReady()) return
    try {
      const targets = await liveSession.listAllReviewTargets()
      reviewTargetsRef.current = targets
      setReviewTargets(targets)
      const activeId = activeTargetIdRef.current
      if (activeId && !targets.some((target) => target.id === activeId)) {
        activeTargetIdRef.current = null
        setActiveTargetId(null)
      }
    } catch (error) {
      logger.debug('Failed to refresh DOCX targets', error as Error)
    }
  }, [liveSession])

  const scheduleTargetsRefresh = useCallback(() => {
    if (targetsRefreshTimerRef.current !== null) return
    targetsRefreshTimerRef.current = window.setTimeout(() => {
      targetsRefreshTimerRef.current = null
      void refreshTargets()
    }, 60)
  }, [refreshTargets])

  useEffect(
    () =>
      liveSession.subscribe((event: WordDocxSessionEvent) => {
        if (event.type === 'target-selected') {
          activeTargetIdRef.current = event.target.id
          setActiveTargetId(event.target.id)
        }
        if (event.type !== 'selection-changed' && event.type !== 'selection-cleared') scheduleTargetsRefresh()
      }),
    [liveSession, scheduleTargetsRefresh]
  )

  useEffect(() => {
    if (loadStage !== 'ready') return
    registerDocxEditorSession(filePath, liveSession)
    return () => unregisterDocxEditorSession(filePath)
  }, [filePath, liveSession, loadStage])

  useEffect(() => {
    if (active && loadStage === 'ready') registerDocxEditorSession(filePath, liveSession)
  }, [active, filePath, liveSession, loadStage])

  // main-side timeouts / turn-end cleanup roll back live transactions of this file
  useEffect(
    () =>
      window.api.writingDocx.docxWorkbench.onEvent((event) => {
        if (event.filePath.replace(/\\/g, '/').toLowerCase() !== filePath.replace(/\\/g, '/').toLowerCase()) return
        if (event.type === 'live-transaction-abort') {
          if (liveSession.activeTransactionId() === event.transactionId) {
            void liveSession.abortTransaction(event.transactionId, event.reason).then(() => {
              message.warning(t('writing.docx.transaction.autoAborted', 'AI 未提交的 DOCX 修改已自动撤销并解除锁定'))
            })
          }
        } else if (event.type === 'file-changed') {
          void checkExternalChangeRef.current?.()
        }
      }),
    [filePath, liveSession, message, t]
  )

  // ---------------------------------------------------------------------------- selection / context

  const setSelectionContext = useCallback(
    (selection: WordDocxSelectionContext | null, options?: { preserveFrozen?: boolean }) => {
      const signature = selection
        ? JSON.stringify({
            after: selection.after,
            before: selection.before,
            range: selection.range,
            text: selection.text
          })
        : ''
      if (selection) {
        frozenSelectionRef.current = options?.preserveFrozen ? selection : null
      } else if (frozenSelectionRef.current) {
        return
      }
      if (selectionContextSignatureRef.current === signature) return
      selectionContextSignatureRef.current = signature
      currentSelectionRef.current = selection
      setCurrentSelection(selection)
      emitWorkbenchContext(selection)
      liveSession.notify(selection ? { type: 'selection-changed', selection } : { type: 'selection-cleared' })
    },
    [emitWorkbenchContext, liveSession]
  )

  const freezeSelectionContext = useCallback(
    (selection: WordDocxSelectionContext, source?: string) => {
      const frozen = buildFrozenDocxSelectionSnapshot(selection, source || selection.source || 'selection')
      setSelectionContext(frozen, { preserveFrozen: true })
      return frozen
    },
    [setSelectionContext]
  )

  useEffect(() => {
    currentSelectionRef.current = currentSelection
  }, [currentSelection])

  useEffect(() => {
    activeTargetIdRef.current = activeTargetId
  }, [activeTargetId])

  useEffect(() => {
    dirtyStateRef.current = false
    setDirtyIndicator(false)
    onDirtyChangeRef.current?.(false)
    emittedContextSignatureRef.current = '__reset__'
    emitWorkbenchContext(currentSelectionRef.current)
    return () => {
      onDirtyChangeRef.current?.(false)
      clearEmittedWorkbenchContext()
    }
  }, [clearEmittedWorkbenchContext, emitWorkbenchContext])

  useEffect(() => {
    if (active) {
      emitWorkbenchContext(currentSelectionRef.current)
      return
    }
    clearEmittedWorkbenchContext()
  }, [active, clearEmittedWorkbenchContext, emitWorkbenchContext])

  // ---------------------------------------------------------------------------- load

  const loadFromDisk = useCallback(async () => {
    setLoadError(null)
    setLoadStage('reading')
    try {
      const opened = await window.api.writingDocx.docxWorkbench.open(filePath)
      fileHashRef.current = opened.hash
      if (opened.osUserName) setOsUserName(opened.osUserName)
      warnedExternalHashRef.current = null
      restoredDirtyRef.current = false
      setDocumentSize(opened.size)
      setBytes(opened.bytes)
      setEditorGeneration((value) => value + 1)
    } catch (error) {
      logger.error('Failed to load DOCX', error as Error, { filePath })
      setLoadStage('error')
      setLoadError(error instanceof Error ? error.message : String(error))
    }
  }, [filePath])

  useEffect(() => {
    reviewTargetsRef.current = []
    setReviewTargets([])
    setActiveTargetId(null)
    activeTargetIdRef.current = null
    selectionContextSignatureRef.current = '__reset__'
    frozenSelectionRef.current = null
    currentSelectionRef.current = null
    setSelectionContext(null)
    void loadFromDisk()
    // language switches and callback identity changes must not reopen the document
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath])

  // ---------------------------------------------------------------------------- save

  const writeBytesToDisk = useCallback(
    async (data: Uint8Array): Promise<void> => {
      let result = await window.api.writingDocx.docxWorkbench.save({
        filePath,
        bytes: data,
        baseHash: fileHashRef.current || undefined
      })
      if (!result.success && result.externalChange) {
        const overwrite = await new Promise<boolean>((resolve) => {
          modal.confirm({
            title: t('writing.docx.externalChange.saveTitle', '文件已在外部被修改'),
            content: t(
              'writing.docx.externalChange.saveContent',
              '磁盘上的 DOCX 在打开后被其他程序修改过。继续保存会覆盖那些修改（覆盖前的版本会自动备份）。'
            ),
            okText: t('writing.docx.externalChange.overwrite', '覆盖保存'),
            cancelText: t('common.cancel', '取消'),
            okButtonProps: { danger: true },
            onOk: () => resolve(true),
            onCancel: () => resolve(false)
          })
        })
        if (!overwrite) throw new Error(t('writing.docx.saveCancelled', '已取消保存'))
        result = await window.api.writingDocx.docxWorkbench.save({ filePath, bytes: data, force: true })
      }
      if (!result.success) {
        throw new Error(result.error || t('writing.docx.saveFailed', '保存失败'))
      }
      fileHashRef.current = result.hash || null
      warnedExternalHashRef.current = null
      restoredDirtyRef.current = false
      setDocumentSize(result.size ?? data.byteLength)
      setDirtyState(false)
      message.success(t('writing.docx.saved', '已保存 DOCX'))
      void onPersistRef.current?.({ filePath, size: result.size ?? data.byteLength })
    },
    [filePath, message, modal, setDirtyState, t]
  )

  const writeBytes = useCallback(
    async (data: Uint8Array): Promise<void> => {
      try {
        await writeBytesToDisk(data)
        lastSaveErrorRef.current = null
      } catch (error) {
        lastSaveErrorRef.current = error instanceof Error ? error.message : String(error)
        throw error
      }
    },
    [writeBytesToDisk]
  )

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) return false
    const handle = editorRef.current
    if (!handle?.isReady()) return false
    savingRef.current = true
    setSaving(true)
    try {
      return await handle.save()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [])

  // ---------------------------------------------------------------------------- external changes

  const checkExternalChangeRef = useRef<(() => Promise<void>) | null>(null)
  const checkExternalChange = useCallback(async () => {
    if (savingRef.current || loadStage !== 'ready' || !fileHashRef.current) return
    let state
    try {
      state = await window.api.writingDocx.docxWorkbench.stat(filePath)
    } catch {
      return
    }
    if (!state.exists || !state.hash || state.hash === fileHashRef.current) return
    if (warnedExternalHashRef.current === state.hash) return
    warnedExternalHashRef.current = state.hash
    const dirty = dirtyStateRef.current
    modal.confirm({
      title: t('writing.docx.externalChange.title', '文件已在外部被修改'),
      content: dirty
        ? t(
            'writing.docx.externalChange.dirtyContent',
            '磁盘上的 DOCX 已被其他程序修改，而编辑器里还有未保存的修改。重新加载会丢弃编辑器中的未保存修改；保留则下次保存时会提示是否覆盖。'
          )
        : t('writing.docx.externalChange.content', '磁盘上的 DOCX 已被其他程序修改。是否重新加载？'),
      okText: t('writing.docx.externalChange.reload', '重新加载'),
      cancelText: t('writing.docx.externalChange.keep', '保留当前内容'),
      okButtonProps: dirty ? { danger: true } : undefined,
      onOk: () => {
        if (liveSession.activeTransactionId()) {
          void liveSession.abortTransaction(null, 'external-change-reload')
        }
        void loadFromDisk()
      }
    })
  }, [filePath, liveSession, loadFromDisk, loadStage, modal, t])
  checkExternalChangeRef.current = checkExternalChange

  useEffect(() => {
    if (!active || loadStage !== 'ready') return
    const onFocus = () => void checkExternalChange()
    window.addEventListener('focus', onFocus)
    const timer = window.setInterval(() => void checkExternalChange(), EXTERNAL_CHANGE_POLL_MS)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.clearInterval(timer)
    }
  }, [active, checkExternalChange, loadStage])

  // ---------------------------------------------------------------------------- editor events

  const handleEditorEvent = useCallback(
    (event: DocxEditorEvent) => {
      switch (event.type) {
        case 'document-ready': {
          setLoadStage('ready')
          setLoadError(null)
          const pending = pendingRestoreRef.current
          if (pending) {
            pendingRestoreRef.current = null
            const handle = editorRef.current
            const controller = handle?.controller
            if (controller) {
              // put back renderer-only target metadata of the checkpoint
              const byId = new Map(pending.checkpoint.targets.map((target) => [target.id, target]))
              controller.targets = controller.targets.map((target) => {
                const previous = byId.get(target.id)
                return previous
                  ? { ...target, metadata: previous.metadata, batchId: target.batchId ?? previous.batchId }
                  : target
              })
              controller.pushReviewState()
            }
            if (pending.checkpoint.viewport) handle?.restoreViewport(pending.checkpoint.viewport)
            setDirtyState(pending.checkpoint.dirty)
            pending.resolve(true)
          }
          void refreshTargets()
          break
        }
        case 'modified':
          setDirtyState(event.data.modified)
          break
        case 'saved':
          break
        case 'status':
          applyWordDocxWorkbenchStatusPayload(
            { saving: savingRef.current ? undefined : event.data.saving },
            {
              clearPlainTextCache: () => undefined,
              reloadDocument: () => void loadFromDisk(),
              setDirtyState,
              setOfflineFrozen: () => undefined,
              setSaving
            }
          )
          break
        case 'selection-changed': {
          if (event.data.text) setSelectionContext(toSelectionSnapshot(event.data, event.data.source || 'editor'))
          break
        }
        case 'selection-cleared':
          if (activeRef.current && !frozenSelectionRef.current) setSelectionContext(null)
          break
        case 'add-selection-to-chat': {
          const data = event.data
          if (data.mediaType === 'image' || data.image) {
            const runtimeImageSelectionId = data.image?.runtimeImageSelectionId
            onAddChatReferenceRef.current?.(
              buildDocxImageChatReference(filePath, {
                image: {
                  height: data.image?.height,
                  runtimeImageSelectionId,
                  source: 'context-menu',
                  src: data.imageDataUrl,
                  type: 'image',
                  width: data.image?.width
                },
                mediaType: 'image',
                runtimeImageSelectionId
              })
            )
            const src = String(data.imageDataUrl || '')
            if (src.startsWith('data:image/')) {
              const extension = src.match(/^data:image\/([a-z0-9.+-]+)/i)?.[1]?.replace('jpeg', 'jpg') || 'png'
              onAddChatImageRef.current?.({ dataUrl: src, name: `${fileName}-image.${extension}` })
            }
            break
          }
          if (!data.text || !onAddChatReferenceRef.current) break
          const frozenSelection = freezeSelectionContext(toSelectionSnapshot(data, 'chat-reference'), 'chat-reference')
          emitWorkbenchContext(frozenSelection)
          // only the chat chip: no review target, no card, no document change. The chip carries the
          // editor's runtime anchor (runtimeSelectionId), which the AI tools can locate directly.
          onAddChatReferenceRef.current?.(buildDocxChatReference(filePath, frozenSelection))
          break
        }
        case 'create-selection-target': {
          const kind = event.data.kind
          const frozenSelection = freezeSelectionContext(
            toSelectionSnapshot(event.data.selection, 'context-menu'),
            'context-menu'
          )
          void liveSession
            .createTargetFromSelection(
              kind,
              { source: 'context-menu' },
              event.data.selection as unknown as WordDocxSelectionContext
            )
            .then((target) => {
              if (target) openRewriteDialogRef.current?.([target], kind, kind === 'polish' ? 'polish' : 'rewrite')
              else if (frozenSelection) message.warning(t('writing.docx.review.selectFailed', '定位标注失败'))
            })
          break
        }
        case 'special-comment-action':
          specialCommentActionHandlerRef.current?.(event.data)
          break
        case 'target-selected':
          activeTargetIdRef.current = event.data.target.id
          setActiveTargetId(event.data.target.id)
          break
        case 'target-updated':
        case 'targets-changed':
          scheduleTargetsRefresh()
          break
        case 'error': {
          // keep the real reason (e.g. "file is used by another program") next to the editor's summary
          const detail = event.data.detail instanceof Error ? event.data.detail.message : ''
          const text =
            detail && !event.data.message.includes(detail) ? `${event.data.message}：${detail}` : event.data.message
          if (loadStage !== 'ready' && !editorRef.current?.isReady()) {
            setLoadStage('error')
            setLoadError(text)
          } else if (!(quietSaveDepthRef.current > 0 && detail && detail === lastSaveErrorRef.current)) {
            message.error(text)
          }
          break
        }
        default:
          break
      }
    },
    [
      emitWorkbenchContext,
      fileName,
      filePath,
      freezeSelectionContext,
      liveSession,
      loadFromDisk,
      loadStage,
      message,
      refreshTargets,
      scheduleTargetsRefresh,
      setDirtyState,
      setSelectionContext,
      t
    ]
  )

  const openRewriteDialogRef = useRef<
    ((targets: WritingDocxReviewTarget[], kind?: WritingDocxReviewKind, mode?: DocxRewriteMode) => void) | null
  >(null)

  const handleForceUnlock = useCallback(() => {
    void liveSession.abortTransaction(null, 'manual-unlock-from-workbench-overlay').then((result) => {
      if (result.status === 'success') message.success(t('writing.docx.offlineFrozen.unlocked', '已解除临时锁定'))
      else message.error(result.summary || t('writing.docx.offlineFrozen.unlockFailed', '解除锁定失败，请重试'))
    })
  }, [liveSession, message, t])

  const createReportTarget = useCallback(
    (
      target: WritingDocxReviewTarget,
      reportPath: string,
      extraMetadata?: Record<string, unknown>
    ): WritingDocxReviewTarget => {
      const timestamp = nowIso()
      const sourceExcerpt = target.sourceExcerpt || target.text
      return {
        ...target,
        filePath,
        status: target.status || 'pending',
        sourcePath: target.sourcePath || reportPath,
        sourceExcerpt,
        comment: target.comment || sourceExcerpt || formatDocxReviewKind(target.kind),
        anchor: target.anchor || {
          kind: 'text',
          range: target.range,
          text: compactText(sourceExcerpt || target.comment, 500)
        },
        revisionState: target.revisionState || 'none',
        createdAt: target.createdAt || timestamp,
        updatedAt: timestamp,
        metadata: {
          ...target.metadata,
          ...extraMetadata,
          origin: 'report',
          sourcePath: target.sourcePath || reportPath
        }
      }
    },
    [filePath]
  )

  const buildDocxAiPrompt = useCallback(
    (
      kind: DocxAiActionKind,
      targets?: WritingDocxReviewTarget[],
      notes?: string,
      mode: DocxRewriteMode = 'rewrite',
      options?: {
        intensity?: DocxReduceIntensity
        selectedKinds?: DocxReduceKind[]
      }
    ) => {
      const selectedKinds = uniqueDocxReduceKinds(options?.selectedKinds || [kind])
      const label = mode === 'rewrite' && selectedKinds.length > 1 ? '降重降 AI' : formatDocxReviewKind(kind)
      const explicitTargets = targets?.length ? targets : []
      const hasExplicitTargets = explicitTargets.length > 0
      const liveToolNames = [
        DOCX_LIVE_DIRECT_TOOLS.getContext,
        hasExplicitTargets ? '' : DOCX_LIVE_DIRECT_TOOLS.listTargets,
        DOCX_LIVE_DIRECT_TOOLS.saveRevision,
        DOCX_LIVE_DIRECT_TOOLS.executeAction,
        DOCX_LIVE_DIRECT_TOOLS.beginOfflineTransaction,
        DOCX_LIVE_DIRECT_TOOLS.offlineGetStructure,
        DOCX_LIVE_DIRECT_TOOLS.offlineExecuteAction,
        DOCX_LIVE_DIRECT_TOOLS.commitOfflineTransaction
      ]
        .filter(Boolean)
        .join(' / ')
      const targetLines = hasExplicitTargets
        ? explicitTargets
            .map((target) =>
              [
                `- targetId: ${target.id}`,
                `  kind: ${target.kind}`,
                target.range ? `  range: ${target.range.start}-${target.range.end}` : '',
                typeof target.score === 'number' ? `  score: ${Math.round(target.score)}%` : '',
                selectedKinds.length ? `  selectedKinds: ${selectedKinds.join(', ')}` : '',
                options?.intensity ? `  intensity: ${options.intensity}` : '',
                `  detectedPreview: ${compactText(target.sourceExcerpt || target.text, 220)}`
              ]
                .filter(Boolean)
                .join('\n')
            )
            .join('\n')
        : `- 段落润色目标已由工作台预建：用 ${DOCX_LIVE_DIRECT_TOOLS.listTargets}({ filePath, kind, status:"rewriting", limit:5, offset:0 }) 分页读取，对每个 target 调 ${DOCX_LIVE_DIRECT_TOOLS.saveRevision}({ filePath, targetId, kind, replacementText })，每存一条后再用 offset:0 重新翻页（已完成的会掉出，剩余 target 始终带最新不漂移的 range/锚点）。绝对禁止用 ${DOCX_LIVE_DIRECT_TOOLS.beginOfflineTransaction}/${DOCX_LIVE_DIRECT_TOOLS.offlineGetStructure} 读段落 locator 再逐段写——其绝对 char range 每写一条候选就整体漂移，后续段落会被判成半句而失败。仅当 ${DOCX_LIVE_DIRECT_TOOLS.listTargets} 返回 0 个 target 时，才用 ${DOCX_LIVE_DIRECT_TOOLS.offlineGetStructure}({ filePath, paragraphOffset, paragraphLimit }) 只读读取段落 locator（无需开事务），再带 locator + sourceText 调 ${DOCX_LIVE_DIRECT_TOOLS.saveRevision}。`
      return [
        `请对当前正在 EasyIdea DOCX 工作台中打开的 DOCX 执行${label}，并生成 live EasyIdea 候选批注预览。`,
        '',
        `filePath: ${filePath}`,
        `kind: ${kind}`,
        `mode: ${mode}`,
        mode === 'rewrite' ? `selectedReduceKinds: ${selectedKinds.join(', ') || kind}` : '',
        mode === 'rewrite'
          ? `intensity: ${options?.intensity || 'medium'} (${formatDocxIntensity(options?.intensity || 'medium')})`
          : '',
        notes ? `用户补充要求: ${notes}` : '',
        '',
        mode === 'rewrite'
          ? '改写目标：按 selectedReduceKinds 同时降低对应风险；light 只微调措辞，medium 必须围绕报告 reason/signals 反向消解 AI/重复风险，deep 可在不改变事实和术语的前提下深度重构。'
          : '润色目标：提升表达流畅度、学术性和可读性，不改变事实、数据、术语，且必须原样保留所有引用角标。',
        '',
        '必须遵守：',
        '- 【引用角标必须保留】原文中的所有引用编号/角标（如 [29]、[30]、[15-17]、[42] 等方括号引用，含上标形式）必须在 replacementText 中一字不差地保留，并保持其在句中的相对位置；绝对不得删除、改写、合并或移动任何引用编号——这是硬性要求，违反即视为润色失败。为追求流畅也要把每个引用编号原样带过去。',
        hasExplicitTargets
          ? `- 宿主已经从当前 Word 工作台发起本任务，并且已提供本次要处理的 targetId；不要用 Question 询问用户是否已打开文件，先直接调用 ${DOCX_LIVE_DIRECT_TOOLS.getContext} 读取这些 targetId。`
          : `- 宿主已经从当前 Word 工作台发起本任务，并且当前文件的 live DOCX session 应已注册；不要用 Question 询问用户是否已打开文件，先直接调用 ${DOCX_LIVE_DIRECT_TOOLS.getContext} 或 ${DOCX_LIVE_DIRECT_TOOLS.listTargets} 验证。`,
        '- EasyIdea Domain MCP 的 OpenCode 可见工具名带 easyidea-domain_ 前缀。不要调用裸 writing_docx_*，不要调用 WritingDocxGetContext / PascalCase 伪工具。',
        `- 若 direct 工具不可见，不要询问用户，也不要读 .docx 文件；改用 easyidea-domain_mcp_call_tool 调 raw toolId，例如 ${DOCX_LIVE_REGISTRY_IDS.getContext} / ${DOCX_LIVE_REGISTRY_IDS.saveRevision} / ${DOCX_LIVE_REGISTRY_IDS.executeAction} / ${DOCX_LIVE_REGISTRY_IDS.beginOfflineTransaction} / ${DOCX_LIVE_REGISTRY_IDS.offlineExecuteAction} / ${DOCX_LIVE_REGISTRY_IDS.commitOfflineTransaction}。`,
        '- 这是当前打开 DOCX 的 live 写回任务。不要读取这个 .docx 二进制文件，不要把它当作普通文件上下文。',
        `- 只使用 ${liveToolNames} 等 DOCX session 工具，不要调用 office_docx_replace_text、office_docx_read、file_read、file_replace、终端解包/重包或任何直接覆盖当前 DOCX 的工具。`,
        `- 本任务是润色/降重/降 AI 固定审阅流程：先读取目标上下文并检查 contentKind；plainText 由当前 OpenCode 会话生成 replacementText 后调用 ${DOCX_LIVE_DIRECT_TOOLS.saveRevision}，公式/表格/页眉页脚等复杂结构使用离线事务：${DOCX_LIVE_DIRECT_TOOLS.beginOfflineTransaction} → ${DOCX_LIVE_DIRECT_TOOLS.offlineGetStructure} → ${DOCX_LIVE_DIRECT_TOOLS.offlineExecuteAction} → ${DOCX_LIVE_DIRECT_TOOLS.commitOfflineTransaction}，并检查校验字段。`,
        "- 离线 action id 包括 'docx.offline.beginTransaction'、'docx.offline.getStructure'、'docx.offline.text.replaceByLocator'、'docx.offline.text.rewriteByLocator'、'docx.offline.equation.replaceByLocator'、'docx.offline.table.cell.set'、'docx.offline.header.set'、'docx.offline.footer.set'、'docx.offline.commitTransaction'；本润色/降重/降 AI 固定审阅流程的 plainText 不使用离线 text action，只用 live 候选批注。",
        '- 页眉/页脚精确定位 section 时传 `sectionIndex:4` 或 `sectionIndexes:[4,7]`，不要传 `sectionScope:"section:4"`；写入后 requestedSectionIndexes 必须与 appliedSectionIndexes 完全一致，exactSectionTargetVerified 不能为 false。',
        `- 调用 ${DOCX_LIVE_DIRECT_TOOLS.getContext}、${DOCX_LIVE_DIRECT_TOOLS.saveRevision} 或 ${DOCX_LIVE_DIRECT_TOOLS.executeAction} 时必须带上 targetId 或 rsel-* runtimeSelectionId；若当前模型工具形态不便传 targetId，也必须带 selectedKinds 以便 live 工具选择当前待处理标注。`,
        `- 对已经列出的 targetId，不要调用 ${DOCX_LIVE_DIRECT_TOOLS.selectTarget}，不要重新创建 target，也不要改用 start/end-only 写回；target 内已有历史选区锚点。`,
        `- ${DOCX_LIVE_DIRECT_TOOLS.getContext} 返回的 text/rewriteText/range 是完整改写范围；detectedText/sourceExcerpt/targetRange 只是检测命中的片段，不能只机械替换检测片段。`,
        '- 降 AI 率目标必须读取 context/target 中的 reason、signals、sourceExcerpt、detectedText，把已有风险信号转成改写目标；不要泛泛润色成更平滑、更模板化的摘要口吻。',
        '- 中度降 AI 率重点消除：贡献清单化、意义套话、过度平滑、句式均匀、连接词密集、泛化收束、缺少边界；保留原文已有方法名、数据、引用和实验指标。',
        '- 保存前自检：如果 replacementText 仍明显命中原 AI率 reason/signals，必须在同一目标内二次改写；中度失败时可升级到 deep 风格重构，但不得改事实、术语、数据、公式、结论方向和引用编号。',
        '- 如果原文缺少真实材料，只能通过降调、限定语、作者取舍和上下文绑定来降低 AI 风格，不得杜撰实验、数据、文献或不存在的案例。',
        '- replacementText 必须覆盖 get_context 返回 text/rewriteText 的完整句子或完整段落，不能只改检测命中的半句话；若原 text 是一句话的一部分，要结合 before/after 还原并输出完整通顺句子。',
        '- replacementText 必须能直接替换 get_context 返回的完整范围并自然衔接 before/after；不要额外重复原文，也不要只追加建议。',
        `- ${DOCX_LIVE_DIRECT_TOOLS.saveRevision} 只用于本固定审阅流程的 plainText；它会写入 live EasyIdea 候选批注预览，保存原文/候选/targetId，候选以 EasyIdea AI 的修订（tracked changes）+ 候选预览批注写入，可整体撤销，不会锁定编辑器。`,
        '- save_revision 成功后仍是 pending 候选状态，不要说“已最终采纳正文”；用户仍可在批注卡中点采纳或放弃。',
        hasExplicitTargets
          ? '- 本次目标已明确，按“本次目标”中列出的 targetId 逐条读取和保存。'
          : '- 批量处理时每次最多读取 5 个目标，每个目标单独生成 replacementText、单独调用写回工具。',
        '- 不要只在聊天里输出改写结果。',
        '',
        '本次目标：',
        targetLines
      ]
        .filter(Boolean)
        .join('\n')
    },
    [filePath]
  )

  const buildDocxVisibleAiRequest = useCallback(
    (mode: DocxRewriteMode, targets?: WritingDocxReviewTarget[], options?: { selectedKinds?: DocxReduceKind[] }) => {
      if (mode === 'polish') {
        // 不传具体 targets（整篇润色）或多个 targets → 显示“全文”；仅单个 target 才显示“标注”。
        return targets && targets.length === 1
          ? t('writing.docx.ai.visiblePolishTarget', '请润色当前 DOCX 标注')
          : t('writing.docx.ai.visibleFullPolish', '请润色当前 DOCX 全文')
      }
      const selectedKinds = uniqueDocxReduceKinds(options?.selectedKinds || [])
      if (targets && targets.length > 1) {
        if (selectedKinds.length > 1)
          return t('writing.docx.ai.visibleReduceAllMixed', '请批量处理当前 DOCX 的检测标注')
        if (selectedKinds[0] === 'ai_rate')
          return t('writing.docx.ai.visibleReduceAllAi', '请批量降低当前 DOCX 标注的 AI 率')
        return t('writing.docx.ai.visibleReduceAllPlagiarism', '请批量降低当前 DOCX 标注的重复率')
      }
      if (selectedKinds.length > 1) return t('writing.docx.ai.visibleReduceMixed', '请处理当前 DOCX 标注')
      if (selectedKinds[0] === 'ai_rate') return t('writing.docx.ai.visibleReduceAi', '请降低当前 DOCX 标注的 AI 率')
      return t('writing.docx.ai.visibleReducePlagiarism', '请降低当前 DOCX 标注的重复率')
    },
    [t]
  )

  /** Targets handed to the AI in the current request (reset at turn end when left without a candidate). */
  const aiTurnRef = useRef<{ targetIds: Set<string>; queued: boolean; started: boolean }>({
    targetIds: new Set(),
    queued: false,
    started: false
  })
  const trackAiTurnTargets = useCallback((targetIds: string[]) => {
    for (const id of targetIds) aiTurnRef.current.targetIds.add(id)
  }, [])

  const releaseStuckAiTargets = useCallback(async () => {
    const ids = [...aiTurnRef.current.targetIds]
    aiTurnRef.current = { targetIds: new Set(), queued: false, started: false }
    if (!ids.length || !editorRef.current?.isReady()) return
    let targets: WritingDocxReviewTarget[]
    try {
      targets = await liveSession.listAllReviewTargets()
    } catch {
      return
    }
    const stuck = targets.filter((target) => ids.includes(target.id) && target.status === 'rewriting')
    if (!stuck.length) return
    // work items that only existed for this request (per-paragraph polish, context-menu selections) go away;
    // imported report targets go back to "pending" so they can be processed again
    const discardable = stuck.filter((target) => !target.commentId && !isDocxReduceKind(target.kind))
    liveSession.discardRuntimeTargets(discardable.map((target) => target.id))
    for (const target of stuck) {
      if (discardable.includes(target)) continue
      await liveSession.updateTarget(target.id, { status: 'pending' }).catch(() => null)
    }
    logger.info('Released DOCX targets left without a candidate at turn end', {
      discarded: discardable.length,
      filePath,
      reset: stuck.length - discardable.length
    })
    void refreshTargets()
  }, [filePath, liveSession, refreshTargets])

  useEffect(() => {
    const turn = aiTurnRef.current
    if (chatBusy) {
      if (turn.queued) turn.started = true
      return
    }
    if (turn.started) void releaseStuckAiTargets()
  }, [chatBusy, releaseStuckAiTargets])

  const queueAiAction = useCallback(
    (
      kind: WritingDocxReviewKind,
      targets?: WritingDocxReviewTarget[],
      notes?: string,
      mode: DocxRewriteMode = 'rewrite',
      options?: {
        intensity?: DocxReduceIntensity
        selectedKinds?: DocxReduceKind[]
      }
    ) => {
      if (targets?.length) trackAiTurnTargets(targets.map((target) => target.id))
      aiTurnRef.current.queued = true
      onQueueChatSend?.(buildDocxVisibleAiRequest(mode, targets, options), {
        assistantTextMode: 'tools_only',
        includeCurrentContext: false,
        internalSystemPrompt: buildDocxAiPrompt(kind, targets, notes, mode, options),
        requireFreshSession: Boolean(targets?.length),
        selectedSkills: [EASYIDEA_DOCX_SKILL]
      })
    },
    [buildDocxAiPrompt, buildDocxVisibleAiRequest, onQueueChatSend, trackAiTurnTargets]
  )

  const buildDocxAiRateDetectionPrompt = useCallback(
    () =>
      [
        '请对当前正在 EasyIdea DOCX 工作台中打开的 DOCX 生成 AI率报告，生成 AIGC 写作检测 PDF 报告，并自动导入为当前 DOCX 的 AI率标注。',
        '',
        `filePath: ${filePath}`,
        '',
        '必须遵守 OpenCode Only：',
        '- AI 风格判断、aigcValue、verdict、sensitivity 和 reason 只能由当前 OpenCode 会话完成。',
        '- MCP/domain 工具只负责读取当前 DOCX plain text、切分片段、保存检测留档、生成 PDF 和导入标注；工具不得调用任何 AI。',
        '- begin_detection 返回的 traceFeatures 只是确定性文本信号清单，不是 AI 概率；判断时要同时参考 riskSignals 与 mitigatingSignals。',
        '- 不要修改 DOCX 正文，不要调用 writing_docx_save_revision、office_docx_replace_text、file_replace 或终端解包/重包当前 DOCX。',
        '',
        '必须调用的工具顺序：',
        `1. 调用 ${DOCX_LIVE_DIRECT_TOOLS.aiRateBeginDetection}({ filePath }) 获取 jobId 和 chunks/nextChunks；如果返回 reused:true，继续该 job，不要重新 begin。`,
        `2. 按 chunks/nextChunks 顺序逐批判断。优先一次传 results 数组调用 ${DOCX_LIVE_DIRECT_TOOLS.aiRateRecordResult} 批量留档，每项包含 jobId、chunkId、sensitivity、aigcValue、verdict、reason、signals。`,
        `3. 全部完成后调用 ${DOCX_LIVE_DIRECT_TOOLS.aiRateExportReport}({ jobId }) 生成 PDF。`,
        `4. 用 export_report 返回的 reportPath 调用 ${DOCX_LIVE_DIRECT_TOOLS.importReport}({ filePath, reportPath, kind: "ai_rate" }) 自动导入。`,
        '',
        '如果 direct 工具不可见：',
        `- 不要询问用户，先用 easyidea-domain_mcp_list_tools({ groupIds:["writing"] }) 查找。`,
        `- 再用 easyidea-domain_mcp_call_tool 调 raw toolId：${DOCX_LIVE_REGISTRY_IDS.aiRateBeginDetection} / ${DOCX_LIVE_REGISTRY_IDS.aiRateRecordResult} / ${DOCX_LIVE_REGISTRY_IDS.aiRateExportReport} / ${DOCX_LIVE_REGISTRY_IDS.importReport}。`,
        '',
        '检测规则：',
        '- 初始 sensitivity 为 medium。',
        '- begin_detection 已过滤标题、关键词、目录、参考文献、封面/声明等非正文内容；不要额外检测这些内容。',
        '- aigcValue < 0.30 的片段只需留档，不需要计入最终报告，也不会导入为标注。',
        '- abstract、conclusion 或核心章节开头片段如果 aigcValue >= 0.65，下一片段直接 high。',
        '- 连续两个 chunk 判为 ai 或 aigcValue >= 0.75，敏感度提升一级。',
        '- 连续三个 chunk 判为 human 或 aigcValue <= 0.35，敏感度降低一级。',
        '- high 敏感度表示更仔细核对 traceFeatures.riskSignals 与正文证据，不能直接上浮分数；仍必须扣除 mitigatingSignals。',
        '- medium 至少需要两个明显、可被改写消解的 AI 风格信号才给高分；low 只在明显 AI 风格时给高分。',
        '- 不能只因为学术正式、引用密集、技术术语多、摘要/研究内容天然结构规整就给高分；这些只能和明确模板化/泛化风险结合使用。',
        '- 对 aigcValue >= 0.70 的 chunk，reason/signals 必须体现至少两个负向 riskSignals，并说明为何没有被具体实验、数据、方法细节、引用支撑等 mitigatingSignals 完全抵消。',
        '- 摘要、研究内容、结论允许更规整；只有出现模板化贡献罗列、套话收束、过度平滑、缺少作者取舍等信号时才提高分数。',
        '',
        '最终回复只说明检测完成、总体 AI 率、报告路径和导入标注数量。'
      ].join('\n'),
    [filePath]
  )

  const startAiRateDetection = useCallback(async () => {
    if (aiRateDetectionQueueingRef.current) {
      logger.info('Skipped duplicate DOCX AI-rate detection request while queueing', { filePath })
      message?.info?.(t('writing.docx.aiRateDetection.alreadyPreparing', 'AI率报告生成任务正在准备中，请勿重复点击'))
      return false
    }

    aiRateDetectionQueueingRef.current = true
    try {
      try {
        await ensureBuiltInModuleSkills()
      } catch (error) {
        logger.warn('Failed to ensure built-in skills before AI-rate detection', error as Error)
      }
      onQueueChatSend?.(t('writing.docx.aiRateDetection.visibleRequest', '请生成当前 DOCX 的 AI率报告'), {
        assistantTextMode: 'tools_only',
        includeCurrentContext: false,
        internalSystemPrompt: buildDocxAiRateDetectionPrompt(),
        selectedSkills: [EASYIDEA_DOCX_SKILL, EASYIDEA_DOCX_AI_RATE_DETECT_SKILL]
      })
      message?.info?.(t('writing.docx.aiRateDetection.sent', '已发送给右侧 AI 助手开始检测 AI 率'))
      return true
    } finally {
      aiRateDetectionQueueingRef.current = false
    }
  }, [buildDocxAiRateDetectionPrompt, filePath, message, onQueueChatSend, t])

  const queueAiRateDetection = useCallback(() => {
    if (aiRateDetectionConfirmOpenRef.current || aiRateDetectionQueueingRef.current) {
      logger.info('Skipped duplicate DOCX AI-rate detection confirm request', { filePath })
      message?.info?.(t('writing.docx.aiRateDetection.alreadyPreparing', 'AI率报告生成任务正在准备中，请勿重复点击'))
      return
    }

    aiRateDetectionConfirmOpenRef.current = true
    modal.confirm({
      title: t('writing.docx.aiRateDetection.confirmTitle', '生成AI率报告'),
      content: t(
        'writing.docx.aiRateDetection.confirmContent',
        'AI率报告仅供参考，不代表知网、维普等平台检测结果。该操作会调用右侧 AI 助手逐段判断并消耗 token，确定继续吗？'
      ),
      okText: t('writing.docx.aiRateDetection.confirmOk', '继续生成'),
      cancelText: t('common.cancel', '取消'),
      okButtonProps: { danger: true },
      afterClose: () => {
        aiRateDetectionConfirmOpenRef.current = false
      },
      onCancel: () => {
        aiRateDetectionConfirmOpenRef.current = false
      },
      onOk: async () => {
        await startAiRateDetection()
      }
    })
  }, [filePath, message, modal, startAiRateDetection, t])

  const openRewriteDialogForTargets = useCallback(
    (
      targets: WritingDocxReviewTarget[],
      kind: WritingDocxReviewKind = targets[0]?.kind || 'polish',
      mode: DocxRewriteMode = kind === 'polish' ? 'polish' : 'rewrite',
      options?: { selectedKinds?: DocxReduceKind[] }
    ) => {
      if (!targets.length) return
      const selectedKinds =
        mode === 'rewrite'
          ? uniqueDocxReduceKinds(
              options?.selectedKinds?.length ? options.selectedKinds : [kind, ...targets.map((target) => target.kind)]
            )
          : []
      setRewriteDialog({
        intensity: 'medium',
        kind,
        mode,
        notes: '',
        open: true,
        selectedKinds: selectedKinds.length ? selectedKinds : ['plagiarism'],
        targets,
        title:
          mode === 'polish'
            ? t('writing.docx.rewriteDialog.polishTitle', 'AI 润色')
            : t('writing.docx.rewriteDialog.rewriteTitle', '降重降 AI')
      })
    },
    [t]
  )

  const handleConfirmRewriteDialog = useCallback(() => {
    const targets = rewriteDialog.targets.filter(isOpenDocxTarget)
    if (!targets.length) {
      setRewriteDialog((current) => ({ ...current, open: false }))
      return
    }
    const selectedKinds = rewriteDialog.mode === 'rewrite' ? uniqueDocxReduceKinds(rewriteDialog.selectedKinds) : []
    if (rewriteDialog.mode === 'rewrite' && !selectedKinds.length) {
      message.warning(t('writing.docx.rewriteDialog.selectKindFirst', '请至少选择一个处理目标'))
      return
    }
    const timestamp = nowIso()
    for (const target of targets) {
      void liveSession.updateTarget(target.id, {
        previewState: 'none',
        proposalSummary: undefined,
        proposalText: undefined,
        revisionState: 'none',
        status: 'rewriting',
        metadata: {
          ...target.metadata,
          rewriteIntensity: rewriteDialog.intensity,
          rewriteKinds: rewriteDialog.mode === 'rewrite' ? selectedKinds : undefined,
          rewriteMode: rewriteDialog.mode,
          rewriteNotes: rewriteDialog.notes.trim() || undefined,
          rewriteRequestedAt: timestamp
        }
      })
    }
    setRewriteDialog((current) => ({ ...current, open: false }))
    trackAiTurnTargets(targets.map((target) => target.id))
    queueAiAction(
      rewriteDialog.kind,
      targets.slice(0, DOCX_TARGET_PAGE_LIMIT),
      rewriteDialog.notes.trim(),
      rewriteDialog.mode,
      {
        intensity: rewriteDialog.intensity,
        selectedKinds
      }
    )
    message.info(t('writing.docx.rewriteDialog.sent', '已发送给右侧 AI 助手'))
  }, [liveSession, message, queueAiAction, rewriteDialog, t, trackAiTurnTargets])

  useEffect(() => {
    openRewriteDialogRef.current = openRewriteDialogForTargets
  }, [openRewriteDialogForTargets])

  const importReport = useCallback(
    async (kind: WritingDocxReviewKind) => {
      try {
        const selected = await window.api.file.open({
          filters: [{ name: 'Detection Report', extensions: ['pdf', 'docx', 'doc'] }]
        })
        if (!selected?.filePath) return
        const jobId = reportImportJobRef.current + 1
        reportImportJobRef.current = jobId
        const startedAt = performance.now()
        setImportingReport(true)
        setReportImportStage('reading')
        await waitForNextPaint()
        // match against the editor's own plain text so report passages map onto live ranges
        const originalText = await liveSession.getPlainText()
        const request: WritingDocxReportImportRequest = {
          filePath,
          reportPath: selected.filePath,
          kind,
          originalText
        }
        setReportImportStage('matching')
        const result = await window.api.writingDocx.importReport(request)
        if (reportImportJobRef.current !== jobId) return
        setReportImportStage('rendering')
        const nextTargets = result.targets.map((target) => createReportTarget(target, result.reportPath))
        const markResult = nextTargets.length
          ? await liveSession.markTargets(nextTargets, { activateFirst: true, quiet: true })
          : { failedCount: 0, successCount: 0, targetCount: 0, targets: [] }
        logger.info('Imported DOCX detection report', {
          durationMs: Math.round(performance.now() - startedAt),
          failedCount: markResult.failedCount,
          filePath,
          kind,
          successCount: markResult.successCount,
          targetCount: nextTargets.length,
          unmatchedCount: result.unmatchedBlocks.length
        })
        if (markResult.targets[0]) {
          activeTargetIdRef.current = markResult.targets[0].id
          setActiveTargetId(markResult.targets[0].id)
        }
        await refreshTargets()
        const markFailedCount = markResult.failedCount
        if (nextTargets.length && markFailedCount >= nextTargets.length && markResult.successCount === 0) {
          message.warning(
            t(
              'writing.docx.reportImportedButNativeMarksFailed',
              '已解析 {{count}} 条检测标注，但写入 Word 批注失败，请查看导入日志',
              { count: nextTargets.length }
            )
          )
        } else if (markFailedCount > 0) {
          message.warning(
            t(
              'writing.docx.reportImportedPartial',
              '已导入检测报告，生成 {{count}} 条标注，其中 {{failed}} 条暂未写入 Word 批注',
              { count: nextTargets.length, failed: markFailedCount }
            )
          )
        } else {
          message.success(
            t('writing.docx.reportImported', '已导入检测报告，生成 {{count}} 条标注', { count: nextTargets.length })
          )
        }
      } catch (error) {
        logger.error('Failed to import DOCX detection report', error as Error, { filePath, kind })
        message.error(error instanceof Error ? error.message : t('writing.docx.reportImportFailed', '检测报告导入失败'))
      } finally {
        setImportingReport(false)
        setReportImportStage('idle')
      }
    },
    [createReportTarget, filePath, liveSession, message, refreshTargets, t]
  )

  const importReportItems: MenuProps['items'] = useMemo(
    () => [
      {
        key: 'plagiarism',
        disabled: docxActionsDisabled || importingReport,
        label: t('writing.docx.reportMenu.importPlagiarism', '导入重复率报告'),
        onClick: () => void importReport('plagiarism')
      },
      {
        key: 'ai_rate',
        disabled: docxActionsDisabled || importingReport,
        label: t('writing.docx.reportMenu.importAiRate', '导入AI率报告'),
        onClick: () => void importReport('ai_rate')
      },
      {
        key: 'ai_rate_detect',
        disabled: docxActionsDisabled || importingReport,
        label: <AiRateReportMenuLabel>{t('writing.docx.aiRateDetection.menu', '生成AI率报告')}</AiRateReportMenuLabel>,
        onClick: () => void queueAiRateDetection()
      }
    ],
    [docxActionsDisabled, importReport, importingReport, queueAiRateDetection, t]
  )

  const handleOpenWithSystemApp = useCallback(async () => {
    await window.api.file.openPath(filePath)
  }, [filePath])

  const handleShowInFolder = useCallback(async () => {
    await window.api.file.showInFolder(filePath)
  }, [filePath])

  const handleReduceCurrent = useCallback(() => {
    const target = reviewTargetsRef.current.find((item) => item.id === activeTargetIdRef.current)
    if (!target || !isOpenDocxTarget(target)) {
      message.warning(t('writing.docx.review.selectTargetFirst', '请先用上一条/下一条或右侧列表选择一个标注'))
      return
    }
    if (!isDocxReduceKind(target.kind)) {
      message.warning(t('writing.docx.review.currentNotReducible', '当前标注不是重复率或 AI 率标注'))
      return
    }
    openRewriteDialogForTargets([target], target.kind, 'rewrite', { selectedKinds: reduceKindsForDocxTarget(target) })
  }, [message, openRewriteDialogForTargets, t])

  const handleFullPolish = useCallback(async () => {
    const batchId = `polish-${Date.now()}`
    const newTargets = await liveSession.createTargetsFromParagraphs('polish', {
      batchId,
      limit: 120,
      minLength: DOCX_POLISH_MIN_PARAGRAPH_LENGTH,
      skipExisting: true
    })
    // 没有新段落时回退到当前已有的待处理润色目标，让“全文润色”仍能重新派发；
    // 已润色过的段落经 save_revision 的同源同类去重会复用原 commentId，从而覆盖原有批注而不是叠加。
    const polishTargets = newTargets.length
      ? newTargets
      : reviewTargetsRef.current.filter((target) => target.kind === 'polish' && isOpenDocxTarget(target))
    if (!polishTargets.length) {
      message.info(t('writing.docx.polish.noTargets', '暂无可润色正文'))
      return
    }
    message.success(
      t('writing.docx.polish.targetsCreated', '已创建 {{count}} 个润色目标', { count: polishTargets.length })
    )
    // 直接发给右侧通用 AI 助手做全文润色（不再打开本地改写弹窗）：不传具体 targetId，
    // 让 AI 用 list_targets 分页处理全部润色目标，覆盖整篇正文。
    trackAiTurnTargets(polishTargets.map((target) => target.id))
    queueAiAction('polish', undefined, undefined, 'polish')
  }, [message, queueAiAction, liveSession, t, trackAiTurnTargets])

  const handleRewriteAll = useCallback(() => {
    const targets = reviewTargetsRef.current.filter(
      (target) => isDocxReduceKind(target.kind) && isDocxTargetActionable(target)
    )
    if (!targets.length) {
      message.info(t('writing.docx.rewriteAll.noTargets', '暂无可修改的 AI 率或重复率目标'))
      return
    }
    openRewriteDialogForTargets(targets, targets[0].kind, 'rewrite')
  }, [message, openRewriteDialogForTargets, t])

  const selectTargetByDirection = useCallback(
    async (direction: -1 | 1) => {
      const openTargets = reviewTargetsRef.current.filter(isOpenDocxTarget)
      if (!openTargets.length) {
        message.info(t('writing.docx.review.noPendingTargets', '暂无待处理标注'))
        return
      }
      const currentIndex = Math.max(
        0,
        openTargets.findIndex((target) => target.id === activeTargetIdRef.current)
      )
      const nextIndex =
        activeTargetIdRef.current && currentIndex >= 0
          ? (currentIndex + direction + openTargets.length) % openTargets.length
          : direction > 0
            ? 0
            : openTargets.length - 1
      const target = openTargets[nextIndex]
      const selected = await liveSession.selectTarget(target.id)
      if (!selected) {
        message.warning(t('writing.docx.review.selectFailed', '定位标注失败'))
      }
    },
    [liveSession, message, t]
  )

  const handleAcceptTarget = useCallback(
    async (targetId: string) => {
      const accepted = await liveSession.acceptRevision(targetId)
      if (!accepted) {
        message.warning(t('writing.docx.review.acceptFailed', '接受修订失败'))
      }
    },
    [liveSession, message, t]
  )

  const handleRejectTarget = useCallback(
    async (targetId: string) => {
      const rejected = await liveSession.rejectRevision(targetId)
      if (!rejected) {
        message.warning(t('writing.docx.review.rejectFailed', '拒绝修订失败'))
      }
    },
    [liveSession, message, t]
  )

  const handleAcceptAllTargets = useCallback(async () => {
    const accepted = await liveSession.acceptAllRevisions()
    if (!accepted) {
      message.warning(t('writing.docx.review.acceptFailed', '接受修订失败'))
    }
  }, [liveSession, message, t])

  const handleRejectAllTargets = useCallback(async () => {
    const rejected = await liveSession.rejectAllRevisions()
    if (!rejected) {
      message.warning(t('writing.docx.review.rejectFailed', '拒绝修订失败'))
    }
  }, [liveSession, message, t])

  useEffect(() => {
    specialCommentActionHandlerRef.current = (data) => {
      const target = findDocxTargetForSpecialCommentAction(reviewTargetsRef.current, data)
      if (!target) {
        logger.warn('Ignored DOCX special comment action without matching target', {
          action: String(data?.action || ''),
          commentId: String(data?.commentId || ''),
          filePath,
          runtimeSelectionId: String(data?.runtimeSelectionId || data?.selectionAnchorId || ''),
          targetId: String(data?.targetId || '')
        })
        return
      }
      activeTargetIdRef.current = target.id
      setActiveTargetId(target.id)
      if (data?.action === 'reduce') {
        void liveSession.refreshTargetAnchor(target.id).then((refreshedTarget) => {
          const nextTarget = refreshedTarget || target
          openRewriteDialogForTargets(
            [nextTarget],
            isDocxReduceKind(nextTarget.kind) ? nextTarget.kind : 'plagiarism',
            'rewrite',
            {
              selectedKinds: reduceKindsForDocxTarget(nextTarget)
            }
          )
        })
      } else if (data?.action === 'polish') {
        void liveSession.refreshTargetAnchor(target.id).then((refreshedTarget) => {
          openRewriteDialogForTargets([refreshedTarget || target], 'polish', 'polish')
        })
      } else if (data?.action === 'ignore') {
        void liveSession.clearTargetAnnotation(target.id).then((success) => {
          if (!success) {
            message.warning(t('writing.docx.review.ignoreFailed', '忽略标注失败'))
          }
        })
      } else if (data?.action === 'accept') {
        void handleAcceptTarget(target.id)
      } else if (data?.action === 'reject') {
        void handleRejectTarget(target.id)
      }
    }
    return () => {
      specialCommentActionHandlerRef.current = null
    }
  }, [filePath, handleAcceptTarget, handleRejectTarget, message, liveSession, openRewriteDialogForTargets, t])

  const handleRetryTarget = useCallback(
    async (target: WritingDocxReviewTarget) => {
      const notes = retryNotes.trim()
      if (!notes) {
        message.warning(t('writing.docx.review.retryNeedsNotes', '请填写再修改意见'))
        return
      }
      const updated = await liveSession.retryTarget(target.id, notes)
      if (updated) {
        setRetryingTarget(null)
        setRetryNotes('')
        queueAiAction(updated.kind, [updated], notes, updated.kind === 'polish' ? 'polish' : 'rewrite', {
          intensity: 'medium',
          selectedKinds: uniqueDocxReduceKinds([updated.kind])
        })
      }
    },
    [message, queueAiAction, retryNotes, liveSession, t]
  )

  const renderError = (text: string) => (
    <DocxError>
      <DocxErrorPanel>
        <Empty
          description={
            <DocxErrorDescription>
              <strong>{t('writing.docx.loading.errorTitle', 'DOCX 打开失败')}</strong>
              <span>{text}</span>
            </DocxErrorDescription>
          }
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      </DocxErrorPanel>
    </DocxError>
  )

  const renderLoading = () => (
    <DocxLoading>
      <DocxLoadingPanel>
        <DocxLoadingIcon>
          <SpinnerGap size={18} weight="bold" />
        </DocxLoadingIcon>
        <DocxLoadingTitle>{t('writing.docx.loading.readyTitle', '正在准备 DOCX 工作台')}</DocxLoadingTitle>
        <DocxLoadingDescription>
          {t('writing.docx.loading.description', '正在加载 DOCX 工作台。')}
        </DocxLoadingDescription>
        <DocxLoadingMeta>
          <span>{fileName}</span>
          {documentSizeLabel ? <span>{documentSizeLabel}</span> : null}
        </DocxLoadingMeta>
      </DocxLoadingPanel>
    </DocxLoading>
  )

  const renderCrashRecovery = () => (
    <DocxError>
      <DocxErrorPanel>
        <Empty
          description={
            <DocxErrorDescription>
              <strong>{t('writing.docx.crash.title', 'DOCX 工作台已停止响应')}</strong>
              <span>
                {loadError || t('writing.docx.crash.description', 'DOCX 编辑器遇到错误，主界面仍可继续使用。')}
              </span>
              <DocxRecoveryActions>
                <Button type="primary" icon={<WarningCircle size={14} />} onClick={() => void loadFromDisk()}>
                  {t('writing.docx.crash.reload', '重新加载')}
                </Button>
                <Button icon={<ArrowSquareOut size={14} />} onClick={() => void handleOpenWithSystemApp()}>
                  {t('writing.docx.large.openExternal', '用系统默认应用打开')}
                </Button>
                <Button icon={<FolderOpen size={14} />} onClick={() => void handleShowInFolder()}>
                  {t('writing.docx.large.showInFolder', '在文件管理器中显示')}
                </Button>
              </DocxRecoveryActions>
            </DocxErrorDescription>
          }
          image={Empty.PRESENTED_IMAGE_SIMPLE}
        />
      </DocxErrorPanel>
    </DocxError>
  )

  return (
    <WorkbenchRoot>
      <Toolbar>
        <ToolbarGroup>
          <Tooltip title={t('writing.docx.save', '保存')}>
            <Button
              type="text"
              size="small"
              icon={<FloppyDisk size={15} />}
              disabled={docxActionsDisabled}
              loading={saving}
              onClick={() => void handleSave()}
            />
          </Tooltip>
          {saving || dirtyIndicator ? (
            <DocxSaveState $saving={saving}>
              {saving ? <SpinnerGap size={12} /> : null}
              <span>{saving ? t('writing.docx.saving', '正在保存...') : t('writing.docx.unsavedShort', '未保存')}</span>
            </DocxSaveState>
          ) : null}
        </ToolbarGroup>
        {aiEnabled ? (
          <ToolbarGroup>
            <Button
              type="text"
              size="small"
              icon={<MagicWand size={15} />}
              disabled={docxActionsDisabled || chatBusy}
              onClick={() => void handleFullPolish()}>
              {t('writing.docx.ai.fullPolish', '全文润色')}
            </Button>
            <Button
              type="text"
              size="small"
              disabled={docxActionsDisabled || chatBusy || !activeTarget}
              onClick={handleReduceCurrent}>
              {t('writing.docx.review.reduceCurrent', '降低当前')}
            </Button>
            <Button
              type="text"
              size="small"
              disabled={docxActionsDisabled || chatBusy || !actionableReduceTargets.length}
              onClick={handleRewriteAll}>
              <ReduceAllLabel>
                <span>{t('writing.docx.review.reduceAll', '降低全部')}</span>
                <ReduceAllCounts aria-label={t('writing.docx.review.reduceAllCounts', '重复率数量 / AI 率数量')}>
                  <ReduceAllCount $kind="plagiarism">{actionableReduceCounts.plagiarism}</ReduceAllCount>
                  <span>/</span>
                  <ReduceAllCount $kind="ai_rate">{actionableReduceCounts.aiRate}</ReduceAllCount>
                </ReduceAllCounts>
              </ReduceAllLabel>
            </Button>
            <Dropdown
              disabled={docxActionsDisabled || chatBusy}
              trigger={['click']}
              menu={{ items: importReportItems }}>
              <Tooltip title={t('writing.docx.importReport', '查AI率/降AI率、重复率')}>
                <Button
                  type="text"
                  size="small"
                  icon={<FileArrowUp size={15} />}
                  disabled={docxActionsDisabled || chatBusy}
                  loading={importingReport}>
                  {t('writing.docx.importReport', '查AI率/降AI率、重复率')}
                </Button>
              </Tooltip>
            </Dropdown>
          </ToolbarGroup>
        ) : null}
        <ToolbarGroup>
          <Button
            type="text"
            size="small"
            disabled={docxActionsDisabled || chatBusy}
            onClick={() => void selectTargetByDirection(-1)}>
            {t('writing.docx.review.previous', '上一条')}
          </Button>
          <Button
            type="text"
            size="small"
            disabled={docxActionsDisabled || chatBusy}
            onClick={() => void selectTargetByDirection(1)}>
            {t('writing.docx.review.next', '下一条')}
          </Button>
          <Button
            type="text"
            size="small"
            disabled={docxActionsDisabled || chatBusy || !pendingProposalCount}
            onClick={() => void handleAcceptAllTargets()}>
            {t('writing.docx.review.acceptAll', '接受全部')}
            {pendingProposalCount ? ` (${pendingProposalCount})` : null}
          </Button>
          <Button
            type="text"
            size="small"
            disabled={docxActionsDisabled || chatBusy || !pendingProposalCount}
            onClick={() => void handleRejectAllTargets()}>
            {t('writing.docx.review.rejectAll', '拒绝全部')}
            {pendingProposalCount ? ` (${pendingProposalCount})` : null}
          </Button>
        </ToolbarGroup>
      </Toolbar>

      <EditorShell>
        <DocCanvas>
          {loadStage === 'crashed' ? (
            renderCrashRecovery()
          ) : loadError ? (
            renderError(loadError)
          ) : bytes ? (
            <>
              {loadStage !== 'ready' ? renderLoading() : null}
              <DocxEditorErrorBoundary
                resetKey={editorGeneration}
                onCrash={(error) => {
                  setLoadError(error.message)
                  setLoadStage('crashed')
                }}>
                <DocxEditor
                  key={editorGeneration}
                  ref={editorRef}
                  className={loadStage === 'ready' ? 'docx-workbench-editor is-visible' : 'docx-workbench-editor'}
                  engine={docxEngineAdapter}
                  bytes={bytes}
                  author={editorAuthor}
                  active={active}
                  aiActions={aiEnabled}
                  handleSpecialActions={false}
                  onEvent={handleEditorEvent}
                  onSave={writeBytes}
                  onForceUnlock={transactionLock ? handleForceUnlock : undefined}
                  onReload={() => void loadFromDisk()}
                  onOpenExternally={() => void handleOpenWithSystemApp()}
                />
              </DocxEditorErrorBoundary>
              {importingReport ? (
                <DocxImportOverlay role="status" aria-live="polite">
                  <DocxImportPanel>
                    <DocxImportIcon>
                      <SpinnerGap size={18} />
                    </DocxImportIcon>
                    <div>
                      <DocxImportTitle>{t('writing.docx.reportImporting.title', '正在导入检测报告')}</DocxImportTitle>
                      <DocxImportDescription>{getReportImportStageText(t, reportImportStage)}</DocxImportDescription>
                    </div>
                  </DocxImportPanel>
                </DocxImportOverlay>
              ) : null}
            </>
          ) : (
            renderLoading()
          )}
        </DocCanvas>
      </EditorShell>
      {retryingTarget ? (
        <RetryDock>
          <RetryDockTitle>{t('writing.docx.review.retryTitle', '再修改')}</RetryDockTitle>
          <RetryDockPreview>{compactText(retryingTarget.text || retryingTarget.sourceExcerpt, 160)}</RetryDockPreview>
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 4 }}
            value={retryNotes}
            placeholder={t('writing.docx.review.retryPlaceholder', '请输入希望 AI 继续调整的意见')}
            onChange={(event) => setRetryNotes(event.target.value)}
          />
          <RetryDockActions>
            <Button size="small" onClick={() => setRetryingTarget(null)}>
              {t('common.cancel', '取消')}
            </Button>
            <Button size="small" type="primary" onClick={() => void handleRetryTarget(retryingTarget)}>
              {t('writing.docx.review.retrySubmit', '发送再修改')}
            </Button>
          </RetryDockActions>
        </RetryDock>
      ) : null}
      <Modal
        open={rewriteDialog.open}
        title={rewriteDialog.title || t('writing.docx.rewriteDialog.title', '处理 DOCX 标注')}
        okText={t('writing.docx.rewriteDialog.submit', '发送给 AI')}
        cancelText={t('common.cancel', '取消')}
        width={640}
        onCancel={() => {
          liveSession.discardRuntimeTargets(
            rewriteDialog.targets
              .filter((target) => target.metadata?.source === 'context-menu' && target.status === 'rewriting')
              .map((target) => target.id)
          )
          setRewriteDialog((current) => ({ ...current, open: false }))
        }}
        onOk={handleConfirmRewriteDialog}>
        <RewriteDialogBody>
          <RewriteDialogMeta>
            <span>{formatDocxReviewKind(rewriteDialog.kind)}</span>
            <span>
              {t('writing.docx.rewriteDialog.targetCount', '{{count}} 条标注', {
                count: rewriteDialog.targets.length
              })}
            </span>
            {rewriteDialog.targets.length > DOCX_TARGET_PAGE_LIMIT ? (
              <span>
                {t('writing.docx.rewriteDialog.batchLimit', '本次先发送前 {{count}} 条', {
                  count: DOCX_TARGET_PAGE_LIMIT
                })}
              </span>
            ) : null}
          </RewriteDialogMeta>
          {rewriteDialog.mode === 'rewrite' ? (
            <>
              <RewriteSection>
                <RewriteSectionLabel>{t('writing.docx.rewriteDialog.intensity', '处理程度')}</RewriteSectionLabel>
                <RewriteOptionGrid>
                  {[
                    {
                      desc: t('writing.docx.rewriteDialog.intensityLightDesc', '微调措辞'),
                      label: t('writing.docx.rewriteDialog.intensityLight', '轻度'),
                      value: 'light' as const
                    },
                    {
                      desc: t('writing.docx.rewriteDialog.intensityMediumDesc', '句式重组'),
                      label: t('writing.docx.rewriteDialog.intensityMedium', '中度'),
                      value: 'medium' as const
                    },
                    {
                      desc: t('writing.docx.rewriteDialog.intensityDeepDesc', '深度改写'),
                      label: t('writing.docx.rewriteDialog.intensityDeep', '重度'),
                      value: 'deep' as const
                    }
                  ].map((item) => (
                    <RewriteOptionButton
                      key={item.value}
                      type="button"
                      $active={rewriteDialog.intensity === item.value}
                      onClick={() =>
                        setRewriteDialog((current) => ({
                          ...current,
                          intensity: item.value
                        }))
                      }>
                      <span>{item.label}</span>
                      <small>{item.desc}</small>
                    </RewriteOptionButton>
                  ))}
                </RewriteOptionGrid>
              </RewriteSection>
              <RewriteSection>
                <RewriteSectionLabel>
                  {t('writing.docx.rewriteDialog.targetKinds', '处理目标（可多选）')}
                </RewriteSectionLabel>
                <RewriteToggleGrid>
                  {[
                    { label: t('writing.docx.rewriteDialog.reduceAi', '降 AI 率'), value: 'ai_rate' as const },
                    {
                      label: t('writing.docx.rewriteDialog.reducePlagiarism', '降重复率'),
                      value: 'plagiarism' as const
                    }
                  ].map((item) => (
                    <RewriteToggleButton
                      key={item.value}
                      type="button"
                      $active={rewriteDialog.selectedKinds.includes(item.value)}
                      onClick={() =>
                        setRewriteDialog((current) => {
                          const exists = current.selectedKinds.includes(item.value)
                          const selectedKinds = exists
                            ? current.selectedKinds.filter((kind) => kind !== item.value)
                            : [...current.selectedKinds, item.value]
                          return {
                            ...current,
                            kind: selectedKinds[0] || current.kind,
                            selectedKinds
                          }
                        })
                      }>
                      <CheckCircle
                        size={14}
                        weight={rewriteDialog.selectedKinds.includes(item.value) ? 'fill' : 'regular'}
                      />
                      <span>{item.label}</span>
                    </RewriteToggleButton>
                  ))}
                </RewriteToggleGrid>
              </RewriteSection>
            </>
          ) : null}
          <RewriteDialogTargets>
            {rewriteDialog.targets.slice(0, DOCX_TARGET_PAGE_LIMIT).map((target) => (
              <RewriteDialogTarget key={target.id}>
                <strong>{compactText(getDocxTargetPreview(target), 180)}</strong>
                <RewriteDialogTargetMeta>
                  {typeof target.score === 'number' ? <span>{Math.round(target.score)}%</span> : null}
                  {target.riskLevel ? <span>{target.riskLevel}</span> : null}
                  {target.sourcePath ? <span>{getFileName(target.sourcePath)}</span> : null}
                </RewriteDialogTargetMeta>
              </RewriteDialogTarget>
            ))}
          </RewriteDialogTargets>
          <Input.TextArea
            autoSize={{ minRows: 3, maxRows: 5 }}
            value={rewriteDialog.notes}
            placeholder={t(
              'writing.docx.rewriteDialog.placeholder',
              '可补充处理要求，例如保留术语、降低重复但不改变事实。'
            )}
            onChange={(event) =>
              setRewriteDialog((current) => ({
                ...current,
                notes: event.target.value
              }))
            }
          />
          <RewriteDialogHint>
            {t(
              'writing.docx.rewriteDialog.hint',
              'AI 生成的候选会以修订（删除线 + 新增文字）和“候选预览”卡片写入文档，需要你在卡片上采纳或放弃。'
            )}
          </RewriteDialogHint>
        </RewriteDialogBody>
      </Modal>
    </WorkbenchRoot>
  )
}

const WorkbenchRoot = styled.div`position:relative;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--color-background);`
const Toolbar = styled.div`display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 8px;min-height:38px;padding:4px 8px;border-bottom:1px solid var(--color-border);background:var(--color-background-soft);`
const ToolbarGroup = styled(Space).attrs({ size: 4, wrap: true })`
  .ant-btn{font-size:12px;}
`
const ReduceAllLabel = styled.span`display:inline-flex;align-items:center;gap:4px;line-height:1;`
const AiRateReportMenuLabel = styled.span`color:#c2410c;font-weight:700;`
const ReduceAllCounts = styled.span`display:inline-flex;align-items:center;gap:3px;font-variant-numeric:tabular-nums;
  &::before{content:'(';color:var(--color-text-3);}
  &::after{content:')';color:var(--color-text-3);}
`
const ReduceAllCount = styled.span<{
  $kind: DocxReduceKind
}>`display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:17px;padding:0 4px;border:1px solid ${({ $kind }) => getReviewKindColors($kind).border};border-radius:4px;background:${({ $kind }) => getReviewKindColors($kind).background};color:${({ $kind }) => getReviewKindColors($kind).text};font-size:11px;font-weight:700;`
const DocxSaveState = styled.span<{
  $saving: boolean
}>`display:inline-flex;flex-shrink:0;align-items:center;gap:4px;height:22px;padding:0 6px;white-space:nowrap;border:1px solid ${({ $saving }) => ($saving ? '#bfdbfe' : '#fed7aa')};border-radius:6px;background:${({ $saving }) => ($saving ? '#eff6ff' : '#fff7ed')};color:${({ $saving }) => ($saving ? '#1d4ed8' : '#c2410c')};font-size:11px;font-weight:600;line-height:1;
  svg{animation:${({ $saving }) => ($saving ? 'docx-save-spin .85s linear infinite' : 'none')};transform-origin:center;}
  @keyframes docx-save-spin{to{transform:rotate(360deg);}}
`
const EditorShell = styled.div`display:grid;grid-template-columns:minmax(0, 1fr);flex:1;min-height:0;`
const DocCanvas = styled.div`position:relative;min-width:0;min-height:0;overflow:hidden;
  .docx-workbench-editor{position:absolute;inset:0;width:100%;height:100%;visibility:hidden;}
  .docx-workbench-editor.is-visible{visibility:visible;}
`
const DocxImportOverlay = styled.div<{
  $interactive?: boolean
}>`position:absolute;inset:0;z-index:5;display:flex;align-items:flex-start;justify-content:center;padding-top:18px;pointer-events:${({ $interactive }) => ($interactive ? 'auto' : 'none')};background:linear-gradient(180deg, rgba(255,255,255,.72), rgba(255,255,255,0) 118px);`
const DocxImportPanel = styled.div`display:flex;align-items:center;gap:10px;max-width:min(560px, calc(100% - 32px));border:1px solid #bfdbfe;border-radius:8px;padding:10px 12px;background:#eff6ff;color:#1e3a8a;box-shadow:0 14px 34px rgba(15,23,42,.18);
  > div:nth-child(2){min-width:0;flex:1;}
  .ant-btn{flex:0 0 auto;}
`
const DocxImportIcon = styled.div`display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;background:#dbeafe;color:#2563eb;
  svg{animation:docx-import-spin .85s linear infinite;transform-origin:center;}
  @keyframes docx-import-spin{to{transform:rotate(360deg);}}
`
const DocxImportTitle = styled.div`font-size:12px;font-weight:700;`
const DocxImportDescription = styled.div`margin-top:2px;font-size:11px;line-height:1.45;color:#1d4ed8;`
const DocxRecoveryActions = styled.div`display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;`
const DocxLoading = styled.div`display:flex;align-items:center;justify-content:center;height:100%;padding:24px;`
const DocxLoadingPanel = styled.div`width:min(440px,100%);border:1px solid var(--color-border);border-radius:8px;padding:18px;background:var(--color-background-soft);`
const DocxLoadingIcon = styled.div`display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border:1px solid var(--color-border);border-radius:6px;color:var(--color-primary);
  svg{animation:docx-loading-spin .85s linear infinite;transform-origin:center;}
  @keyframes docx-loading-spin{to{transform:rotate(360deg);}}
`
const DocxLoadingTitle = styled.div`margin-top:12px;font-size:14px;font-weight:600;`
const DocxLoadingDescription = styled.div`margin-top:6px;font-size:12px;line-height:1.6;`
const DocxLoadingMeta = styled.div`display:flex;flex-wrap:wrap;gap:6px;margin-top:12px;`
const DocxError = styled.div`display:flex;align-items:center;justify-content:center;height:100%;`
const DocxErrorPanel = styled.div`max-width:min(520px, calc(100% - 32px));`
const DocxErrorDescription = styled.div`display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:1.55;`
const RetryDock = styled.div`position:absolute;right:16px;bottom:16px;width:min(360px, calc(100% - 32px));z-index:5;border:1px solid var(--color-border);border-radius:8px;padding:10px;background:var(--color-background);box-shadow:0 14px 34px rgba(15,23,42,.16);`
const RetryDockTitle = styled.div`font-size:12px;font-weight:600;`
const RetryDockPreview = styled.div`margin:6px 0 8px;font-size:11px;line-height:1.45;color:var(--color-text-3);`
const RetryDockActions = styled.div`display:flex;justify-content:flex-end;gap:6px;margin-top:8px;`
const RewriteDialogBody = styled.div`display:flex;flex-direction:column;gap:10px;`
const RewriteDialogMeta = styled.div`display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text-2);
  span{border:1px solid var(--color-border);border-radius:4px;padding:2px 6px;background:var(--color-background-soft);}
`
const RewriteSection = styled.div`display:flex;flex-direction:column;gap:7px;`
const RewriteSectionLabel = styled.div`font-size:12px;font-weight:600;color:var(--color-text-2);`
const RewriteOptionGrid = styled.div`display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;`
const RewriteOptionButton = styled.button<{
  $active: boolean
}>`border:1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};border-radius:7px;padding:8px;background:${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 9%, var(--color-background))' : 'var(--color-background-soft)')};color:var(--color-text);text-align:left;cursor:pointer;transition:border-color .15s ease, background .15s ease, box-shadow .15s ease;
  span{display:block;font-size:13px;font-weight:700;}
  small{display:block;margin-top:3px;font-size:11px;color:var(--color-text-3);}
  &:hover{border-color:color-mix(in srgb, var(--color-primary) 45%, var(--color-border));}
`
const RewriteToggleGrid = styled.div`display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;`
const RewriteToggleButton = styled.button<{
  $active: boolean
}>`display:flex;align-items:center;gap:7px;border:1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};border-radius:7px;padding:8px;background:${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 9%, var(--color-background))' : 'var(--color-background-soft)')};color:${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text)')};font-size:12px;font-weight:600;cursor:pointer;transition:border-color .15s ease, background .15s ease;
  &:hover{border-color:color-mix(in srgb, var(--color-primary) 45%, var(--color-border));}
`
const RewriteDialogTargets = styled.div`display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto;`
const RewriteDialogTarget = styled.div`border:1px solid var(--color-border);border-radius:6px;padding:8px;background:var(--color-background-soft);
  strong{display:block;font-size:12px;line-height:1.45;}
`
const RewriteDialogTargetMeta = styled.div`display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;
  span{border:1px solid var(--color-border);border-radius:4px;padding:1px 5px;background:var(--color-background);font-size:11px;color:var(--color-text-3);}
`
const RewriteDialogHint = styled.div`font-size:11px;line-height:1.5;color:var(--color-text-3);`

export default WordDocxWorkbench
