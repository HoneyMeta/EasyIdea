import { loggerService } from '@logger'
import {
  ArrowLeft,
  Database,
  DownloadSimple,
  Image as ImageIcon,
  Info,
  Sparkle,
  UploadSimple
} from '@phosphor-icons/react'
import { db } from '@renderer/databases'
import { useLatestCallback } from '@renderer/hooks/useLatestCallback'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import BillingService from '@renderer/services/BillingService'
import { CrossModuleService } from '@renderer/services/CrossModuleService'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import {
  type DataHubCanvasXmlChangedEvent,
  type DataHubItemChangedEvent,
  EVENT_NAMES,
  EventEmitter
} from '@renderer/services/EventService'
import { getDatahubEditorTourSteps } from '@renderer/services/tour'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setImageModeEnabled } from '@renderer/store/datahubAi'
import type { DatahubCitation, DatahubItem } from '@renderer/types/easyidea'
import { removeSpecialCharactersForFileName } from '@renderer/utils/file'
import { Alert, App, Button, Empty, Segmented, Space, Spin, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DrawIoEmbed, type DrawIoEmbedRef, type EventExport } from 'react-drawio'
import { useTranslation } from 'react-i18next'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import type { ChatMode } from '../plan-mode/planTypes'
import ModuleChatPanel, { MODULE_CHAT_COLLAPSED_WIDTH, type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import {
  buildDatahubAnnotatedEditPrompt,
  buildDatahubCanvasConvertPrompt,
  buildDatahubCanvasSyncPrompt,
  DATAHUB_FIGURE_RECREATE_SKILL
} from './datahubCanvasConvert'
import { prepareImageDataUrlForChat } from './datahubChatImage'
import { decodeDataUrlToBytes, isValidPngBytes } from './datahubImageExport'
import {
  buildDatahubImageSettingsPrompt,
  DATAHUB_IMAGE_WORKFLOW_SKILL,
  filePathToDataUrl,
  toRenderableFileUrl
} from './datahubImageMode'
import DataHubImageModeToggle from './DataHubImageModeToggle'
import {
  getDatahubCurrentVersion,
  isDatahubCanvasStale,
  isDatahubImmutableVersionPath,
  parseDatahubImageVersions
} from './datahubImageVersions'
import DataHubItemInfoDrawer from './DataHubItemInfoDrawer'
import { buildDatahubStructuredCanvasPrompt } from './datahubStructuredMode'
import { getDataHubReturnTabId, withDataHubReturnTab } from './datahubTabs'
import DataHubVersionStrip from './DataHubVersionStrip'
import { resolveDrawioBaseUrl, resolveDrawioLanguage } from './drawio/drawioBaseUrl'
import { prepareDiagramForCanvas } from './drawio/drawioEditorUtils'
import { EMPTY_DRAWIO_XML, ensureMxFile, extractSvgFromExport, isRealDiagram } from './drawio/drawioUtils'
import ImageAnnotateCanvas, { type ImageAnnotateResult } from './ImageAnnotateCanvas'
import { defaultPlotlyManifest, normalizePlotlyManifest, type PlotlyChartManifestEntry } from './plotly/plotlyUtils'

const logger = loggerService.withContext('DataHubEditorPage')
const CANVAS_DEFAULT_SIZE = '66%'
const CANVAS_MIN_SIZE = '45%'
const SIDEBAR_DEFAULT_PERCENTAGE = 34
const SIDEBAR_DEFAULT_SIZE = `${SIDEBAR_DEFAULT_PERCENTAGE}%`
const SIDEBAR_MIN_SIZE = '26%'
const SIDEBAR_COLLAPSED_SIZE = `${MODULE_CHAT_COLLAPSED_WIDTH}px`
const CANVAS_PANEL_ID = 'datahub-editor-canvas'
const SIDEBAR_PANEL_ID = 'datahub-editor-sidebar'
const DRAWIO_AUTOSAVE_DEBOUNCE_MS = 1000
const DRAWIO_IFRAME_MIN_REVEAL_DELAY_MS = 500
const DRAWIO_IFRAME_FALLBACK_REVEAL_DELAY_MS = 2200
const DRAWIO_IFRAME_REVEAL_POLL_MS = 120
const DRAWIO_IFRAME_REVEAL_MAX_WAIT_MS = 20_000
const DRAWIO_WELCOME_TEXT_MARKERS = [
  'Flowchart Maker and Online Diagram Software',
  'Please ensure JavaScript is enabled'
]
const DRAWIO_EMBED_CONFIGURATION = {
  css: `
    a[href*="github.com"],
    [title*="GitHub"],
    [aria-label*="GitHub"],
    [data-testid*="github"] {
      display: none !important;
    }
  `
}

function scheduleEditorSurfaceRefresh(delay = 60) {
  window.setTimeout(() => {
    const refreshTarget = (document.getElementById('root') as HTMLElement | null) ?? document.body
    const previousDisplay = refreshTarget.style.display

    refreshTarget.style.display = 'none'
    void refreshTarget.offsetHeight
    refreshTarget.style.display = previousDisplay

    document.body.getBoundingClientRect()
    window.dispatchEvent(new Event('resize'))
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'))
    })
  }, delay)
}

function getDrawioWelcomeScreenVisible(container: HTMLDivElement | null): boolean | undefined {
  const iframe = container?.querySelector<HTMLIFrameElement>('iframe.diagrams-iframe')
  if (!iframe) return undefined

  try {
    const text = iframe.contentDocument?.body?.innerText || ''
    if (!text.trim()) return undefined
    return DRAWIO_WELCOME_TEXT_MARKERS.some((marker) => text.includes(marker))
  } catch {
    return undefined
  }
}

// Raw Chinese label for AI prompt context only (not user-facing UI).
function getTypeLabel(type: DatahubItem['type']) {
  switch (type) {
    case 'table':
      return '表格'
    case 'figure':
      return '示意图'
    default:
      return '图表'
  }
}

function getTypeLabelKey(type: DatahubItem['type']) {
  switch (type) {
    case 'table':
      return 'datahub.typeLabel.table'
    case 'figure':
      return 'datahub.typeLabel.figure'
    default:
      return 'datahub.typeLabel.chart'
  }
}

function resolveLocalFilePath(pathOrUrl?: string) {
  const value = String(pathOrUrl || '').trim()
  if (!value) return ''
  if (!/^file:\/\//i.test(value)) return value

  const url = new URL(value)
  const decodedPath = decodeURIComponent(url.pathname || '')
  if (/^\/[A-Za-z]:\//.test(decodedPath)) {
    return decodedPath.slice(1)
  }
  return decodedPath || value
}

function getFileExtension(pathOrUrl: string) {
  const normalized = String(pathOrUrl || '')
    .split(/[?#]/)[0]
    .replace(/\\/g, '/')
  const match = normalized.match(/\.([A-Za-z0-9]+)$/)
  return match?.[1]?.toLowerCase() || 'png'
}

function getSafeExportName(name?: string) {
  return (
    removeSpecialCharactersForFileName(String(name || 'datahub-image').trim()).replace(/\s+/g, '_') || 'datahub-image'
  )
}

const DataHubEditorPage: FC = () => {
  const { id, itemId } = useParams<{ id: string; itemId: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const { project } = useProject(id)
  const { t, i18n } = useTranslation()
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const imageModeSettings = useAppSelector((state) => state.datahubAi.imageModeSettings)
  const imageModel = useAppSelector((state) => state.llm.imageModel)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const isImageModelReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const isManagedImageModel = EasyIdeaAiService.isManagedImageModel(imageModel)
  const canUseImageMode = isImageModelReady && (!isManagedImageModel || isLoggedIn)
  const effectiveImageModeEnabled = imageModeEnabled && canUseImageMode
  const { message, modal } = App.useApp()

  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [previewGenerating, setPreviewGenerating] = useState(false)
  const [drawioReady, setDrawioReadyState] = useState(false)
  const drawioReadyRef = useRef(false)
  const setDrawioReady = useCallback((value: boolean) => {
    drawioReadyRef.current = value
    setDrawioReadyState(value)
  }, [])
  const [editorFrameLoading, setEditorFrameLoading] = useState(true)
  const [initialXml, setInitialXml] = useState<string | undefined>(undefined)
  const [item, setItem] = useState<DatahubItem | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [itemType, setItemType] = useState<'chart' | 'table' | 'figure'>('chart')
  const [citations, setCitations] = useState<DatahubCitation[]>([])
  const [dataFilePaths, setDataFilePaths] = useState<string[]>([])
  const [previewSvgPath, setPreviewSvgPath] = useState('')
  const [renderedImagePath, setRenderedImagePath] = useState('')
  const [legacySourceHtmlPath, setLegacySourceHtmlPath] = useState('')
  const [plotlyCharts, setPlotlyCharts] = useState<PlotlyChartManifestEntry[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const [chatCollapsed, setChatCollapsed] = useState(false)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const [statusText, setStatusText] = useState(() => t('datahub.editor.statusReady'))
  const [infoDrawerOpen, setInfoDrawerOpen] = useState(false)
  const [infoSaving, setInfoSaving] = useState(false)
  const [annotateSending, setAnnotateSending] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [archivingVersion, setArchivingVersion] = useState(false)
  const [canvasEditedAt, setCanvasEditedAt] = useState('')
  const chatPanelRef = useRef<ModuleChatPanelHandle | null>(null)
  const initialModeAppliedRef = useRef('')
  // 磁盘 XML 校验失败时画布只加载空内容兜底：此时必须禁止 autosave，
  // 否则空画布会写回磁盘覆盖原文件，造成真实数据丢失。AI replace/成功加载后解除。
  const diagramLoadFailedRef = useRef(false)
  const aiCanvasUpdateAtRef = useRef(0)
  const lastAiFitAtRef = useRef(0)
  const drawioRef = useRef<DrawIoEmbedRef | null>(null)
  const drawioWrapRef = useRef<HTMLDivElement | null>(null)
  const pendingExportsRef = useRef(
    new Map<
      string,
      {
        format: 'svg' | 'png'
        resolve: (event: EventExport) => void
        reject: (reason?: unknown) => void
        timer: number
      }
    >()
  )
  const loadedXmlRef = useRef('')
  const diagramXmlRef = useRef(EMPTY_DRAWIO_XML)
  const autosaveTimerRef = useRef<number | null>(null)
  const autosaveSavingRef = useRef(false)
  const autosavePendingXmlRef = useRef('')
  const autosaveLastSavedXmlRef = useRef(EMPTY_DRAWIO_XML)
  const autosavePersistedPathRef = useRef('')
  const autosavePathSyncPendingRef = useRef(false)
  const drawioRevealTimerRef = useRef<number | null>(null)
  const isMountedRef = useRef(true)
  const drawioBaseUrl = useMemo(() => resolveDrawioBaseUrl(), [])
  // iframe 常驻，语言参数只在加载时生效；切换应用语言后下次进入编辑页生效
  const drawioLanguage = useMemo(() => resolveDrawioLanguage(i18n.language), [i18n.language])

  useTour({
    tourId: 'datahub-editor',
    steps: getDatahubEditorTourSteps(t),
    autoStart: true,
    delay: 1500
  })

  const chatSessionScopeKey = useMemo(() => `datahub-item:${itemId || 'unknown'}`, [itemId])
  const chatSessionScopeLabel = useMemo(
    () => t('datahub.editor.chatScopeLabel', { name: name || itemId || t('datahub.editor.unnamedChart') }),
    [itemId, name, t]
  )
  const returnTabId = useMemo(() => getDataHubReturnTabId(location.search), [location.search])
  const imageWorkflowSkills = useMemo(() => [DATAHUB_IMAGE_WORKFLOW_SKILL], [])
  const imagePreferencesPrompt = useMemo(() => buildDatahubImageSettingsPrompt(imageModeSettings), [imageModeSettings])
  const imageModeContextPrompt = useMemo(() => {
    if (!effectiveImageModeEnabled) return ''
    const normalizedItemId = String(itemId || '').trim()
    const lines = [
      '## 当前 DataHub 条目',
      normalizedItemId ? `- itemId: ${normalizedItemId}` : '',
      `- name: ${name || '未命名图表'}`,
      `- type: ${itemType}（${getTypeLabel(itemType)}）`,
      description ? `- description: ${description}` : '',
      '',
      '## 资源读取规则',
      normalizedItemId
        ? `- 如需当前图像、预览 SVG、draw.io XML、Plotly spec、final.png 或用户替换图路径，必须先调用 easyidea-domain_datahub_get_item，参数为 {"itemId":"${normalizedItemId}"}。`
        : '- 当前没有明确 itemId；如果用户要求改已有图，请先问清楚要修改哪个 DataHub 条目。',
      '- datahub_get_item 会返回 renderedImagePath、userReplacedImagePath、previewSvgPath、diagramXmlPath、sourceHtmlPath、dataFilePaths、resourcePaths、renderedAsset、replacementAsset、previewAsset、editableAsset、preferredReportAsset。',
      '- 不要猜测图片路径；拿到 item 详情后按下方 AI 生图执行规则选择 datahub_image_generate、datahub_image_edit、datahub_update_item、datahub_render_svg_png 或先追问。',
      '',
      '## AI 生图设置',
      imagePreferencesPrompt
    ].filter(Boolean)
    return lines.join('\n')
  }, [description, effectiveImageModeEnabled, imagePreferencesPrompt, itemId, itemType, name])
  const structuredCanvasContextPrompt = useMemo(
    () =>
      buildDatahubStructuredCanvasPrompt({
        itemId,
        name,
        itemType,
        itemTypeLabel: getTypeLabel(itemType),
        description,
        projectDataPath: project?.dataPath,
        diagramXmlPath: item?.diagramXmlPath
      }),
    [description, item?.diagramXmlPath, itemId, itemType, name, project?.dataPath]
  )
  const moduleContextPromptBuilder = useCallback(
    () => (effectiveImageModeEnabled ? imageModeContextPrompt : structuredCanvasContextPrompt),
    [effectiveImageModeEnabled, imageModeContextPrompt, structuredCanvasContextPrompt]
  )
  const currentImagePath = useMemo(
    () => item?.userReplacedImagePath || renderedImagePath || item?.renderedImagePath || previewSvgPath || '',
    [item?.renderedImagePath, item?.userReplacedImagePath, previewSvgPath, renderedImagePath]
  )
  const currentImageUrl = useMemo(
    () => toRenderableFileUrl(currentImagePath, item?.updatedAt),
    [currentImagePath, item?.updatedAt]
  )
  const imageVersions = useMemo(() => parseDatahubImageVersions(item?.imageVersionsJson), [item?.imageVersionsJson])
  // 画布是否已有真实内容：已转换过则模式标签显示「可编辑图」而非「转为可编辑图」
  const hasEditableCanvas = useMemo(() => isRealDiagram(initialXml), [initialXml])
  const canvasStale = useMemo(() => isDatahubCanvasStale(item), [item])
  const canvasNewerThanImage = useMemo(() => {
    if (!canvasEditedAt) return false
    const currentVersion = getDatahubCurrentVersion(item)
    if (!currentVersion) return true
    return canvasEditedAt > currentVersion.createdAt
  }, [canvasEditedAt, item])

  // 需求：条目已有最终图片时，进入编辑页默认落在 AI 生图/改图视图。
  useEffect(() => {
    if (!item || initialModeAppliedRef.current === item.id) return
    initialModeAppliedRef.current = item.id
    const hasImage = Boolean(item.userReplacedImagePath || item.renderedImagePath)
    if (hasImage && canUseImageMode && !imageModeEnabled) {
      dispatch(setImageModeEnabled(true))
    }
  }, [canUseImageMode, dispatch, imageModeEnabled, item])

  const navigateFromEditor = useCallback(
    (targetPath: string) => {
      setEditorFrameLoading(true)
      setDrawioReady(false)
      window.requestAnimationFrame(() => {
        navigate(targetPath)
        scheduleEditorSurfaceRefresh()
      })
    },
    [navigate]
  )

  const postDrawioMessage = useCallback((payload: Record<string, unknown>) => {
    const iframe = drawioWrapRef.current?.querySelector<HTMLIFrameElement>('iframe.diagrams-iframe')
    iframe?.contentWindow?.postMessage(JSON.stringify(payload), '*')
  }, [])

  const scheduleDrawioPageWidthFit = useCallback(() => {
    const fitPageWidth = () => {
      window.dispatchEvent(new Event('resize'))
      postDrawioMessage({ action: 'invokeAction', actionName: 'fitPageWidth' })
    }

    window.requestAnimationFrame(() => {
      fitPageWidth()
      window.requestAnimationFrame(fitPageWidth)
    })
    window.setTimeout(fitPageWidth, 120)
    window.setTimeout(fitPageWidth, 320)
  }, [postDrawioMessage])

  /**
   * 进入画布视图时把整页适配到窗口内，避免视角落在画布角落。
   * 注意用 fitPage 而不是 fitWindow：后者会把少量小图元放大撑满窗口（出现 300%+ 缩放）。
   */
  const scheduleDrawioFitPage = useCallback(() => {
    const fitPage = () => {
      window.dispatchEvent(new Event('resize'))
      postDrawioMessage({ action: 'invokeAction', actionName: 'fitPage' })
    }
    window.requestAnimationFrame(fitPage)
    window.setTimeout(fitPage, 180)
    window.setTimeout(fitPage, 480)
  }, [postDrawioMessage])

  const clearDrawioRevealTimer = useCallback(() => {
    if (drawioRevealTimerRef.current !== null) {
      window.clearTimeout(drawioRevealTimerRef.current)
      drawioRevealTimerRef.current = null
    }
  }, [])

  const revealDrawioFrameWhenStable = useCallback(() => {
    clearDrawioRevealTimer()
    const startedAt = Date.now()

    const checkFrame = () => {
      if (!isMountedRef.current) {
        return
      }

      const elapsed = Date.now() - startedAt
      const welcomeVisible = getDrawioWelcomeScreenVisible(drawioWrapRef.current)
      const frameLooksReady = welcomeVisible === false && elapsed >= DRAWIO_IFRAME_MIN_REVEAL_DELAY_MS
      const cannotInspectFrame = welcomeVisible === undefined && elapsed >= DRAWIO_IFRAME_FALLBACK_REVEAL_DELAY_MS

      if (frameLooksReady || cannotInspectFrame) {
        drawioRevealTimerRef.current = null
        setEditorFrameLoading(false)
        return
      }

      // 上限保护：欢迎页文本长时间不消失说明 drawio 资源/脚本没有正常加载，
      // 停止轮询并给出可诊断的错误，而不是永远停在"加载中"（且每 120ms 读一次 iframe 文本）
      if (elapsed >= DRAWIO_IFRAME_REVEAL_MAX_WAIT_MS) {
        drawioRevealTimerRef.current = null
        setEditorFrameLoading(false)
        setStatusText(t('datahub.editor.frameLoadTimeout'))
        message.error(t('datahub.editor.frameLoadTimeoutHint'))
        logger.error('draw.io iframe stuck on welcome screen; assets likely missing or failed to execute')
        return
      }

      drawioRevealTimerRef.current = window.setTimeout(checkFrame, DRAWIO_IFRAME_REVEAL_POLL_MS)
    }

    drawioRevealTimerRef.current = window.setTimeout(checkFrame, DRAWIO_IFRAME_MIN_REVEAL_DELAY_MS)
  }, [clearDrawioRevealTimer, message, t])

  const handleChatCollapsedChange = useCallback((nextCollapsed: boolean) => {
    setChatCollapsed(nextCollapsed)
  }, [])

  useEffect(() => {
    autosavePersistedPathRef.current = item?.diagramXmlPath || ''
    if (item?.diagramXmlPath) {
      autosavePathSyncPendingRef.current = false
    }
  }, [item?.diagramXmlPath])

  useEffect(() => {
    scheduleDrawioPageWidthFit()
  }, [chatCollapsed, scheduleDrawioPageWidthFit])

  const getItemDir = useCallback(() => {
    if (!project?.dataPath || !itemId) return ''
    return `${project.dataPath}/datahub/${itemId}`
  }, [itemId, project?.dataPath])

  const getDataDir = useCallback(() => {
    const itemDir = getItemDir()
    return itemDir ? `${itemDir}/data` : ''
  }, [getItemDir])

  const getPlotlyDir = useCallback(() => {
    const itemDir = getItemDir()
    return itemDir ? `${itemDir}/plotly` : ''
  }, [getItemDir])

  const getPlotlyManifestPath = useCallback(() => {
    const plotlyDir = getPlotlyDir()
    return plotlyDir ? `${plotlyDir}/manifest.json` : ''
  }, [getPlotlyDir])

  const ensureDirs = useCallback(async () => {
    const itemDir = getItemDir()
    const dataDir = getDataDir()
    const plotlyDir = getPlotlyDir()
    if (itemDir) {
      try {
        await window.api.file.mkdir(itemDir)
      } catch {
        /* ignore */
      }
    }
    if (dataDir) {
      try {
        await window.api.file.mkdir(dataDir)
      } catch {
        /* ignore */
      }
    }
    if (plotlyDir) {
      try {
        await window.api.file.mkdir(plotlyDir)
      } catch {
        /* ignore */
      }
    }
    return { itemDir, dataDir, plotlyDir }
  }, [getDataDir, getItemDir, getPlotlyDir])

  const readPlotlyManifest = useCallback(async () => {
    const manifestPath = getPlotlyManifestPath()
    if (!manifestPath) return defaultPlotlyManifest()

    try {
      const content = (await window.api.fs.readText(manifestPath)) || ''
      if (!content.trim()) return defaultPlotlyManifest()
      return normalizePlotlyManifest(JSON.parse(content))
    } catch {
      return defaultPlotlyManifest()
    }
  }, [getPlotlyManifestPath])

  // 用 ref 读取 drawioReady，保持回调身份稳定：否则 iframe 就绪会连锁触发
  // reloadItem 重建 → 挂载 effect 重跑 → 整页退回加载态重建（进入页面时白屏闪一下）。
  const loadDiagramIntoCanvas = useCallback((xml: string) => {
    const finalXml = ensureMxFile(xml)
    diagramXmlRef.current = finalXml
    autosaveLastSavedXmlRef.current = finalXml
    autosavePendingXmlRef.current = ''
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current)
      autosaveTimerRef.current = null
    }
    if (drawioReadyRef.current && drawioRef.current) {
      drawioRef.current.load({ xml: finalXml, autosave: true })
      loadedXmlRef.current = finalXml
    }
    return finalXml
  }, [])

  const reloadItem = useCallback(async () => {
    if (!itemId) return
    setLoading(true)
    const nextItem = await db.datahub_items.get(itemId)
    setItem(nextItem || null)

    if (!nextItem) {
      setLoading(false)
      return
    }

    setName(nextItem.name || '')
    setDescription(nextItem.description || '')
    setItemType(nextItem.type)
    setPreviewSvgPath(nextItem.previewSvgPath || '')
    setRenderedImagePath(nextItem.userReplacedImagePath || nextItem.renderedImagePath || '')
    setLegacySourceHtmlPath(nextItem.sourceHtmlPath || '')

    try {
      setCitations(JSON.parse(nextItem.citationsJson || '[]'))
    } catch {
      setCitations([])
    }

    try {
      setDataFilePaths(JSON.parse(nextItem.dataFilePathsJson || '[]'))
    } catch {
      setDataFilePaths([])
    }

    const plotlyManifest = await readPlotlyManifest()
    setPlotlyCharts(plotlyManifest.charts)

    let nextXml = EMPTY_DRAWIO_XML
    let nextStatusText = t('datahub.editor.statusReady')
    if (nextItem.diagramXmlPath) {
      try {
        const loadedXml = ensureMxFile((await window.api.fs.readText(nextItem.diagramXmlPath)) || EMPTY_DRAWIO_XML)
        const prepared = prepareDiagramForCanvas(loadedXml)
        if (prepared.valid) {
          nextXml = prepared.xml
          diagramLoadFailedRef.current = false
          if (prepared.fixes.length > 0) {
            nextStatusText = t('datahub.editor.statusLoadedAndFixed', { count: prepared.fixes.length })
          }
        } else {
          diagramLoadFailedRef.current = true
          nextStatusText = t('datahub.editor.statusXmlLoadFailedCheckSource')
          message.error(prepared.error || t('datahub.editor.statusXmlLoadFailed'))
        }
      } catch (error) {
        logger.warn('Load DataHub draw.io XML failed', error as Error)
        nextXml = EMPTY_DRAWIO_XML
      }
    }

    // Set initialXml for the xml prop (only used for first load by react-drawio).
    // Subsequent loads from AI tools use drawioRef.current.load() directly.
    setInitialXml(nextXml)
    loadDiagramIntoCanvas(nextXml)
    setStatusText(nextStatusText)
    setLoading(false)
  }, [itemId, loadDiagramIntoCanvas, message, readPlotlyManifest, t])

  useEffect(() => {
    void reloadItem()
  }, [reloadItem])

  useEffect(() => {
    if (!itemId) return

    const unsubscribe = EventEmitter.on(EVENT_NAMES.DATAHUB_ITEM_CHANGED, (event) => {
      const payload = event as DataHubItemChangedEvent
      if (payload.itemId !== itemId) return
      void reloadItem()
    })

    return () => {
      unsubscribe()
    }
  }, [itemId, reloadItem])

  // AI 通过 datahub_canvas_* 工具绘制时实时刷新内嵌画布，并自动切到画布视图让用户观看。
  // merge 模式增量合并进画布（保留当前视角），replace（如清空）才整体重载。
  useEffect(() => {
    if (!itemId) return

    const unsubscribe = EventEmitter.on(EVENT_NAMES.DATAHUB_CANVAS_XML_CHANGED, (event) => {
      const payload = event as DataHubCanvasXmlChangedEvent
      if (payload.itemId !== itemId || !payload.xml) return

      aiCanvasUpdateAtRef.current = Date.now()
      // AI 主动改写画布内容（工具已落盘），加载失败保护不再适用
      diagramLoadFailedRef.current = false
      if (payload.mode === 'replace' || !drawioReady || !drawioRef.current) {
        loadDiagramIntoCanvas(payload.xml)
        scheduleDrawioFitPage()
      } else {
        const nextXml = ensureMxFile(payload.xml)
        diagramXmlRef.current = nextXml
        autosaveLastSavedXmlRef.current = nextXml
        autosavePendingXmlRef.current = ''
        loadedXmlRef.current = nextXml
        postDrawioMessage({ action: 'merge', xml: nextXml })
        // 节流地保持整图可见，让用户跟得上绘制进度
        if (Date.now() - lastAiFitAtRef.current > 1200) {
          lastAiFitAtRef.current = Date.now()
          postDrawioMessage({ action: 'invokeAction', actionName: 'fitPage' })
        }
      }

      if (imageModeEnabled) {
        dispatch(setImageModeEnabled(false))
        scheduleDrawioFitPage()
      }
    })

    return () => {
      unsubscribe()
    }
  }, [dispatch, drawioReady, imageModeEnabled, itemId, loadDiagramIntoCanvas, postDrawioMessage, scheduleDrawioFitPage])

  const requestExport = useCallback(
    (format: 'svg' | 'png') => {
      return new Promise<EventExport>((resolve, reject) => {
        if (!drawioRef.current || !drawioReady) {
          reject(new Error(t('datahub.editor.drawioNotReady')))
          return
        }

        const requestId = `${format}:${Date.now()}:${Math.random().toString(36).slice(2)}`

        const timer = window.setTimeout(() => {
          pendingExportsRef.current.delete(requestId)
          reject(new Error(t('datahub.editor.exportTimeout', { format })))
        }, 30000)

        pendingExportsRef.current.set(requestId, { format, resolve, reject, timer })
        drawioRef.current.exportDiagram({ format, requestId } as any)
      })
    },
    [drawioReady, t]
  )

  const handleDrawioExport = useCallback((event: EventExport) => {
    const exportXml = ensureMxFile(event.xml || diagramXmlRef.current)
    diagramXmlRef.current = exportXml
    loadedXmlRef.current = exportXml

    const exportMessage = event.message as { requestId?: string; format?: 'svg' | 'png' } | undefined
    const requestId = typeof exportMessage?.requestId === 'string' ? exportMessage.requestId : ''
    const resolvedFormat = (event.format ||
      event.message?.format ||
      (event.data?.startsWith('data:image/png') ? 'png' : 'svg')) as 'svg' | 'png'

    const matchedEntry = requestId
      ? ([requestId, pendingExportsRef.current.get(requestId)] as const)
      : Array.from(pendingExportsRef.current.entries()).find(([, pending]) => pending.format === resolvedFormat)

    const pendingId = matchedEntry?.[0]
    const pending = matchedEntry?.[1]
    if (!pendingId || !pending) return

    window.clearTimeout(pending.timer)
    pendingExportsRef.current.delete(pendingId)
    pending.resolve(event)
  }, [])

  const flushDiagramAutosave = useCallback(async () => {
    if (autosaveSavingRef.current) {
      return
    }
    if (!itemId) {
      return
    }

    const pendingXml = autosavePendingXmlRef.current
    if (!pendingXml && !autosavePathSyncPendingRef.current) {
      return
    }

    const normalizedXml = ensureMxFile(pendingXml || autosaveLastSavedXmlRef.current)
    const needsPathSync = !autosavePersistedPathRef.current && autosavePathSyncPendingRef.current
    const needsFileWrite = normalizedXml !== autosaveLastSavedXmlRef.current
    if (!needsFileWrite && !needsPathSync) {
      autosavePendingXmlRef.current = ''
      return
    }

    const itemDir = getItemDir()
    const diagramXmlPath = autosavePersistedPathRef.current || (itemDir ? `${itemDir}/diagram.drawio` : '')
    if (!diagramXmlPath) {
      logger.warn('Skip DataHub draw.io autosave because no diagram path is available')
      return
    }

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current)
      autosaveTimerRef.current = null
    }

    autosaveSavingRef.current = true
    try {
      await ensureDirs()
      if (needsFileWrite) {
        await window.api.file.write(diagramXmlPath, normalizedXml)
      }

      if (needsFileWrite) {
        autosaveLastSavedXmlRef.current = normalizedXml
        if (autosavePendingXmlRef.current === pendingXml) {
          autosavePendingXmlRef.current = ''
        }
      }

      if (!autosavePersistedPathRef.current) {
        const now = new Date().toISOString()
        try {
          await db.datahub_items.update(itemId, {
            diagramXmlPath,
            editorType: 'drawio',
            updatedAt: now
          })
          autosavePersistedPathRef.current = diagramXmlPath
          autosavePathSyncPendingRef.current = false
          if (autosavePendingXmlRef.current === pendingXml) {
            autosavePendingXmlRef.current = ''
          }
          if (isMountedRef.current) {
            setItem((prev) =>
              prev
                ? {
                    ...prev,
                    diagramXmlPath,
                    editorType: 'drawio',
                    updatedAt: now
                  }
                : prev
            )
          }
        } catch (error) {
          autosavePathSyncPendingRef.current = true
          if (autosavePendingXmlRef.current === pendingXml) {
            autosavePendingXmlRef.current = normalizedXml
          }
          logger.warn('Failed to persist DataHub draw.io path to database', error as Error)
        }
      }

      if (isMountedRef.current) {
        setStatusText(t('datahub.editor.statusAutoSaved'))
      }
    } catch (error) {
      logger.warn('DataHub draw.io autosave failed', error as Error)
      if (isMountedRef.current) {
        setStatusText(t('datahub.editor.statusAutoSaveFailed'))
      }
    } finally {
      autosaveSavingRef.current = false
      const nextPendingXml = autosavePendingXmlRef.current
      if (
        autosavePathSyncPendingRef.current ||
        (nextPendingXml && ensureMxFile(nextPendingXml) !== autosaveLastSavedXmlRef.current)
      ) {
        autosaveTimerRef.current = window.setTimeout(() => {
          autosaveTimerRef.current = null
          void flushDiagramAutosave()
        }, DRAWIO_AUTOSAVE_DEBOUNCE_MS)
      }
    }
  }, [ensureDirs, getItemDir, itemId, t])

  const queueDiagramAutosave = useCallback(
    (xml: string) => {
      if (diagramLoadFailedRef.current) {
        logger.warn('Skip DataHub draw.io autosave because the on-disk XML failed to load; refusing to overwrite it')
        return
      }
      const nextXml = ensureMxFile(xml)
      autosavePendingXmlRef.current = nextXml

      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current)
      }

      autosaveTimerRef.current = window.setTimeout(() => {
        autosaveTimerRef.current = null
        void flushDiagramAutosave()
      }, DRAWIO_AUTOSAVE_DEBOUNCE_MS)
    },
    [flushDiagramAutosave]
  )

  useEffect(() => {
    isMountedRef.current = true

    return () => {
      isMountedRef.current = false

      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current)
        autosaveTimerRef.current = null
      }

      clearDrawioRevealTimer()

      void flushDiagramAutosave()
    }
  }, [clearDrawioRevealTimer, flushDiagramAutosave])

  const handleUploadCsv = useCallback(async () => {
    try {
      const selectedPath = await window.api.select({
        properties: ['openFile'],
        filters: [{ name: 'CSV / TSV', extensions: ['csv', 'tsv', 'txt'] }]
      })
      if (!selectedPath) return

      const content = (await window.api.fs.readText(selectedPath)) || ''
      if (!content.trim()) {
        message.warning(t('datahub.editor.fileEmptyWarning'))
        return
      }

      const { dataDir } = await ensureDirs()
      if (!dataDir) return

      const originalName = selectedPath.split('/').pop() || selectedPath.split('\\').pop() || `data-${Date.now()}.csv`
      const safeName =
        removeSpecialCharactersForFileName(originalName.replace(/\.(tsv|txt)$/i, '.csv')) || `data-${Date.now()}.csv`
      const targetPath = `${dataDir}/${safeName}`
      const normalized = selectedPath.toLowerCase().endsWith('.tsv')
        ? content
            .split(/\r?\n/)
            .map((line) =>
              line
                .split('\t')
                .map((cell) => `"${cell.trim().replace(/"/g, '""')}"`)
                .join(',')
            )
            .join('\n')
        : content

      await window.api.file.write(targetPath, normalized)
      const nextPaths = dataFilePaths.includes(targetPath) ? dataFilePaths : [...dataFilePaths, targetPath]
      setDataFilePaths(nextPaths)
      if (itemId) {
        await CrossModuleService.datahubUpdateItem(itemId, { dataFilePathsJson: JSON.stringify(nextPaths) })
      }
      message.success(t('datahub.editor.csvAdded'))
    } catch (error) {
      logger.error('Upload CSV failed', error as Error)
      message.error(t('datahub.editor.uploadCsvFailed'))
    }
  }, [dataFilePaths, ensureDirs, itemId, message, t])

  const removeDataFile = useCallback(
    (filePath: string) => {
      const nextPaths = dataFilePaths.filter((value) => value !== filePath)
      setDataFilePaths(nextPaths)
      if (itemId) {
        void CrossModuleService.datahubUpdateItem(itemId, { dataFilePathsJson: JSON.stringify(nextPaths) })
      }
    },
    [dataFilePaths, itemId]
  )
  const handleExport = useCallback(async () => {
    setExporting(true)
    try {
      const exportBaseName = getSafeExportName(name)

      if (effectiveImageModeEnabled) {
        if (!currentImagePath) {
          message.warning(t('datahub.editor.noExportableImage'))
          return
        }

        const sourcePath = resolveLocalFilePath(currentImagePath)
        const extension = getFileExtension(sourcePath)
        const isSvg = extension === 'svg'
        const outputPath = await window.api.file.selectSavePath(`${exportBaseName}.${extension}`, {
          filters: [
            isSvg
              ? { name: t('datahub.svgFileFilter'), extensions: ['svg'] }
              : { name: t('datahub.imageFileFilter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] },
            { name: t('datahub.allFilesFilter'), extensions: ['*'] }
          ]
        })
        if (!outputPath) return

        if (/^data:image\/png/i.test(sourcePath)) {
          const pngBytes = decodeDataUrlToBytes(sourcePath)
          if (!isValidPngBytes(pngBytes)) {
            throw new Error(t('datahub.editor.invalidImageData'))
          }
          await window.api.file.write(outputPath, pngBytes)
        } else {
          const result = await window.api.copy(sourcePath, outputPath)
          if (result && typeof result === 'object' && 'success' in result && !result.success) {
            throw new Error(String(result.error || t('datahub.editor.exportFailed')))
          }
        }

        message.success(t('datahub.editor.imageExported'))
        return
      }

      if (!drawioReady) {
        message.warning(t('datahub.editor.exportAfterEditorReady'))
        return
      }

      const pngExport = await requestExport('png')
      const pngBytes = decodeDataUrlToBytes(pngExport.data)
      if (!isValidPngBytes(pngBytes)) {
        throw new Error(t('datahub.editor.invalidCanvasPng'))
      }

      const outputPath = await window.api.file.selectSavePath(`${exportBaseName}.png`, {
        filters: [
          { name: t('datahub.pngFileFilter'), extensions: ['png'] },
          { name: t('datahub.allFilesFilter'), extensions: ['*'] }
        ]
      })
      if (!outputPath) return

      await window.api.file.write(outputPath, pngBytes)
      setStatusText(t('datahub.editor.canvasPngExported'))
      message.success(t('datahub.editor.imageExported'))
    } catch (error) {
      logger.error('Export datahub chart failed', error as Error)
      message.error(error instanceof Error ? error.message : t('datahub.editor.exportImageFailed'))
    } finally {
      setExporting(false)
    }
  }, [currentImagePath, drawioReady, effectiveImageModeEnabled, message, name, requestExport, t])

  const runGeneratePreview = useCallback(async () => {
    if (!itemId) {
      return
    }
    if (!drawioReady || !drawioRef.current) {
      message.warning(t('datahub.previewGeneration.notReady', '图表编辑器加载完成后再生成预览图'))
      return
    }

    setPreviewGenerating(true)
    setStatusText(t('datahub.previewGeneration.generating', '正在生成预览图'))

    try {
      // 先把画布 XML 强制落盘（自动保存有 1s 防抖），保证版本捕获的画布快照与本次渲染一致
      await flushDiagramAutosave()
      const svgExportEvent = await requestExport('svg')
      const svgContent = extractSvgFromExport(svgExportEvent.data)
      // PNG 由 drawio 自身导出：自绘 canvas 会因 SVG 中的 foreignObject/字体被 taint 而失败
      const pngExportEvent = await requestExport('png')
      const pngBytes = decodeDataUrlToBytes(pngExportEvent.data)
      if (!isValidPngBytes(pngBytes)) {
        throw new Error(t('datahub.editor.invalidCanvasPng'))
      }
      const itemDir = getItemDir()
      if (!itemDir) {
        throw new Error(t('datahub.previewGeneration.missingDirectory', '当前条目缺少可写入目录'))
      }

      const previewSvgPath = item?.previewSvgPath || `${itemDir}/preview.svg`
      // 主图可能指向不可变版本目录（如 AI 生图的 image-generations/），渲染输出必须写共享 final.png
      const renderedImagePath =
        item?.renderedImagePath && !isDatahubImmutableVersionPath(item.renderedImagePath)
          ? item.renderedImagePath
          : `${itemDir}/final.png`

      await ensureDirs()
      await window.api.file.write(previewSvgPath, svgContent)
      await window.api.file.write(renderedImagePath, pngBytes)

      const success = await CrossModuleService.datahubUpdateItem(
        itemId,
        {
          editorType: 'drawio',
          previewSvgPath,
          renderedImagePath
        },
        { versionSource: 'canvas_render' }
      )
      if (!success) {
        throw new Error(t('datahub.previewGeneration.saveFailed', '保存预览资产失败'))
      }

      if (isMountedRef.current) {
        setPreviewSvgPath(previewSvgPath)
        setRenderedImagePath(renderedImagePath)
        setCanvasEditedAt('')
        setStatusText(t('datahub.previewGeneration.generated', '预览图已生成'))
      }
      message.success(t('datahub.previewGeneration.generated', '预览图已生成'))
    } catch (error) {
      logger.error('Generate DataHub preview failed', error as Error)
      if (isMountedRef.current) {
        setStatusText(t('datahub.previewGeneration.failed', '生成预览图失败'))
      }
      message.error(error instanceof Error ? error.message : t('datahub.previewGeneration.failed', '生成预览图失败'))
    } finally {
      if (isMountedRef.current) {
        setPreviewGenerating(false)
      }
    }
  }, [
    drawioReady,
    ensureDirs,
    flushDiagramAutosave,
    getItemDir,
    item?.previewSvgPath,
    item?.renderedImagePath,
    itemId,
    message,
    requestExport,
    t
  ])

  const handleGeneratePreview = useCallback(() => {
    const hasExistingMainImage = Boolean(item?.userReplacedImagePath || item?.renderedImagePath)

    if (hasExistingMainImage) {
      modal.confirm({
        title: t('datahub.previewGeneration.confirmTitle', '生成预览图会覆盖当前主图'),
        content: t(
          'datahub.previewGeneration.confirmContent',
          '当前条目已经有可展示的主图（包括 AI 生图或手动替换图）。继续生成后，结构化画布导出的结果会写入 final.png，当前主图将被覆盖。是否继续？'
        ),
        okText: t('datahub.previewGeneration.confirmOk', '继续生成'),
        cancelText: t('datahub.previewGeneration.confirmCancel', '取消'),
        centered: true,
        okButtonProps: { danger: true },
        onOk: async () => {
          await runGeneratePreview()
        }
      })
      return
    }

    void runGeneratePreview()
  }, [item?.renderedImagePath, item?.userReplacedImagePath, modal, runGeneratePreview, t])

  const getDiagramXmlPathForPrompt = useCallback(() => {
    return item?.diagramXmlPath || `${getItemDir()}/diagram.drawio`
  }, [getItemDir, item?.diagramXmlPath])

  const ensureChatVisible = useCallback(() => {
    if (chatCollapsed) {
      setChatCollapsed(false)
    }
  }, [chatCollapsed])

  /** 显眼上传：新图成为当前主图并记入版本历史。 */
  const performUploadImage = useCallback(async () => {
    if (!itemId) return
    try {
      const selectedPath = await window.api.select({
        properties: ['openFile'],
        filters: [{ name: t('datahub.imageFileFilter'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      })
      if (!selectedPath) return

      setUploadingImage(true)
      const { itemDir } = await ensureDirs()
      if (!itemDir) return

      const uploadsDir = `${itemDir}/uploads`
      await window.api.file.mkdir(uploadsDir).catch(() => {})
      const extension = getFileExtension(selectedPath)
      const targetPath = `${uploadsDir}/upload_${Date.now()}.${extension}`
      const copyResult = await window.api.copy(selectedPath, targetPath)
      if (copyResult && typeof copyResult === 'object' && 'success' in copyResult && !copyResult.success) {
        throw new Error(String(copyResult.error || t('datahub.editor.uploadImageFailed')))
      }

      const success = await CrossModuleService.datahubUpdateItem(
        itemId,
        { userReplacedImagePath: targetPath },
        { versionSource: 'user_upload' }
      )
      if (!success) {
        throw new Error(t('datahub.editor.uploadImageFailed'))
      }

      if (canUseImageMode && !imageModeEnabled) {
        dispatch(setImageModeEnabled(true))
      }
      message.success(t('datahub.editor.uploadImageSuccess'))
    } catch (error) {
      logger.error('Upload DataHub image failed', error as Error)
      message.error(error instanceof Error ? error.message : t('datahub.editor.uploadImageFailed'))
    } finally {
      setUploadingImage(false)
    }
  }, [canUseImageMode, dispatch, ensureDirs, imageModeEnabled, itemId, message, t])

  const handleUploadImage = useCallback(() => {
    if (!itemId) return
    // 已有主图时提示会被覆盖（旧图保留在版本历史，可回滚）
    if (currentImagePath) {
      modal.confirm({
        title: t('datahub.editor.uploadImageConfirmTitle'),
        content: t('datahub.editor.uploadImageConfirmContent'),
        okText: t('datahub.editor.uploadImageConfirmOk'),
        cancelText: t('datahub.previewGeneration.confirmCancel', '取消'),
        centered: true,
        onOk: () => {
          void performUploadImage()
        }
      })
      return
    }
    void performUploadImage()
  }, [currentImagePath, itemId, modal, performUploadImage, t])

  /** 删除历史版本：移除记录并清理条目版本目录内的快照文件（当前版本不可删）。 */
  const handleDeleteVersion = useCallback(
    async (version: { id: string; imagePath: string; diagramXmlPath?: string }) => {
      if (!itemId || !item || version.id === item.currentVersionId) return
      const remaining = parseDatahubImageVersions(item.imageVersionsJson).filter((entry) => entry.id !== version.id)

      // 只清理位于不可变版本目录（versions/image-generations/uploads）内的文件，共享路径不动
      for (const filePath of [version.imagePath, version.diagramXmlPath]) {
        if (filePath && isDatahubImmutableVersionPath(filePath)) {
          await window.api.file.deleteExternalFile(filePath).catch(() => {})
        }
      }

      await db.datahub_items.update(itemId, {
        imageVersionsJson: JSON.stringify(remaining),
        updatedAt: new Date().toISOString()
      })
      await EventEmitter.emit(EVENT_NAMES.DATAHUB_ITEM_CHANGED, {
        action: 'update',
        itemId,
        projectId: item.projectId
      })
      message.success(t('datahub.versions.deleteDone'))
    },
    [item, itemId, message, t]
  )

  /** 主动存档：把当前主图 + 当前画布状态打成一个新版本（历史抽屉入口）。 */
  const handleArchiveVersion = useCallback(async () => {
    if (!itemId || !currentImagePath) return
    setArchivingVersion(true)
    try {
      // 此前已对齐（或从未建过版本）时，存档版本视为画布与图片一致，避免凭空出现"画布落后"提示
      const alignCanvas = !item?.currentVersionId || item?.canvasSyncedVersionId === item?.currentVersionId
      const success = await CrossModuleService.datahubUpdateItem(
        itemId,
        { userReplacedImagePath: currentImagePath },
        { versionSource: 'manual', alignCanvas }
      )
      if (success) {
        message.success(t('datahub.versions.archiveDone'))
      } else {
        message.error(t('datahub.versions.archiveFailed'))
      }
    } finally {
      setArchivingVersion(false)
    }
  }, [currentImagePath, item?.canvasSyncedVersionId, item?.currentVersionId, itemId, message, t])

  const handleRollbackVersion = useCallback(
    async (version: { id: string; imagePath: string; diagramXmlPath?: string }) => {
      if (!itemId) return

      // 回滚会覆写 diagram.drawio：当前画布若有未入档的改动（不在任何版本快照中，
      // 如 AI 绘制后渲染失败未成版、或用户手动编辑），必须先自动存档，否则覆写后永久丢失。
      try {
        const liveDiagramPath = item?.diagramXmlPath || `${getItemDir()}/diagram.drawio`
        const liveXml = ((await window.api.fs.readText(liveDiagramPath).catch(() => '')) || '').trim()
        if (liveXml && isRealDiagram(liveXml) && currentImagePath) {
          const currentVersion = getDatahubCurrentVersion(item)
          const snapshotXml = currentVersion?.diagramXmlPath
            ? ((await window.api.fs.readText(currentVersion.diagramXmlPath).catch(() => '')) || '').trim()
            : ''
          const normalizeXml = (value: string) => value.replace(/\s+/g, ' ').trim()
          if (!snapshotXml || normalizeXml(snapshotXml) !== normalizeXml(liveXml)) {
            const backedUp = await CrossModuleService.datahubUpdateItem(
              itemId,
              { userReplacedImagePath: currentImagePath },
              {
                versionSource: 'manual',
                versionNote: t('datahub.versions.autoBackupBeforeRollback'),
                alignCanvas: true
              }
            )
            if (backedUp) {
              message.info(t('datahub.versions.autoBackupDone'))
            }
          }
        }
      } catch (error) {
        logger.warn('Auto backup canvas before rollback failed', error as Error)
      }

      // 版本含画布快照时，把画布 XML 一并恢复到条目的 diagram.drawio
      let restoredDiagramPath = ''
      if (version.diagramXmlPath) {
        try {
          const snapshotXml = (await window.api.fs.readText(version.diagramXmlPath)) || ''
          if (snapshotXml.trim()) {
            restoredDiagramPath = item?.diagramXmlPath || `${getItemDir()}/diagram.drawio`
            await ensureDirs()
            await window.api.file.write(restoredDiagramPath, snapshotXml)
            loadDiagramIntoCanvas(snapshotXml)
          }
        } catch (error) {
          logger.warn('Restore canvas snapshot for rollback failed', error as Error)
          restoredDiagramPath = ''
        }
      }

      const success = await CrossModuleService.datahubUpdateItem(itemId, {
        userReplacedImagePath: version.imagePath,
        ...(restoredDiagramPath
          ? { diagramXmlPath: restoredDiagramPath, editorType: 'drawio' as const, canvasSyncedVersionId: version.id }
          : {})
      })
      if (success) {
        message.success(t('datahub.versions.rollbackDone'))
      } else {
        message.error(t('datahub.versions.rollbackFailed'))
      }
    },
    [currentImagePath, ensureDirs, getItemDir, item, itemId, loadDiagramIntoCanvas, message, t]
  )

  /** AI 改图：把圈选批注结果发给右侧助手执行 datahub_image_edit。 */
  const handleAnnotateSubmit = useCallback(
    async (result: ImageAnnotateResult) => {
      if (!itemId || !currentImagePath) return
      setAnnotateSending(true)
      try {
        // 附件会随会话历史在之后每一轮被完整重发，先缩到合理尺寸，避免累积超过请求上限
        const [originalDataUrl, annotatedDataUrl] = await Promise.all([
          filePathToDataUrl(currentImagePath, item?.updatedAt).then((dataUrl) => prepareImageDataUrlForChat(dataUrl)),
          prepareImageDataUrlForChat(result.annotatedDataUrl)
        ])
        const promptText = buildDatahubAnnotatedEditPrompt({
          itemId,
          regions: result.regions,
          sourceImagePath: currentImagePath
        })
        ensureChatVisible()
        // sendText 的 Promise 要等整轮 AI 会话结束才 resolve，这里投递后立即关窗；
        // 本轮失败由聊天面板自身显示错误气泡与提示
        chatPanelRef.current
          ?.sendText(promptText, {
            includeCurrentContext: true,
            images: [originalDataUrl, annotatedDataUrl],
            selectedSkills: imageWorkflowSkills
          })
          .catch((error) => {
            logger.error('Send annotated edit request failed', error as Error)
            message.error(t('datahub.annotate.sendFailed'))
          })
      } catch (error) {
        logger.error('Prepare annotated edit request failed', error as Error)
        message.error(t('datahub.annotate.sendFailed'))
      } finally {
        setAnnotateSending(false)
      }
    },
    [currentImagePath, ensureChatVisible, imageWorkflowSkills, item?.updatedAt, itemId, message, t]
  )

  /** 转为可编辑图：让 AI 在应用内画布上逐图元重绘当前主图。 */
  const startCanvasConversion = useCallback(async () => {
    if (!itemId || !currentImagePath) return
    try {
      const dataUrl = await prepareImageDataUrlForChat(await filePathToDataUrl(currentImagePath, item?.updatedAt))
      const promptText = buildDatahubCanvasConvertPrompt({
        itemId,
        name,
        diagramXmlPath: getDiagramXmlPathForPrompt(),
        referenceImagePath: currentImagePath
      })
      ensureChatVisible()
      chatPanelRef.current
        ?.sendText(promptText, {
          includeCurrentContext: true,
          images: [dataUrl],
          // 重绘只依赖参考图与画布工具，不需要之前的对话；在新会话中执行，避免把生图/改图累积的
          // 历史图片一起重发（这正是 PAYLOAD_TOO_LARGE 的来源），也给长时间的逐图元绘制留足上下文
          requireFreshSession: true,
          selectedSkills: [DATAHUB_FIGURE_RECREATE_SKILL]
        })
        .catch((error) => {
          logger.error('Start canvas conversion failed', error as Error)
          message.error(t('datahub.convert.startFailed'))
        })
      message.info(t('datahub.convert.started'))
    } catch (error) {
      logger.error('Prepare canvas conversion failed', error as Error)
      message.error(t('datahub.convert.startFailed'))
    }
  }, [currentImagePath, ensureChatVisible, getDiagramXmlPathForPrompt, item?.updatedAt, itemId, message, name, t])

  /** 主图更新后按修改区域同步画布。 */
  const handleSyncCanvasFromImage = useCallback(async () => {
    if (!itemId || !currentImagePath) return
    try {
      const dataUrl = await prepareImageDataUrlForChat(await filePathToDataUrl(currentImagePath, item?.updatedAt))
      const promptText = buildDatahubCanvasSyncPrompt({
        itemId,
        diagramXmlPath: getDiagramXmlPathForPrompt(),
        referenceImagePath: currentImagePath
      })
      ensureChatVisible()
      chatPanelRef.current
        ?.sendText(promptText, {
          includeCurrentContext: true,
          images: [dataUrl],
          // 同步只需对比最新主图与现有画布，同样在新会话中执行（见 startCanvasConversion）
          requireFreshSession: true,
          selectedSkills: [DATAHUB_FIGURE_RECREATE_SKILL]
        })
        .catch((error) => {
          logger.error('Start canvas sync failed', error as Error)
          message.error(t('datahub.convert.startFailed'))
        })
      message.info(t('datahub.convert.syncStarted'))
    } catch (error) {
      logger.error('Prepare canvas sync failed', error as Error)
      message.error(t('datahub.convert.startFailed'))
    }
  }, [currentImagePath, ensureChatVisible, getDiagramXmlPathForPrompt, item?.updatedAt, itemId, message, t])

  const handleSaveInfo = useCallback(async () => {
    if (!itemId) return
    setInfoSaving(true)
    try {
      const success = await CrossModuleService.datahubUpdateItem(itemId, {
        name: name.trim(),
        type: itemType,
        description: description.trim(),
        dataFilePathsJson: JSON.stringify(dataFilePaths)
      })
      if (success) {
        message.success(t('datahub.info.saved'))
        setInfoDrawerOpen(false)
      } else {
        message.error(t('datahub.info.saveFailed'))
      }
    } finally {
      setInfoSaving(false)
    }
  }, [dataFilePaths, description, itemId, itemType, message, name, t])

  useEffect(() => {
    if (!drawioReady || !drawioRef.current) return
    const current = diagramXmlRef.current || EMPTY_DRAWIO_XML
    if (loadedXmlRef.current !== current) {
      drawioRef.current.load({ xml: current, autosave: true })
      loadedXmlRef.current = current
    }
  }, [drawioReady])

  useEffect(() => {
    const pendingExports = pendingExportsRef.current
    return () => {
      for (const pending of pendingExports.values()) {
        window.clearTimeout(pending.timer)
      }
      pendingExports.clear()
      scheduleEditorSurfaceRefresh()
    }
  }, [])

  useEffect(() => {
    if (!effectiveImageModeEnabled) {
      return
    }

    void BillingService.getSummary(true).catch((error) => {
      logger.warn('Refresh image quota summary failed', error as Error)
    })
  }, [effectiveImageModeEnabled])

  // 仅首次加载显示整页 spinner；后续条目刷新（AI 出图、画布更新等）保持页面与 iframe 常驻
  // react-drawio keeps the handlers of the first render, when the project (and with it the item folder)
  // has not loaded yet; a new item's edits were then never saved. Stable callbacks reach the current state.
  const onDrawioLoad = useLatestCallback(() => {
    setDrawioReady(true)
    setStatusText(t('datahub.editor.canvasReady'))
    // 已有内容时整图适配窗口，空画布按页宽适配
    if (isRealDiagram(diagramXmlRef.current)) {
      scheduleDrawioFitPage()
    } else {
      scheduleDrawioPageWidthFit()
    }
    revealDrawioFrameWhenStable()
  })
  const onDrawioAutoSave = useLatestCallback((event: { xml?: string }) => {
    const nextXml = ensureMxFile(event.xml || diagramXmlRef.current)
    diagramXmlRef.current = nextXml
    loadedXmlRef.current = nextXml
    if (nextXml !== autosaveLastSavedXmlRef.current) {
      queueDiagramAutosave(nextXml)
      // AI merge 后 drawio 会回报一次序列化差异的 autosave，不算用户改动
      if (Date.now() - aiCanvasUpdateAtRef.current > 3000) {
        setCanvasEditedAt(new Date().toISOString())
      }
      setStatusText(t('datahub.editor.statusWaitingAutoSave'))
    }
  })
  const onDrawioExport = useLatestCallback(handleDrawioExport)

  if (loading && !item) {
    return (
      <LoadingWrap>
        <Spin />
      </LoadingWrap>
    )
  }

  if (!item) {
    return (
      <LoadingWrap>
        <Empty description={t('datahub.editor.itemNotFound')} />
      </LoadingWrap>
    )
  }

  return (
    <Container>
      <TopBar>
        <Space>
          <Button
            type="text"
            icon={<ArrowLeft size={16} />}
            onClick={() => navigateFromEditor(withDataHubReturnTab(`/project/${id || ''}/datahub`, returnTabId))}
          />
          <TopBarTitle>{name || t('datahub.editor.unnamedChart')}</TopBarTitle>
          <EditorModeSegmented
            data-tour="datahub-editor-mode"
            value={effectiveImageModeEnabled ? 'ai-image' : 'structured'}
            options={[
              {
                label: (
                  <Tooltip title={t('datahub.editor.aiImageModeTooltip')}>
                    <ModeOption>
                      <Sparkle size={15} weight="fill" />
                      <span>{t('datahub.editor.aiImageModeLabel')}</span>
                    </ModeOption>
                  </Tooltip>
                ),
                value: 'ai-image'
              },
              {
                label: (
                  <Tooltip
                    title={t(
                      hasEditableCanvas ? 'datahub.editor.editableModeTooltip' : 'datahub.editor.convertModeTooltip'
                    )}>
                    <ModeOption>
                      <Database size={15} weight="bold" />
                      <span>
                        {t(hasEditableCanvas ? 'datahub.editor.editableModeLabel' : 'datahub.editor.convertModeLabel')}
                      </span>
                    </ModeOption>
                  </Tooltip>
                ),
                value: 'structured'
              }
            ]}
            onChange={(value) => {
              if (value === 'ai-image' && !isImageModelReady) {
                message.info(t('datahub.editor.configureImageModelInfo'))
                return
              }
              if (value === 'ai-image' && isManagedImageModel && !isLoggedIn) {
                message.info(t('datahub.editor.loginForManagedImageModelInfo'))
                return
              }
              if (value === 'structured') {
                // 画布 iframe 常驻不卸载，这里只需要在显示后重排并把整图适配到窗口。
                scheduleDrawioFitPage()
                // AI 正在处理（如同步/转换绘制中）时不弹版本提示：版本指针在 AI 最后一步才对齐
                if (currentImagePath && !chatLoading) {
                  const hasRealCanvas = isRealDiagram(
                    autosavePendingXmlRef.current || diagramXmlRef.current || initialXml || ''
                  )
                  if (!hasRealCanvas) {
                    // 初版：画布还没有内容，提示让 AI 把图片生成为可编辑图形。
                    modal.confirm({
                      title: t('datahub.convert.confirmTitle'),
                      content: t('datahub.convert.confirmContent'),
                      okText: t('datahub.convert.confirmOk'),
                      cancelText: t('datahub.convert.confirmCancel'),
                      centered: true,
                      onOk: () => {
                        void startCanvasConversion()
                      }
                    })
                  } else if (canvasStale) {
                    // 画布已有内容但落后于当前主图，提示让 AI 按修改区域同步。
                    modal.confirm({
                      title: t('datahub.convert.syncConfirmTitle'),
                      content: t('datahub.convert.syncConfirmContent'),
                      okText: t('datahub.convert.syncConfirmOk'),
                      cancelText: t('datahub.convert.confirmCancel'),
                      centered: true,
                      onOk: () => {
                        void handleSyncCanvasFromImage()
                      }
                    })
                  }
                }
              }
              dispatch(setImageModeEnabled(value === 'ai-image'))
            }}
          />
          {!effectiveImageModeEnabled ? (
            <Tooltip
              title={
                canvasNewerThanImage
                  ? t('datahub.previewGeneration.statusStale')
                  : t('datahub.previewGeneration.statusFresh')
              }>
              <Button
                data-tour="datahub-editor-preview"
                icon={<ImageIcon size={14} />}
                onClick={handleGeneratePreview}
                loading={previewGenerating}
                disabled={!drawioReady || exporting}>
                {t('datahub.previewGeneration.button', '生成预览图')}
                <PreviewStatusDot $stale={canvasNewerThanImage} />
              </Button>
            </Tooltip>
          ) : null}
          <StatusText>{statusText}</StatusText>
        </Space>
        <Space>
          {effectiveImageModeEnabled ? (
            <Button
              data-tour="datahub-editor-upload"
              icon={<UploadSimple size={14} />}
              onClick={() => void handleUploadImage()}
              loading={uploadingImage}>
              {t('datahub.editor.uploadImage')}
            </Button>
          ) : null}
          <Button
            icon={<DownloadSimple size={14} />}
            onClick={() => void handleExport()}
            loading={exporting}
            disabled={effectiveImageModeEnabled ? !currentImagePath : !drawioReady || previewGenerating}>
            {effectiveImageModeEnabled ? t('datahub.editor.exportImage') : t('datahub.editor.export')}
          </Button>
          <Tooltip title={t('datahub.info.buttonTooltip')}>
            <Button data-tour="datahub-editor-info" icon={<Info size={16} />} onClick={() => setInfoDrawerOpen(true)} />
          </Tooltip>
        </Space>
      </TopBar>

      <DataHubItemInfoDrawer
        open={infoDrawerOpen}
        item={item}
        name={name}
        itemType={itemType}
        description={description}
        citations={citations}
        dataFilePaths={dataFilePaths}
        plotlyCharts={plotlyCharts}
        previewSvgPath={previewSvgPath || `${getItemDir()}/preview.svg`}
        renderedImagePath={renderedImagePath || `${getItemDir()}/final.png`}
        legacySourceHtmlPath={legacySourceHtmlPath}
        plotlyManifestPath={getPlotlyManifestPath()}
        defaultDiagramXmlPath={`${getItemDir()}/diagram.drawio`}
        saving={infoSaving}
        onClose={() => setInfoDrawerOpen(false)}
        onNameChange={setName}
        onTypeChange={setItemType}
        onDescriptionChange={setDescription}
        onUploadCsv={() => void handleUploadCsv()}
        onRemoveDataFile={removeDataFile}
        onSave={() => void handleSaveInfo()}
      />

      <EditorSplitGroup orientation="horizontal" $collapsed={chatCollapsed}>
        <Panel id={CANVAS_PANEL_ID} defaultSize={CANVAS_DEFAULT_SIZE} minSize={CANVAS_MIN_SIZE}>
          <CanvasPane $assistantCollapsed={chatCollapsed}>
            {/* 两种模式的工作台都常驻渲染（drawio iframe 不卸载，避免每次切换重新加载），用 CSS 切换显示。 */}
            <>
              <ImageModeWorkbench $hidden={!effectiveImageModeEnabled}>
                {canvasNewerThanImage ? (
                  <Alert
                    type="info"
                    showIcon
                    message={t('datahub.sync.canvasNewerBanner')}
                    action={
                      <Button size="small" onClick={handleGeneratePreview} loading={previewGenerating}>
                        {t('datahub.previewGeneration.button', '生成预览图')}
                      </Button>
                    }
                  />
                ) : null}
                <ImagePreviewShell>
                  {currentImageUrl ? (
                    <ImageAnnotateCanvas
                      imageUrl={currentImageUrl}
                      altText={name || 'DataHub image preview'}
                      disabled={chatLoading}
                      submitting={annotateSending}
                      onSubmit={(result) => void handleAnnotateSubmit(result)}
                    />
                  ) : (
                    <Empty description={t('datahub.editor.noImagePreview')} />
                  )}
                </ImagePreviewShell>
                <ImageModeFooter>
                  <DataHubVersionStrip
                    versions={imageVersions}
                    currentVersionId={item.currentVersionId}
                    disabled={chatLoading || uploadingImage}
                    canArchive={Boolean(currentImagePath)}
                    archiving={archivingVersion}
                    onArchive={() => void handleArchiveVersion()}
                    onRollback={(version) => void handleRollbackVersion(version)}
                    onDelete={(version) => void handleDeleteVersion(version)}
                  />
                </ImageModeFooter>
              </ImageModeWorkbench>
              <CanvasModeWorkbench $hidden={effectiveImageModeEnabled}>
                {canvasStale && currentImagePath && !chatLoading ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={t('datahub.sync.canvasStaleBanner')}
                    action={
                      <Button size="small" onClick={() => void handleSyncCanvasFromImage()} disabled={chatLoading}>
                        {t('datahub.sync.syncCanvasButton')}
                      </Button>
                    }
                  />
                ) : null}
                <DrawIoWrap ref={drawioWrapRef} $ready={!editorFrameLoading}>
                  {editorFrameLoading && (
                    <EditorLoadingMask>
                      <Spin size="large" />
                      <EditorLoadingTitle>{t('datahub.editor.frameLoadingTitle')}</EditorLoadingTitle>
                      <EditorLoadingHint>{t('datahub.editor.frameLoadingHint')}</EditorLoadingHint>
                    </EditorLoadingMask>
                  )}
                  <DrawIoEmbed
                    ref={drawioRef}
                    baseUrl={drawioBaseUrl}
                    xml={initialXml}
                    autosave
                    exportFormat="xmlsvg"
                    configuration={DRAWIO_EMBED_CONFIGURATION}
                    urlParameters={
                      {
                        ui: 'min',
                        lang: drawioLanguage,
                        libraries: true,
                        noSaveBtn: true,
                        noExitBtn: true,
                        saveAndExit: false,
                        spin: true,
                        modified: true,
                        splash: false,
                        gh: false
                      } as any
                    }
                    onLoad={onDrawioLoad}
                    onAutoSave={onDrawioAutoSave}
                    onExport={onDrawioExport}
                  />
                </DrawIoWrap>
              </CanvasModeWorkbench>
            </>
          </CanvasPane>
        </Panel>
        <StyledResizeHandle disabled={chatCollapsed} $hidden={chatCollapsed} />
        <Panel
          id={SIDEBAR_PANEL_ID}
          defaultSize={chatCollapsed ? SIDEBAR_COLLAPSED_SIZE : SIDEBAR_DEFAULT_SIZE}
          minSize={chatCollapsed ? SIDEBAR_COLLAPSED_SIZE : SIDEBAR_MIN_SIZE}
          maxSize={chatCollapsed ? SIDEBAR_COLLAPSED_SIZE : '100%'}
          groupResizeBehavior={chatCollapsed ? 'preserve-pixel-size' : 'preserve-relative-size'}>
          <SidebarPane $collapsed={chatCollapsed}>
            <ChatPane $collapsed={chatCollapsed} data-tour="datahub-ai-chat">
              <ModuleChatPanel
                ref={chatPanelRef}
                projectId={id || ''}
                moduleType="datahub"
                collapsed={chatCollapsed}
                onCollapsedChange={handleChatCollapsedChange}
                onBusyChange={setChatLoading}
                extraInputToolbarLeft={<DataHubImageModeToggle disabled={chatLoading} />}
                defaultSelectedSkills={effectiveImageModeEnabled ? imageWorkflowSkills : undefined}
                contextPromptBuilder={moduleContextPromptBuilder}
                selectedContext={[
                  {
                    id: itemId || '',
                    label: t('datahub.editor.contextLabel', {
                      name: name || t('datahub.editor.unnamedChart'),
                      type: t(getTypeLabelKey(itemType))
                    }),
                    type: 'custom'
                  }
                ]}
                selectedContextTitle={t('datahub.editor.currentChart')}
                slashReferenceProjectId={id || ''}
                sessionScopeKey={chatSessionScopeKey}
                sessionScopeLabel={chatSessionScopeLabel}
                chatMode={chatMode}
                onChatModeChange={setChatMode}
              />
            </ChatPane>
          </SidebarPane>
        </Panel>
      </EditorSplitGroup>
    </Container>
  )
}
const Container = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
`

const TopBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  color: var(--color-text);

  .ant-space {
    flex-wrap: wrap;
    row-gap: 8px;
  }

  .ant-input,
  .ant-select-selector {
    background: var(--color-background) !important;
    border-color: var(--color-border) !important;
    color: var(--color-text) !important;
  }

  .ant-input::placeholder {
    color: var(--color-text-3);
  }

  .ant-input:hover,
  .ant-select:not(.ant-select-disabled):hover .ant-select-selector {
    border-color: color-mix(in srgb, var(--color-primary) 62%, var(--color-border)) !important;
    background: var(--color-background-soft) !important;
  }

  .ant-input:focus,
  .ant-input-focused,
  .ant-select-focused .ant-select-selector {
    border-color: var(--color-primary) !important;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 18%, transparent) !important;
  }

  .ant-select-selection-item,
  .ant-select-arrow {
    color: var(--color-text) !important;
  }

  .ant-tag {
    border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
    background: var(--color-primary-bg);
    color: var(--color-primary);
  }

  .ant-btn:not(.ant-btn-primary) {
    border-color: var(--color-border);
    background: var(--color-background);
    color: var(--color-text);
  }

  .ant-btn:not(.ant-btn-primary):hover,
  .ant-btn:not(.ant-btn-primary):focus-visible {
    border-color: color-mix(in srgb, var(--color-primary) 58%, var(--color-border));
    background: var(--color-background-soft);
    color: var(--color-primary);
  }

  .ant-btn[disabled],
  .ant-btn[disabled]:hover {
    border-color: var(--color-border);
    background: var(--color-background-mute);
    color: var(--color-text-3);
  }
`

const EditorModeSegmented = styled(Segmented)`
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  border-radius: 12px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-background) 92%, var(--color-primary-bg) 8%),
    color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary-bg) 12%)
  );
  box-shadow: 0 8px 22px color-mix(in srgb, var(--color-primary) 12%, transparent);

  .ant-segmented-group {
    gap: 4px;
  }

  .ant-segmented-item {
    min-width: 118px;
    border-radius: 9px;
    color: var(--color-text-2);
    transition:
      color 0.16s ease,
      background 0.16s ease,
      box-shadow 0.16s ease;
  }

  .ant-segmented-item-label {
    min-height: 32px;
    padding: 0 12px;
    line-height: 32px;
  }

  .ant-segmented-thumb,
  .ant-segmented-item-selected {
    border-radius: 9px;
    background: linear-gradient(135deg, rgba(22, 119, 255, 0.95), rgba(20, 184, 166, 0.9));
    box-shadow: 0 6px 16px rgba(22, 119, 255, 0.28);
  }

  .ant-segmented-item-selected {
    color: #fff;
  }

  .ant-segmented-item:not(.ant-segmented-item-selected):hover {
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary-bg) 74%, transparent);
  }
`

const TopBarTitle = styled.span`
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-1);
`

const ModeOption = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 700;
`

const CanvasPane = styled.div<{ $assistantCollapsed?: boolean }>`
  height: 100%;
  min-width: 0;
  padding-right: ${({ $assistantCollapsed }) => ($assistantCollapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH + 8}px` : '8px')};
`

const EditorSplitGroup = styled(Group)<{ $collapsed?: boolean }>`
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 0;

  > [data-panel] {
    min-width: 0 !important;
  }

  ${({ $collapsed }) =>
    $collapsed
      ? `
    > #${CANVAS_PANEL_ID} {
      flex: 1 1 100% !important;
      flex-basis: 100% !important;
      flex-grow: 1 !important;
      flex-shrink: 1 !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: none !important;
    }

    > #${CANVAS_PANEL_ID} > div {
      width: 100% !important;
      max-width: none !important;
      overflow: hidden !important;
    }

    > #${SIDEBAR_PANEL_ID} {
      position: absolute !important;
      inset: 0 0 0 auto !important;
      z-index: 3;
      flex: 0 0 ${SIDEBAR_COLLAPSED_SIZE} !important;
      flex-basis: ${SIDEBAR_COLLAPSED_SIZE} !important;
      flex-grow: 0 !important;
      flex-shrink: 0 !important;
      width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      min-width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      max-width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      overflow: hidden !important;
    }

    > #${SIDEBAR_PANEL_ID} > div {
      width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      min-width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      max-width: ${SIDEBAR_COLLAPSED_SIZE} !important;
      overflow: hidden !important;
    }
  `
      : ''}
`

const ImageModeWorkbench = styled.div<{ $hidden?: boolean }>`
  display: ${({ $hidden }) => ($hidden ? 'none' : 'flex')};
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 600px;
`

const CanvasModeWorkbench = styled.div<{ $hidden?: boolean }>`
  display: ${({ $hidden }) => ($hidden ? 'none' : 'flex')};
  flex-direction: column;
  gap: 12px;
  height: 100%;

  > *:last-child {
    flex: 1;
    min-height: 0;
  }
`

const ImagePreviewShell = styled.div`
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 0;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: #fff;
  overflow: hidden;
`

const ImageModeFooter = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
`

const DrawIoWrap = styled.div<{ $ready: boolean }>`
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 600px;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: 14px;
  background: #fff;

  iframe {
    width: 100%;
    height: 100%;
    border: 0;
    opacity: ${({ $ready }) => ($ready ? 1 : 0)};
    pointer-events: ${({ $ready }) => ($ready ? 'auto' : 'none')};
    transition: opacity 0.18s ease;
  }
`

const EditorLoadingMask = styled.div`
  position: absolute;
  inset: 0;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(248, 250, 252, 0.98) 100%);
`

const EditorLoadingTitle = styled.div`
  font-size: 15px;
  font-weight: 600;
  color: var(--color-text-1);
`

const EditorLoadingHint = styled.div`
  font-size: 12px;
  color: var(--color-text-3);
`

const SidebarPane = styled.div<{ $collapsed?: boolean }>`
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: ${({ $collapsed }) => ($collapsed ? '0' : '12px')};
  padding-left: ${({ $collapsed }) => ($collapsed ? '0' : '8px')};
  min-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '0')};
  overflow: hidden;
`

const ChatPane = styled.div<{ $collapsed?: boolean }>`
  flex: 1;
  min-height: 0;
  border: ${({ $collapsed }) => ($collapsed ? '0' : '1px solid var(--color-border)')};
  border-radius: ${({ $collapsed }) => ($collapsed ? '0' : '14px')};
  overflow: hidden;
`

const StyledResizeHandle = styled(Separator)<{ $hidden?: boolean }>`
  display: ${({ $hidden }) => ($hidden ? 'none' : 'block')};
  width: ${({ $hidden }) => ($hidden ? '0' : '8px')};
  border-radius: 999px;
  background: transparent;
  position: relative;
  pointer-events: ${({ $hidden }) => ($hidden ? 'none' : 'auto')};

  &::before {
    content: '';
    display: ${({ $hidden }) => ($hidden ? 'none' : 'block')};
    position: absolute;
    inset: 0;
    margin: auto;
    width: 2px;
    height: 48px;
    border-radius: 999px;
    background: var(--color-border);
  }
`

const StatusText = styled.span`
  color: var(--color-text-3);
  font-size: 12px;
`

/** 黄点=画布有改动未导出新主图；绿点=主图已是最新画布内容 */
const PreviewStatusDot = styled.span<{ $stale?: boolean }>`
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-left: 2px;
  border-radius: 999px;
  background: ${({ $stale }) => ($stale ? '#faad14' : '#52c41a')};
  box-shadow: 0 0 0 2px ${({ $stale }) => ($stale ? 'rgba(250, 173, 20, 0.25)' : 'rgba(82, 196, 26, 0.22)')};
`

const LoadingWrap = styled.div`
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
`

export default DataHubEditorPage
