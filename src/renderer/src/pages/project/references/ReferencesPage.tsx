/**
 * References Page - 核心参考文献管理
 * 支持重要性评分(0-10)、摘要存储、PDF导入解析、AI智能提取、文件系统保存
 */
import { loggerService } from '@logger'
import {
  ArrowSquareOut,
  ChatCircle,
  DownloadSimple,
  FileText,
  GlobeHemisphereWest,
  Image as ImageIcon,
  ListChecks,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Sparkle,
  SpinnerGap,
  Star,
  Trash,
  Upload as UploadIcon
} from '@phosphor-icons/react'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import { useWindowSize } from '@renderer/hooks/useWindowSize'
import {
  manualReferenceImportance,
  ManualReferenceImportanceField
} from '@renderer/pages/project/references/ManualReferenceImportance'
import {
  loadReferencesDiscoverSyncState,
  type ReferencesDiscoverSyncState,
  subscribeReferencesDiscoverSyncState
} from '@renderer/pages/project/references/referenceDiscoverSyncState'
import {
  enrichReferenceDiscoveryJournalMetrics,
  getReferenceDiscoveryJournalName,
  hasDisplayableJournalMetrics
} from '@renderer/pages/project/references/referenceDiscoveryJournalMetrics'
import { useManualReferenceDialog } from '@renderer/pages/project/references/useManualReferenceDialog'
import ModuleChatPanel, {
  MODULE_CHAT_COLLAPSED_WIDTH,
  type ModuleChatPanelHandle
} from '@renderer/pages/project/shared/ModuleChatPanel'
import { useDeferredModuleChatSend } from '@renderer/pages/project/shared/useDeferredModuleChatSend'
import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import { BUILTIN_REFERENCES_WORKFLOW_SKILL } from '@renderer/services/BuiltInSkillService'
import { CrossModuleService, type ModuleSubItem, type ModuleType } from '@renderer/services/CrossModuleService'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { buildProjectResearchContext } from '@renderer/services/ProjectResearchContextService'
import {
  commitReferenceCorpusImport,
  type CorpusImportCandidate,
  type CorpusImportCommitResult,
  type CorpusImportSourceType,
  previewReferenceCorpusImport,
  type ReferenceCorpusImportBatch
} from '@renderer/services/ReferenceCorpusImportService'
import {
  buildReferencePatchFromDiscovery,
  findExistingReferenceMatch,
  normalizeReferenceDoi,
  type ReferenceDiscoveryItem,
  searchReferenceDiscovery
} from '@renderer/services/ReferenceDiscoveryService'
import { attachPdfToReference, lazyImportPdfReference } from '@renderer/services/ReferenceImportService'
import {
  buildReferenceLandingPageUrl,
  downloadReferencePdfForReference,
  openReferenceLandingPageForManualDownload
} from '@renderer/services/ReferencePdfService'
import { getReferencesTourSteps } from '@renderer/services/tour'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { getBuiltinMCPServerId, resolveEffectiveMCPServers, setMCPServerActive } from '@renderer/store/mcp'
import { BuiltinMCPServerNames } from '@renderer/types'
import type { Reference } from '@renderer/types/easyidea'
import { parseReferenceAuthors } from '@renderer/utils/referenceAuthors'
import {
  App,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Form,
  Image,
  Input,
  type MenuProps,
  Modal,
  Popconfirm,
  Radio,
  Rate,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import styled from 'styled-components'
import { v4 as uuid } from 'uuid'

const logger = loggerService.withContext('ReferencesPage')
const REFERENCES_ASSISTANT_MCP_ONBOARDING_KEY = 'easyidea.references.assistant.mcp-onboarding.v1'
type ReferenceViewerTabKey = 'result' | 'interpret' | 'pdf'
type AiDiscoverSourceModuleType = Extract<
  ModuleType,
  'idea' | 'coding' | 'writing' | 'report' | 'datahub' | 'references'
>
type PublicReferenceDatabaseKey = 'arxiv' | 'crossref' | 'google_scholar' | 'openalex' | 'pubmed' | 'semantic_scholar'

const DISCOVERY_SOURCE_LABEL: Record<string, string> = { arxiv: 'arXiv', crossref: 'CrossRef', openalex: 'OpenAlex' }
const DISCOVERY_SOURCE_COLOR: Record<string, string> = { arxiv: 'volcano', crossref: 'geekblue', openalex: 'cyan' }
const discoverySourceLabel = (source?: string) => DISCOVERY_SOURCE_LABEL[source || ''] || 'OpenAlex'
const discoverySourceColor = (source?: string) => DISCOVERY_SOURCE_COLOR[source || ''] || 'cyan'

const AI_DISCOVER_SOURCE_MODULES: AiDiscoverSourceModuleType[] = [
  'idea',
  'coding',
  'writing',
  'report',
  'datahub',
  'references'
]
const AI_DISCOVER_MODULE_LABELS: Record<AiDiscoverSourceModuleType, string> = {
  idea: '一秒灵感',
  coding: '一秒编程',
  writing: '一秒写作',
  report: '一秒报告',
  datahub: '图表',
  references: '核心文献'
}

const PUBLIC_REFERENCE_DATABASES: Array<{
  homeUrl: string
  key: PublicReferenceDatabaseKey
  label: string
  searchUrl: (query: string) => string
}> = [
  {
    homeUrl: 'https://pubmed.ncbi.nlm.nih.gov/',
    key: 'pubmed',
    label: 'PubMed',
    searchUrl: (query) => `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(query)}`
  },
  {
    homeUrl: 'https://arxiv.org/',
    key: 'arxiv',
    label: 'arXiv',
    searchUrl: (query) => `https://arxiv.org/search/?query=${encodeURIComponent(query)}&searchtype=all`
  },
  {
    homeUrl: 'https://scholar.google.com/',
    key: 'google_scholar',
    label: 'Google Scholar',
    searchUrl: (query) => `https://scholar.google.com/scholar?q=${encodeURIComponent(query)}`
  },
  {
    homeUrl: 'https://www.semanticscholar.org/',
    key: 'semantic_scholar',
    label: 'Semantic Scholar',
    searchUrl: (query) => `https://www.semanticscholar.org/search?q=${encodeURIComponent(query)}&sort=relevance`
  },
  {
    homeUrl: 'https://openalex.org/',
    key: 'openalex',
    label: 'OpenAlex',
    searchUrl: (query) => `https://openalex.org/search?q=${encodeURIComponent(query)}`
  },
  {
    homeUrl: 'https://search.crossref.org/',
    key: 'crossref',
    label: 'Crossref',
    searchUrl: (query) => `https://search.crossref.org/?q=${encodeURIComponent(query)}`
  }
]

function getParentDirectoryPath(filePath?: string | null): string {
  const normalized = String(filePath || '').trim()
  const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'))
  return index > 0 ? normalized.slice(0, index) : ''
}

function getDisplayFileName(filePath?: string | null): string {
  return (
    String(filePath || '')
      .split(/[\\/]/)
      .pop() || ''
  )
}

function mergeBatchCommitRecords(
  current: CorpusImportCommitResult | undefined,
  latest: CorpusImportCommitResult
): CorpusImportCommitResult {
  if (!current || current.batchId !== latest.batchId) {
    return latest
  }

  const recordsByCandidateId = new Map(current.records.map((record) => [record.candidateId, record]))
  for (const record of latest.records) {
    recordsByCandidateId.set(record.candidateId, record)
  }

  return {
    ...latest,
    records: Array.from(recordsByCandidateId.values())
  }
}

interface AiDiscoverModuleSelection {
  moduleType: AiDiscoverSourceModuleType
  items: ModuleSubItem[]
  selectedIds: Set<string>
  loading: boolean
  expanded: boolean
}

interface AiDiscoverSelectedSource {
  moduleType: AiDiscoverSourceModuleType
  items: ModuleSubItem[]
}

function buildAiDiscoverVisiblePrompt(query: string, selectedSources: AiDiscoverSelectedSource[]): string {
  const selected = selectedSources.filter((source) => source.items.length > 0)
  const sourceCount = selected.reduce((sum, source) => sum + source.items.length, 0)
  if (sourceCount === 0) {
    return `请基于当前研究方向推荐文献：${query}`
  }

  const sourceNames = selected.map((source) => AI_DISCOVER_MODULE_LABELS[source.moduleType]).join('、')
  const itemLines = selected.flatMap((source) =>
    source.items.map(
      (item) => `- ${AI_DISCOVER_MODULE_LABELS[source.moduleType]}：${item.name}（ID: ${item.id}，类型: ${item.type}）`
    )
  )

  return [
    `请基于当前研究方向推荐文献：${query}`,
    `来源模块：${sourceNames}`,
    `已选择 ${sourceCount} 个来源`,
    '请先读取所选来源内容，再进行论文检索。',
    '选中来源：',
    ...itemLines
  ].join('\n')
}

function buildReferenceViewerPath(projectId: string, referenceId: string, tab?: ReferenceViewerTabKey): string {
  const basePath = `/project/${projectId}/references/view/${referenceId}`
  return tab ? `${basePath}?tab=${tab}` : basePath
}

function normalizeDisplayText(value?: string | null): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatQuartileLabel(value?: string | null): string {
  const normalized = normalizeDisplayText(value)
  if (!normalized || normalized === '-') return ''
  if (/^[一二三四]区/.test(normalized) || /^Q[1-4]$/i.test(normalized)) return normalized

  const digitMatch = normalized.match(/^([1-4])(区)?(.*)$/)
  if (digitMatch) {
    const [, quartile, hasSuffix, rawSuffix] = digitMatch
    if (hasSuffix) return normalized
    return `${quartile}区${rawSuffix || ''}`.trim()
  }

  return normalized
}

const ReferencesPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { t } = useTranslation()
  const { project } = useProject(id)
  const dispatch = useAppDispatch()
  const activeMcpServers = useAppSelector((state) =>
    resolveEffectiveMCPServers(state.mcp.servers ?? [], state.mcp.builtinOverrides ?? {}).filter(
      (server) => server.isActive
    )
  )
  const { message: messageApi, modal } = App.useApp()
  const { width } = useWindowSize()
  const isWideScreen = width >= 1360

  const academicSearchEnabled = useMemo(
    () => activeMcpServers.some((server) => server.name === BuiltinMCPServerNames.academicSearch),
    [activeMcpServers]
  )
  const citationQaEnabled = useMemo(
    () => activeMcpServers.some((server) => server.name === BuiltinMCPServerNames.citationQa),
    [activeMcpServers]
  )
  const discoveryCapabilityReady = academicSearchEnabled && citationQaEnabled
  const projectResearchContext = useMemo(() => buildProjectResearchContext(project), [project])
  const routeView = searchParams.get('view')
  const routeQuery = String(searchParams.get('query') || '').trim()
  const routeAutoSearch = searchParams.get('autoSearch')
  const autoAiSearchKeyRef = useRef<string | null>(null)
  const pendingAutoAiSearchKeyRef = useRef<string | null>(null)

  const ensureDiscoveryCapabilityEnabled = useCallback(() => {
    dispatch(
      setMCPServerActive({
        id: getBuiltinMCPServerId(BuiltinMCPServerNames.academicSearch),
        isActive: true
      })
    )
    dispatch(
      setMCPServerActive({
        id: getBuiltinMCPServerId(BuiltinMCPServerNames.citationQa),
        isActive: true
      })
    )
  }, [dispatch])

  useTour({
    tourId: 'references',
    steps: getReferencesTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    if (window.localStorage.getItem(REFERENCES_ASSISTANT_MCP_ONBOARDING_KEY) === 'done') {
      return
    }

    window.localStorage.setItem(REFERENCES_ASSISTANT_MCP_ONBOARDING_KEY, 'done')
    ensureDiscoveryCapabilityEnabled()
  }, [ensureDiscoveryCapabilityEnabled])

  useEffect(() => {
    if (isWideScreen) {
      setAssistantDrawerOpen(false)
    }
  }, [isWideScreen])

  const clearAiDiscoverSyncTimeout = useCallback(() => {
    if (aiDiscoverSyncTimeoutRef.current != null && typeof window !== 'undefined') {
      window.clearTimeout(aiDiscoverSyncTimeoutRef.current)
      aiDiscoverSyncTimeoutRef.current = null
    }
  }, [])

  const applySyncedDiscoverState = useCallback(
    (state: ReferencesDiscoverSyncState) => {
      pendingAiDiscoverSyncRef.current = false
      clearAiDiscoverSyncTimeout()
      setViewMode('discover')
      setDiscoverQuery(state.query)
      setDiscoverStatusText(state.statusText)
      setDiscoverError(state.error)
      if (state.results.length === 0 || state.error) {
        setDiscoverResults(state.results)
        setDiscoverLoading(false)
        return
      }

      const requestSeq = Date.now()
      discoverRequestSeqRef.current = requestSeq
      setDiscoverResults([])
      setDiscoverLoading(true)
      void (async () => {
        const enrichedResults = await enrichReferenceDiscoveryJournalMetrics(state.results)
        if (discoverRequestSeqRef.current !== requestSeq) {
          return
        }
        setDiscoverResults(enrichedResults)
        setDiscoverLoading(false)
      })()
    },
    [clearAiDiscoverSyncTimeout]
  )

  useEffect(() => {
    if (!id) {
      return
    }

    const restored = loadReferencesDiscoverSyncState(id)
    if (restored) {
      applySyncedDiscoverState(restored)
    }

    return subscribeReferencesDiscoverSyncState(id, applySyncedDiscoverState)
  }, [applySyncedDiscoverState, id])

  useEffect(() => {
    return () => {
      clearAiDiscoverSyncTimeout()
    }
  }, [clearAiDiscoverSyncTimeout])

  const refs = useLiveQuery(async (): Promise<Reference[]> => {
    if (!id) {
      return []
    }

    return await db.references.where('projectId').equals(id).toArray()
  }, [id])

  const sortedRefs = useMemo(() => {
    if (!refs) {
      return refs
    }

    return [...refs].sort((left, right) => {
      if (right.importance !== left.importance) {
        return right.importance - left.importance
      }
      return String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
    })
  }, [refs])

  // 获取参考文献目录路径
  const getReferencesDir = useCallback(() => {
    if (!project?.dataPath) return null
    const sep = project.dataPath.includes('\\') ? '\\' : '/'
    return `${project.dataPath}${sep}references`
  }, [project?.dataPath])

  const [detailDrawer, setDetailDrawer] = useState(false)
  const [selectedRefSnapshot, setSelectedRef] = useState<Reference | null>(null)
  const selectedRefId = selectedRefSnapshot?.id
  const liveSelectedRef = useLiveQuery(
    () => (selectedRefId ? db.references.get(selectedRefId) : undefined),
    [selectedRefId]
  )
  const selectedRef = liveSelectedRef ?? selectedRefSnapshot
  const [editMode, setEditMode] = useState(false)
  const [smartImporting, setSmartImporting] = useState(false)
  const [batchImportOpen, setBatchImportOpen] = useState(false)
  const [batchSourceType, setBatchSourceType] = useState<CorpusImportSourceType>('pdf_folder')
  const [batchPreviewing, setBatchPreviewing] = useState(false)
  const [batchCommitting, setBatchCommitting] = useState(false)
  const [batchPreview, setBatchPreview] = useState<ReferenceCorpusImportBatch | null>(null)
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([])
  const [batchCommitResult, setBatchCommitResult] = useState<CorpusImportCommitResult | null>(null)
  const [batchZoteroDirectoryPath, setBatchZoteroDirectoryPath] = useState('')
  const [batchZoteroManualJsonAvailable, setBatchZoteroManualJsonAvailable] = useState(false)
  const [aiGenerating, setAiGenerating] = useState(false)
  const [renamingImage, setRenamingImage] = useState<{ index: number; name: string } | null>(null)
  const [viewMode, setViewMode] = useState<'library' | 'discover'>(() =>
    routeView === 'discover' ? 'discover' : 'library'
  )
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false)
  const [assistantCollapsed, setAssistantCollapsed] = useState(false)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const [discoverQuery, setDiscoverQuery] = useState(() => routeQuery)
  const [discoverLoading, setDiscoverLoading] = useState(false)
  const [discoverError, setDiscoverError] = useState('')
  const [discoverStatusText, setDiscoverStatusText] = useState('')
  const [discoverResults, setDiscoverResults] = useState<ReferenceDiscoveryItem[]>([])
  const [discoveringItemKey, setDiscoveringItemKey] = useState<string | null>(null)
  const [aiDiscoverModalOpen, setAiDiscoverModalOpen] = useState(false)
  const [aiDiscoverModalQuery, setAiDiscoverModalQuery] = useState('')
  const [aiDiscoverSourceModules, setAiDiscoverSourceModules] = useState<AiDiscoverModuleSelection[]>([])
  const batchPreviewRequestSeqRef = useRef(0)
  const discoverRequestSeqRef = useRef(0)
  const pendingAiDiscoverSyncRef = useRef(false)
  const aiDiscoverSyncTimeoutRef = useRef<number | null>(null)
  const [form] = Form.useForm()
  const {
    closeDialog: closeCreateReferenceModal,
    open: createOpen,
    openDialog: openCreateReferenceModal,
    pdfPath: manualReferencePdfPath,
    setPdfPath: setManualReferencePdfPath
  } = useManualReferenceDialog(form)
  const selectedReferenceChatId = selectedRef?.id
  const selectedReferenceChatTitle = selectedRef?.title
  const selectedReferenceChatContext = useMemo(
    () =>
      selectedReferenceChatId
        ? [
            {
              id: selectedReferenceChatId,
              label: selectedReferenceChatTitle || t('references.page.untitled_reference'),
              type: 'custom' as const
            }
          ]
        : undefined,
    [selectedReferenceChatId, selectedReferenceChatTitle, t]
  )
  const { queueInternalTask: queueInternalModuleTask } = useDeferredModuleChatSend({
    chatPanelRef,
    onShowChat: () => {
      if (!isWideScreen) {
        setAssistantDrawerOpen(true)
      }
    },
    ready: true
  })

  const suggestedDiscoverQuery = useMemo(
    () => projectResearchContext.discoveryQuery,
    [projectResearchContext.discoveryQuery]
  )
  const publicDatabaseMenuItems = useMemo<MenuProps['items']>(
    () =>
      PUBLIC_REFERENCE_DATABASES.map((database) => ({
        key: database.key,
        label: database.label
      })),
    []
  )
  const handleOpenPublicDatabase = useCallback<NonNullable<MenuProps['onClick']>>(
    ({ key }) => {
      const database = PUBLIC_REFERENCE_DATABASES.find((item) => item.key === key)
      if (!database) {
        return
      }

      const query = (discoverQuery || suggestedDiscoverQuery).trim()
      window.api.shell.openExternal(query ? database.searchUrl(query) : database.homeUrl)
    },
    [discoverQuery, suggestedDiscoverQuery]
  )

  const getAuthors = (ref: Reference): string[] => parseReferenceAuthors(ref.authorsJson)

  const getImagePaths = (ref: Reference): string[] => {
    if (ref.imagePathsJson) {
      try {
        const paths: string[] = JSON.parse(ref.imagePathsJson)
        if (paths.length > 0) return paths
      } catch {
        logger.warn('Failed to parse reference imagePathsJson', { refId: ref.id })
      }
    }

    if (ref.imagesDir && ref.imageCount && ref.imageCount > 0) {
      const sep = ref.imagesDir.includes('\\') ? '\\' : '/'
      return Array.from({ length: ref.imageCount }, (_, i) => `${ref.imagesDir}${sep}figure_${i + 1}.jpg`)
    }

    return []
  }

  const getReferenceCoverPath = useCallback((ref: Reference): string | null => {
    const firstImage = getImagePaths(ref)[0]
    return firstImage || null
  }, [])

  const getReferenceSourceLabel = useCallback(
    (ref: Reference): string => {
      const normalizedDoi = normalizeReferenceDoi(ref.doi)
      const normalizedSourceUrl = String(ref.sourceUrl || '').toLowerCase()
      if (normalizedSourceUrl.includes('arxiv.org') || normalizedDoi.includes('arxiv')) {
        return 'arXiv'
      }
      if (normalizedSourceUrl.includes('openalex.org')) {
        return 'OpenAlex'
      }
      if (normalizedDoi) {
        return 'DOI'
      }
      if (ref.venue) {
        return ref.venue
      }
      return t('references.page.source.local')
    },
    [t]
  )

  const getReferenceSourceColor = useCallback(
    (label: string): string => {
      if (label === 'arXiv') return 'volcano'
      if (label === 'OpenAlex') return 'cyan'
      if (label === 'DOI') return 'default'
      if (label === t('references.page.source.local')) return 'default'
      return 'default'
    },
    [t]
  )

  const getMarkdownPreviewPath = useCallback(
    (ref: Reference): string | null => ref.parsedMarkdownPath || ref.parsedTextPath || ref.mineruMarkdownPath || null,
    []
  )

  const getFileName = (filePath: string): string => {
    return filePath.split(/[\\/]/).pop() || filePath
  }

  const mergeReferencePatch = useCallback((existing: Reference, item: ReferenceDiscoveryItem): Partial<Reference> => {
    const patch = buildReferencePatchFromDiscovery(item)
    return {
      title: existing.title || patch.title,
      authorsJson: existing.authorsJson && existing.authorsJson !== '[]' ? existing.authorsJson : patch.authorsJson,
      abstract: existing.abstract || patch.abstract,
      aiSummary: existing.aiSummary || patch.aiSummary,
      year: existing.year || patch.year,
      venue: existing.venue || patch.venue,
      doi: existing.doi || patch.doi,
      sourceUrl: existing.sourceUrl || patch.sourceUrl
    }
  }, [])

  const upsertDiscoveredReferenceMetadata = useCallback(
    async (item: ReferenceDiscoveryItem): Promise<{ referenceId: string; mode: 'created' | 'updated' }> => {
      if (!id) {
        throw new Error(t('references.page.project_not_exist'))
      }

      const existing = findExistingReferenceMatch(sortedRefs, item)
      if (existing) {
        await db.references.update(existing.id, mergeReferencePatch(existing, item))
        return { referenceId: existing.id, mode: 'updated' }
      }

      const now = new Date().toISOString()
      const newId = uuid()
      await db.references.add({
        id: newId,
        projectId: id,
        title: item.title,
        authorsJson: item.authors.length > 0 ? JSON.stringify(item.authors) : '[]',
        abstract: item.abstract || '',
        aiSummary: item.aiContentSummary || undefined,
        importance: 5,
        year: item.year,
        venue: item.venue,
        doi: item.doi,
        sourceUrl: item.sourceUrl,
        createdAt: now
      })
      return { referenceId: newId, mode: 'created' }
    },
    [id, mergeReferencePatch, sortedRefs, t]
  )

  const existingDiscoverMatches = useMemo(() => {
    const map = new Map<string, Reference>()
    for (const item of discoverResults) {
      const match = findExistingReferenceMatch(sortedRefs, item)
      if (match) {
        map.set(item.id, match)
      }
    }
    return map
  }, [discoverResults, sortedRefs])

  const handleDiscoverSearch = useCallback(async () => {
    const query = (discoverQuery || suggestedDiscoverQuery).trim()
    if (!query) {
      messageApi.warning(t('references.discover.input_topic_first'))
      return
    }

    const requestSeq = Date.now()
    discoverRequestSeqRef.current = requestSeq
    setDiscoverLoading(true)
    setDiscoverError('')
    setDiscoverStatusText(t('references.discover.searching'))
    setDiscoverResults([])

    try {
      const items = await searchReferenceDiscovery(query, { limit: 12 })
      if (discoverRequestSeqRef.current !== requestSeq) {
        return
      }
      const enrichedItems = await enrichReferenceDiscoveryJournalMetrics(items)
      if (discoverRequestSeqRef.current !== requestSeq) {
        return
      }

      setDiscoverResults(enrichedItems)
      if (enrichedItems.length === 0) {
        setDiscoverError(t('references.discover.no_results'))
        setDiscoverStatusText('')
      } else {
        setDiscoverStatusText(t('references.discover.results_count', { count: enrichedItems.length }))
      }
    } catch (error) {
      logger.error('Failed to run aggregated reference discovery search', error as Error, { query })
      if (discoverRequestSeqRef.current !== requestSeq) {
        return
      }
      setDiscoverError(error instanceof Error ? error.message : t('references.discover.search_failed'))
      setDiscoverStatusText('')
    } finally {
      if (discoverRequestSeqRef.current === requestSeq) {
        setDiscoverLoading(false)
      }
    }
  }, [discoverQuery, messageApi, suggestedDiscoverQuery, t])

  const handleSaveDiscoveredMetadata = useCallback(
    async (item: ReferenceDiscoveryItem) => {
      setDiscoveringItemKey(item.id)
      try {
        const result = await upsertDiscoveredReferenceMetadata(item)
        messageApi.success(
          result.mode === 'updated'
            ? t('references.discover.metadata_completed')
            : t('references.discover.added_to_library')
        )
      } catch (error) {
        logger.error('Failed to save discovered reference metadata', error as Error, { item })
        messageApi.error(error instanceof Error ? error.message : t('references.discover.save_metadata_failed'))
      } finally {
        setDiscoveringItemKey(null)
      }
    },
    [messageApi, upsertDiscoveredReferenceMetadata, t]
  )

  const promptManualSourceDownload = useCallback(
    (item: ReferenceDiscoveryItem, failureMessage: string, mode: 'created' | 'updated') => {
      const prefix =
        mode === 'updated'
          ? t('references.discover.metadata_updated_prefix')
          : t('references.discover.metadata_added_prefix')
      const combinedMessage = `${prefix}；${failureMessage}`
      if (!item.sourceUrl) {
        messageApi.warning(combinedMessage)
        return
      }

      modal.confirm({
        title: t('references.discover.pdf_download_failed_title'),
        content: (
          <div>
            <div>{combinedMessage}</div>
            <div style={{ marginTop: 8, color: 'var(--color-text-2)' }}>
              {t('references.discover.pdf_download_failed_hint')}
            </div>
          </div>
        ),
        okText: t('references.discover.view_source'),
        cancelText: t('references.discover.got_it'),
        onOk: () => window.api.shell.openExternal(item.sourceUrl)
      })
    },
    [messageApi, modal, t]
  )
  const handleImportDiscoveredPdf = useCallback(
    async (item: ReferenceDiscoveryItem) => {
      if (!id) {
        return
      }

      setDiscoveringItemKey(item.id)
      let importMode: 'created' | 'updated' = 'updated'
      try {
        const existing = findExistingReferenceMatch(sortedRefs, item)
        const { referenceId, mode } = await upsertDiscoveredReferenceMetadata(item)
        importMode = mode
        const downloadResult = await downloadReferencePdfForReference({
          referenceId,
          doi: item.doi,
          title: item.title,
          sourceUrl: item.sourceUrl,
          pdfUrl: item.pdfUrl
        })

        if (downloadResult.success) {
          if (downloadResult.alreadySatisfied) {
            messageApi.success(
              mode === 'updated'
                ? t('references.discover.metadata_completed_existing_text')
                : t('references.discover.added_existing_text')
            )
          } else {
            messageApi.success(
              mode === 'updated'
                ? t('references.discover.pdf_downloaded_completed')
                : t('references.discover.pdf_downloaded_added')
            )
          }
        } else {
          const failureMessage = downloadResult.errorMessage || t('references.discover.no_oa_pdf')
          promptManualSourceDownload(item, failureMessage, mode)
        }

        if (existing && existing.id === selectedRef?.id) {
          const updated = await db.references.get(existing.id)
          if (updated) setSelectedRef(updated)
        }
      } catch (error) {
        logger.error('Failed to import discovered reference PDF', error as Error, { item })
        const failureMessage = error instanceof Error ? error.message : t('references.discover.import_pdf_failed')
        promptManualSourceDownload(item, failureMessage, importMode)
      } finally {
        setDiscoveringItemKey(null)
      }
    },
    [id, messageApi, promptManualSourceDownload, selectedRef?.id, sortedRefs, upsertDiscoveredReferenceMetadata, t]
  )

  const sendReferenceDownloadTaskToAssistant = useCallback(
    async (reference: Reference, reason?: string) => {
      if (!id) {
        return
      }

      setViewMode('discover')
      if (!isWideScreen) {
        setAssistantDrawerOpen(true)
      }

      const hasPdf = Boolean(reference.pdfPath)
      const hasMarkdown = Boolean(getMarkdownPreviewPath(reference) || reference.parsedText)

      const internalPrompt = [
        hasPdf && !hasMarkdown
          ? '请确认以下参考文献已挂接 PDF；如需要正文，请引导我进入文献解读页继续处理。'
          : '请为以下参考文献下载合法开放获取 PDF，并完成挂接。必须调用 references_download_pdf，不要只返回建议。',
        reason ? `触发原因：${reason}` : '',
        `refId: ${reference.id}`,
        `title: ${reference.title || 'Untitled'}`,
        reference.doi ? `doi: ${reference.doi}` : '',
        reference.sourceUrl ? `sourceUrl: ${reference.sourceUrl}` : '',
        hasPdf ? '当前状态：已有 PDF。' : '当前状态：缺少 PDF，请优先下载合法 OA PDF。',
        '如果没有找到合法 OA PDF，也要保留元数据，并明确失败原因与是否可重试。',
        '若下载或网页兜底失败，最终回复必须列出工具返回的 verificationUrls，至少包含 DOI/来源页/检索页中可用的链接，方便用户自行验证和手动下载。'
      ]
        .filter(Boolean)
        .join('\n')

      queueInternalModuleTask('请下载并解析这篇参考文献', internalPrompt, {
        includeCurrentContext: true
      })

      messageApi.info(
        hasPdf && !hasMarkdown
          ? t('references.discover.task_sent_with_pdf')
          : t('references.discover.task_sent_download')
      )
    },
    [getMarkdownPreviewPath, id, isWideScreen, messageApi, queueInternalModuleTask, t]
  )

  const handleOpenReferenceInterpretation = useCallback(
    (reference: Reference) => {
      if (!id) {
        return
      }

      if (!reference.pdfPath) {
        modal.confirm({
          title: t('references.discover.need_pdf_title'),
          content: t('references.discover.need_pdf_content'),
          okText: t('references.discover.send_to_assistant'),
          cancelText: t('references.discover.cancel'),
          onOk: async () => {
            await sendReferenceDownloadTaskToAssistant(reference, t('references.discover.reason_click_interpret'))
          }
        })
        return
      }

      navigate(buildReferenceViewerPath(id, reference.id, 'interpret'))
    },
    [id, modal, navigate, sendReferenceDownloadTaskToAssistant, t]
  )

  const openAiDiscoverModal = useCallback(async () => {
    const query = (discoverQuery || suggestedDiscoverQuery).trim()
    if (!query) {
      messageApi.warning(t('references.discover.input_topic_first'))
      return
    }

    if (!project?.dataPath) {
      logger.warn('Skipped opening AI discovery modal before project data path was ready', {
        projectId: id,
        query
      })
      return
    }

    setAiDiscoverModalQuery(query)
    setAiDiscoverModalOpen(true)
    setAiDiscoverSourceModules(
      AI_DISCOVER_SOURCE_MODULES.map((moduleType) => ({
        moduleType,
        items: [],
        selectedIds: new Set<string>(),
        loading: true,
        expanded: false
      }))
    )

    const loadedModules = await Promise.all(
      AI_DISCOVER_SOURCE_MODULES.map(async (moduleType): Promise<AiDiscoverModuleSelection> => {
        try {
          const items = await CrossModuleService.getModuleItems(moduleType, id || '')
          return {
            moduleType,
            items,
            selectedIds: new Set<string>(),
            loading: false,
            expanded: false
          }
        } catch (error) {
          logger.warn('Failed to load AI discovery source module items', {
            projectId: id,
            moduleType,
            error: error instanceof Error ? error.message : String(error)
          })
          return {
            moduleType,
            items: [],
            selectedIds: new Set<string>(),
            loading: false,
            expanded: false
          }
        }
      })
    )

    setAiDiscoverSourceModules(loadedModules)
  }, [discoverQuery, id, messageApi, project?.dataPath, suggestedDiscoverQuery, t])

  const toggleAiDiscoverModule = useCallback((moduleType: AiDiscoverSourceModuleType, checked: boolean) => {
    setAiDiscoverSourceModules((prev) =>
      prev.map((module) => {
        if (module.moduleType !== moduleType) return module
        return {
          ...module,
          selectedIds: checked ? new Set(module.items.map((item) => item.id)) : new Set<string>(),
          expanded: checked || module.expanded
        }
      })
    )
  }, [])

  const toggleAiDiscoverItem = useCallback(
    (moduleType: AiDiscoverSourceModuleType, itemId: string, checked: boolean) => {
      setAiDiscoverSourceModules((prev) =>
        prev.map((module) => {
          if (module.moduleType !== moduleType) return module
          const selectedIds = new Set(module.selectedIds)
          if (checked) {
            selectedIds.add(itemId)
          } else {
            selectedIds.delete(itemId)
          }
          return { ...module, selectedIds }
        })
      )
    },
    []
  )

  const toggleAiDiscoverModuleExpanded = useCallback((moduleType: AiDiscoverSourceModuleType) => {
    setAiDiscoverSourceModules((prev) =>
      prev.map((module) => (module.moduleType === moduleType ? { ...module, expanded: !module.expanded } : module))
    )
  }, [])

  const aiDiscoverSelectedSources = useMemo(
    () =>
      aiDiscoverSourceModules
        .map(
          (module): AiDiscoverSelectedSource => ({
            moduleType: module.moduleType,
            items: module.items.filter((item) => module.selectedIds.has(item.id))
          })
        )
        .filter((source) => source.items.length > 0),
    [aiDiscoverSourceModules]
  )

  const aiDiscoverCanSearch = aiDiscoverModalQuery.trim().length > 0

  const handleAiDiscoverSearch = useCallback(
    async (forcedQuery?: string, selectedSources?: AiDiscoverSelectedSource[]): Promise<boolean> => {
      const query = (forcedQuery || discoverQuery || suggestedDiscoverQuery).trim()
      if (!query) {
        messageApi.warning(t('references.discover.input_topic_first'))
        return false
      }

      if (!project?.dataPath) {
        logger.warn('Skipped AI discovery search before project data path was ready', {
          projectId: id,
          query
        })
        return false
      }

      ensureDiscoveryCapabilityEnabled()
      pendingAiDiscoverSyncRef.current = true
      clearAiDiscoverSyncTimeout()
      setViewMode('discover')
      setDiscoverError('')
      setDiscoverLoading(true)
      setDiscoverStatusText(t('references.discover.ai_sent'))

      if (typeof window !== 'undefined') {
        aiDiscoverSyncTimeoutRef.current = window.setTimeout(() => {
          if (!pendingAiDiscoverSyncRef.current) {
            return
          }
          pendingAiDiscoverSyncRef.current = false
          aiDiscoverSyncTimeoutRef.current = null
          setDiscoverLoading(false)
          setDiscoverStatusText('')
        }, 30000)
      }

      const sourceLines = (selectedSources || [])
        .filter((source) => source.items.length > 0)
        .map((source) => {
          const itemLines = source.items
            .map((item) => `- ${item.name}（ID: ${item.id}，类型: ${item.type}）`)
            .join('\n')
          return `### ${AI_DISCOVER_MODULE_LABELS[source.moduleType]}\n${itemLines}`
        })
      const selectedSourceSection =
        sourceLines.length > 0
          ? ['## 本轮参考来源模块与子项', sourceLines.join('\n\n')].join('\n')
          : '## 本轮参考来源模块与子项\n- 未显式选择来源模块；请基于项目研究上下文与已有参考文献检索。'
      const selectedSourceReadRule =
        sourceLines.length > 0
          ? [
              '## 选中来源读取要求',
              '- 本轮已经选择了来源模块子项；在调用 search_papers 前，必须先调用 EasyIdea Domain 工具读取这些来源内容。',
              '- 如果来源包含一秒灵感 Map ID，优先调用 idea_get_main_branch 读取主支路；必要时再调用 idea_get_all_nodes 或 idea_get_subtree 补充上下文。',
              '- 不要只根据检索内容直接搜索；推荐理由、内容概览和相关性分必须体现所选来源内容。'
            ].join('\n')
          : ''
      const visiblePrompt = buildAiDiscoverVisiblePrompt(query, selectedSources || [])

      const internalPrompt = [
        `请在 references 页执行一次 AI 搜索，优先检索：${query}。`,
        `检索内容：${query}`,
        selectedSourceSection,
        selectedSourceReadRule,
        '请先调用工具读取上述来源模块与子项，再结合项目研究上下文构造检索词；如果某个来源读取失败，继续检索并在回复里简要说明。',
        projectResearchContext.promptText ? `研究上下文：\n${projectResearchContext.promptText}` : '',
        '请调用 search_papers 检索真实论文，并把候选论文同步到左侧列表。',
        '调用 references_discover_sync_results 时，每条候选除 title、authors、year、venue、abstract、sourceUrl、pdfUrl、doi、citationCount 外，必须尽量补充 aiRecommendationReason、aiContentSummary、relevanceScore。',
        'aiRecommendationReason 要说明为什么推荐；aiContentSummary 要概括该文献主要讲什么；relevanceScore 必须是 0-100 的整数，表示与本次检索内容和所选模块上下文的相关性。',
        '这轮只做推荐，不要直接加入文献。',
        '最后问我是否需要加入某篇或全部，并提醒我也可以直接点击左侧按钮加入。'
      ]
        .filter(Boolean)
        .join('\n\n')

      queueInternalModuleTask(visiblePrompt, internalPrompt, {
        includeCurrentContext: true,
        selectedSkills: [BUILTIN_REFERENCES_WORKFLOW_SKILL]
      })

      return true
    },
    [
      discoverQuery,
      clearAiDiscoverSyncTimeout,
      ensureDiscoveryCapabilityEnabled,
      id,
      messageApi,
      project?.dataPath,
      projectResearchContext.promptText,
      queueInternalModuleTask,
      suggestedDiscoverQuery,
      t
    ]
  )

  const handleConfirmAiDiscoverModal = useCallback(async () => {
    const query = aiDiscoverModalQuery.trim()
    if (!query) {
      messageApi.warning(t('references.discover.query_empty'))
      return
    }

    const sent = await handleAiDiscoverSearch(query, aiDiscoverSelectedSources)
    if (sent) {
      setAiDiscoverModalOpen(false)
    }
  }, [aiDiscoverModalQuery, aiDiscoverSelectedSources, handleAiDiscoverSearch, messageApi, t])

  useEffect(() => {
    if (routeView === 'discover') {
      setViewMode('discover')
    }
    if (routeQuery) {
      setDiscoverQuery(routeQuery)
    }
  }, [routeQuery, routeView])

  useEffect(() => {
    if (routeView !== 'discover' || routeAutoSearch !== 'ai' || !project?.dataPath) {
      return
    }

    const effectiveQuery = (routeQuery || suggestedDiscoverQuery).trim()
    if (!effectiveQuery) {
      return
    }

    // 不再要求面板已有具体 session：新建项目（首页"推荐文献"创建后跳转）此时没有任何会话，
    // assistantSessionReady 永远为 false 会导致自动推荐永远不发出。useDeferredModuleChatSend
    // 已经能正确处理就绪态（含 freshSessionPending 的新会话），由它统一兜底重试与发送即可。
    if (viewMode !== 'discover') {
      setViewMode('discover')
      if (discoverQuery !== effectiveQuery) {
        setDiscoverQuery(effectiveQuery)
      }
      return
    }

    const nextKey = `${id || ''}:${effectiveQuery}`
    if (autoAiSearchKeyRef.current === nextKey || pendingAutoAiSearchKeyRef.current === nextKey) {
      return
    }

    pendingAutoAiSearchKeyRef.current = nextKey
    ensureDiscoveryCapabilityEnabled()
    if (discoverQuery !== effectiveQuery) {
      setDiscoverQuery(effectiveQuery)
    }

    void (async () => {
      const sent = await handleAiDiscoverSearch(effectiveQuery)
      if (sent) {
        autoAiSearchKeyRef.current = nextKey
        const nextParams = new URLSearchParams(searchParams)
        nextParams.delete('autoSearch')
        setSearchParams(nextParams, { replace: true })
      }
      if (pendingAutoAiSearchKeyRef.current === nextKey) {
        pendingAutoAiSearchKeyRef.current = null
      }
    })()
  }, [
    autoAiSearchKeyRef,
    discoverQuery,
    ensureDiscoveryCapabilityEnabled,
    handleAiDiscoverSearch,
    id,
    project?.dataPath,
    routeAutoSearch,
    routeQuery,
    routeView,
    searchParams,
    setSearchParams,
    suggestedDiscoverQuery,
    viewMode
  ])

  // Open detail view
  const openDetail = useCallback((ref: Reference) => {
    setSelectedRef(ref)
    setDetailDrawer(true)
    setEditMode(false)
  }, [])

  const handleReferenceCardClick = useCallback(
    (reference: Reference) => {
      if (reference.pdfPath) {
        handleOpenReferenceInterpretation(reference)
        return
      }

      openDetail(reference)
    },
    [handleOpenReferenceInterpretation, openDetail]
  )

  // Create reference
  const handleCreate = useCallback(async () => {
    if (!id) return
    try {
      const values = await form.validateFields()
      const referenceId = uuid()
      const ref: Reference = {
        id: referenceId,
        projectId: id,
        title: values.title,
        authorsJson: values.authors ? JSON.stringify(values.authors.split(',').map((a: string) => a.trim())) : '[]',
        abstract: values.abstract || '',
        importance: manualReferenceImportance(values.importance),
        bibtex: values.bibtex || '',
        sourceUrl: values.sourceUrl || '',
        createdAt: new Date().toISOString()
      }
      await db.references.add(ref)
      if (manualReferencePdfPath) {
        try {
          await attachPdfToReference({
            referenceId,
            pdfPath: manualReferencePdfPath,
            projectDataPath: project?.dataPath
          })
        } catch (error) {
          await db.references.delete(referenceId).catch(() => undefined)
          throw error
        }
      }
      closeCreateReferenceModal()
      messageApi.success(t('references.created', '添加成功'))
    } catch (error) {
      logger.error('Failed to create reference', error as Error)
      messageApi.error(error instanceof Error ? error.message : t('references.importFailed', '导入失败'))
    }
  }, [closeCreateReferenceModal, form, id, manualReferencePdfPath, messageApi, project?.dataPath, t])

  const handleSelectManualReferencePdf = useCallback(async () => {
    const filePath = await window.api.select({
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (filePath) {
      setManualReferencePdfPath(filePath)
    }
  }, [])

  // Update reference
  const handleUpdate = useCallback(async () => {
    if (!selectedRef) return
    try {
      const values = await form.validateFields()
      // Importance > 7 requires PDF
      if (values.importance > 7 && !selectedRef.pdfPath) {
        messageApi.warning(t('references.page.importance_high_requires_pdf'))
        return
      }
      await db.references.update(selectedRef.id, {
        title: values.title,
        authorsJson: values.authors
          ? JSON.stringify(values.authors.split(',').map((a: string) => a.trim()))
          : selectedRef.authorsJson,
        abstract: values.abstract || '',
        importance: values.importance,
        bibtex: values.bibtex || '',
        sourceUrl: values.sourceUrl || ''
      })
      const updated = await db.references.get(selectedRef.id)
      if (updated) setSelectedRef(updated)
      setEditMode(false)
      messageApi.success(t('common.saved', '已保存'))
    } catch (error) {
      logger.error('Failed to update reference', error as Error)
    }
  }, [form, messageApi, selectedRef, t])

  // Delete reference
  const handleDelete = useCallback(
    async (refId: string) => {
      await db.references.delete(refId)
      if (selectedRef?.id === refId) {
        setDetailDrawer(false)
        setSelectedRef(null)
      }
      messageApi.success(t('common.delete_success', '删除成功'))
    },
    [messageApi, selectedRef, t]
  )

  const handleSimpleImportPdf = useCallback(async () => {
    if (!id) return
    try {
      const filePath = await window.api.select({
        properties: ['openFile'],
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (!filePath) return

      setSmartImporting(true)
      messageApi.info(t('references.smartImporting', '正在导入 PDF...'))
      const { reference } = await lazyImportPdfReference({
        projectId: id,
        pdfPath: filePath,
        projectDataPath: project?.dataPath,
        importance: 5
      })
      messageApi.success(t('references.smartImportSuccess', 'PDF 已加入参考文献'))
      navigate(buildReferenceViewerPath(id, reference.id, 'interpret'))
    } catch (error) {
      logger.error('Failed to import PDF', error as Error)
      messageApi.error(t('references.smartImportFailed', 'PDF 导入失败'))
    } finally {
      setSmartImporting(false)
    }
  }, [id, messageApi, navigate, project?.dataPath, t])

  const openBatchImportModal = useCallback(() => {
    batchPreviewRequestSeqRef.current += 1
    setBatchSourceType('pdf_folder')
    setBatchPreview(null)
    setBatchSelectedIds([])
    setBatchCommitResult(null)
    setBatchPreviewing(false)
    setBatchZoteroManualJsonAvailable(false)
    setBatchZoteroDirectoryPath('')
    setBatchImportOpen(true)
  }, [])

  const getBatchSourceLabel = useCallback(
    (sourceType: CorpusImportSourceType): string => {
      if (sourceType === 'zotero_json') return 'Zotero'
      return t('references.batch.source_pdf_file')
    },
    [t]
  )

  const batchImportedCandidateIds = useMemo(
    () =>
      new Set(
        (batchPreview?.commitResult?.records || [])
          .filter((record) => record.action !== 'failed' && Boolean(record.referenceId))
          .map((record) => record.candidateId)
      ),
    [batchPreview?.commitResult?.records]
  )

  const batchSelectableCandidateIds = useMemo(
    () =>
      new Set(
        (batchPreview?.candidates || [])
          .filter((candidate) => candidate.canCommit && !batchImportedCandidateIds.has(candidate.id))
          .map((candidate) => candidate.id)
      ),
    [batchImportedCandidateIds, batchPreview?.candidates]
  )

  const batchSelectedImportableIds = useMemo(
    () => batchSelectedIds.filter((candidateId) => batchSelectableCandidateIds.has(candidateId)),
    [batchSelectableCandidateIds, batchSelectedIds]
  )

  const batchImportedCount = batchImportedCandidateIds.size

  const getBatchStatusTag = useCallback(
    (candidate: CorpusImportCandidate, imported: boolean) => {
      if (imported) return <Tag color="success">{t('references.batch.status_imported')}</Tag>
      if (candidate.status === 'failed') return <Tag color="red">{t('references.batch.status_failed')}</Tag>
      if (candidate.status === 'duplicate') return <Tag color="gold">{t('references.batch.status_duplicate')}</Tag>
      if (candidate.status === 'metadata_pending')
        return <Tag color="orange">{t('references.batch.status_metadata_pending')}</Tag>
      return <Tag color="blue">{t('references.batch.status_importable')}</Tag>
    },
    [t]
  )

  const previewBatchImport = useCallback(
    async (request: {
      sourcePath: string
      sourcePaths?: string[]
      sourceType: CorpusImportSourceType
      zoteroItems?: Parameters<typeof previewReferenceCorpusImport>[0]['zoteroItems']
    }) => {
      if (!id || !project?.dataPath) {
        messageApi.error(t('references.batch.path_not_ready'))
        return null
      }

      const requestSeq = ++batchPreviewRequestSeqRef.current
      setBatchPreviewing(true)
      setBatchCommitResult(null)
      try {
        const batch = await previewReferenceCorpusImport({
          projectId: id,
          projectDataPath: project.dataPath,
          sourceType: request.sourceType,
          sourcePath: request.sourcePath,
          sourcePaths: request.sourcePaths,
          zoteroItems: request.zoteroItems
        })
        if (batchPreviewRequestSeqRef.current !== requestSeq) {
          return batch
        }
        setBatchPreview(batch)
        setBatchSelectedIds(
          batch.candidates.filter((candidate) => candidate.canCommit).map((candidate) => candidate.id)
        )
        messageApi.success(
          t('references.batch.preview_generated', {
            importable: batch.summary.importable,
            total: batch.summary.total
          })
        )
        return batch
      } catch (error) {
        if (batchPreviewRequestSeqRef.current !== requestSeq) {
          return null
        }
        logger.error('Failed to preview reference corpus import', error as Error, {
          sourceType: request.sourceType
        })
        messageApi.error(error instanceof Error ? error.message : t('references.batch.preview_failed'))
        return null
      } finally {
        if (batchPreviewRequestSeqRef.current === requestSeq) {
          setBatchPreviewing(false)
        }
      }
    },
    [id, messageApi, project?.dataPath, t]
  )

  const previewManualZoteroJson = useCallback(async () => {
    const requestSeq = ++batchPreviewRequestSeqRef.current
    const sourcePath = await window.api.select({
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })

    if (batchPreviewRequestSeqRef.current !== requestSeq) return null
    if (!sourcePath) return null
    setBatchZoteroDirectoryPath((current) => current || getParentDirectoryPath(sourcePath))

    return previewBatchImport({
      sourceType: 'zotero_json',
      sourcePath
    })
  }, [previewBatchImport])

  const handleRunBatchPreview = useCallback(async () => {
    if (!id || !project?.dataPath) {
      messageApi.error(t('references.batch.path_not_ready'))
      return
    }

    const requestSeq = ++batchPreviewRequestSeqRef.current
    const requestedSourceType = batchSourceType
    if (batchSourceType === 'zotero_json') {
      setBatchPreviewing(true)
      setBatchCommitResult(null)
      setBatchZoteroManualJsonAvailable(false)
      try {
        const zoteroResult = await window.api.references.readZoteroLocalLibrary()
        if (batchPreviewRequestSeqRef.current !== requestSeq || requestedSourceType !== 'zotero_json') {
          return
        }
        const zoteroItems = zoteroResult.items || []
        setBatchZoteroDirectoryPath(zoteroResult.dataDir || getParentDirectoryPath(zoteroResult.sourcePath) || '')
        if (zoteroResult.success && zoteroItems.length > 0) {
          setBatchPreviewing(false)
          await previewBatchImport({
            sourceType: 'zotero_json',
            sourcePath:
              zoteroResult.source === 'sqlite_snapshot'
                ? t('references.batch.zotero_snapshot_prefix', { path: zoteroResult.sourcePath || '' })
                : t('references.batch.zotero_local_library'),
            zoteroItems
          })
          if (batchPreviewRequestSeqRef.current === requestSeq + 1 && zoteroResult.warnings?.length) {
            messageApi.info(t('references.batch.zotero_snapshot_done'))
          }
          return
        }

        setBatchPreviewing(false)
        setBatchZoteroManualJsonAvailable(true)
        messageApi.warning(t('references.batch.zotero_select_json'))
        await previewManualZoteroJson()
        return
      } catch (error) {
        if (batchPreviewRequestSeqRef.current !== requestSeq || requestedSourceType !== 'zotero_json') {
          return
        }
        logger.warn('Failed to read Zotero local library automatically', {
          error: error instanceof Error ? error.message : String(error)
        })
        setBatchPreviewing(false)
        setBatchZoteroManualJsonAvailable(true)
        messageApi.warning(t('references.batch.zotero_read_failed'))
        await previewManualZoteroJson()
        return
      }
    }

    const selectedFiles = await window.api.file.select({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (batchPreviewRequestSeqRef.current !== requestSeq || requestedSourceType !== batchSourceType) {
      return
    }
    const sourcePaths = (selectedFiles || []).map((file) => file.path).filter(Boolean)
    if (sourcePaths.length === 0) {
      return
    }

    await previewBatchImport({
      sourceType: batchSourceType,
      sourcePath:
        sourcePaths.length === 1 ? sourcePaths[0] : t('references.batch.files_selected', { count: sourcePaths.length }),
      sourcePaths
    })
  }, [batchSourceType, id, messageApi, previewBatchImport, previewManualZoteroJson, project?.dataPath, t])

  const handleCommitBatchImport = useCallback(async () => {
    if (!id || !project?.dataPath || !batchPreview) return

    const selectedCandidateIds = batchSelectedImportableIds
    if (selectedCandidateIds.length === 0) {
      messageApi.warning(t('references.batch.select_one_candidate'))
      return
    }

    setBatchCommitting(true)
    try {
      const result = await commitReferenceCorpusImport({
        projectId: id,
        projectDataPath: project.dataPath,
        batchId: batchPreview.id,
        selectedCandidateIds,
        parsePdf: false,
        overwriteExisting: false
      })
      setBatchCommitResult(result)
      const mergedCommitResult = mergeBatchCommitRecords(batchPreview.commitResult, result)
      const refreshedBatch = {
        ...batchPreview,
        commitResult: mergedCommitResult,
        commitResultPath: `${batchPreview.artifactDir}${batchPreview.artifactDir.includes('\\') ? '\\' : '/'}commit_result.json`
      }
      setBatchPreview(refreshedBatch)
      const importedIds = new Set(
        result.records
          .filter((record) => record.action !== 'failed' && Boolean(record.referenceId))
          .map((record) => record.candidateId)
      )
      setBatchSelectedIds((current) => current.filter((candidateId) => !importedIds.has(candidateId)))
      messageApi.success(
        t('references.batch.commit_done', {
          created: result.created,
          updated: result.updated,
          skipped: result.skipped
        })
      )
    } catch (error) {
      logger.error('Failed to commit reference corpus import', error as Error, {
        batchId: batchPreview.id
      })
      messageApi.error(error instanceof Error ? error.message : t('references.batch.commit_failed'))
    } finally {
      setBatchCommitting(false)
    }
  }, [batchPreview, batchSelectedImportableIds, id, messageApi, project?.dataPath, t])

  // Upload PDF to existing reference
  const handleUploadPdf = useCallback(async () => {
    if (!selectedRef) return
    try {
      const filePath = await window.api.select({
        properties: ['openFile'],
        filters: [{ name: 'PDF', extensions: ['pdf'] }]
      })
      if (!filePath) return

      await attachPdfToReference({
        referenceId: selectedRef.id,
        pdfPath: filePath,
        projectDataPath: project?.dataPath,
        clearParsedAssets: true
      })
      const updated = await db.references.get(selectedRef.id)
      if (updated) setSelectedRef(updated)
      messageApi.success(t('references.pdfAdded', 'PDF已关联'))
    } catch (error) {
      logger.error('Failed to upload PDF', error as Error)
    }
  }, [messageApi, project?.dataPath, selectedRef, t])

  // 自动下载失败时：内置浏览器打开文章页，用户手动下载后自动关联
  const handleOpenLandingPage = useCallback(async () => {
    if (!selectedRef) return
    const referenceId = selectedRef.id
    if (!buildReferenceLandingPageUrl(selectedRef)) {
      messageApi.warning(t('references.page.landing_page_unavailable'))
      return
    }
    messageApi.info(t('references.page.landing_page_hint'))
    try {
      const result = await openReferenceLandingPageForManualDownload(referenceId)
      if (result.status === 'attached') {
        const updated = await db.references.get(referenceId)
        if (updated) setSelectedRef((current) => (current?.id === referenceId ? updated : current))
        messageApi.success(t('references.page.landing_page_attached'))
      } else if (result.status === 'no_pdf') {
        messageApi.info(t('references.page.landing_page_no_pdf'))
      } else {
        messageApi.warning(result.message || t('references.page.landing_page_unavailable'))
      }
    } catch (error) {
      logger.error('Failed to open reference landing page', error as Error)
    }
  }, [messageApi, selectedRef, t])

  // Generate AI summary
  const handleAISummary = useCallback(async () => {
    if (!selectedRef) return
    setAiGenerating(true)
    try {
      // 获取文献文本内容（优先从文件读取完整文本）
      let paperContent = ''
      if (selectedRef.parsedTextPath) {
        try {
          paperContent = await window.api.fs.readText(selectedRef.parsedTextPath)
        } catch {
          paperContent = selectedRef.parsedText || ''
        }
      } else {
        paperContent = selectedRef.parsedText || ''
      }

      if (!paperContent || paperContent.length < 50) {
        messageApi.warning(t('references.page.text_insufficient'))
        return
      }

      // 截取前8000字符避免token过长
      const truncated = paperContent.substring(0, 8000)

      const result = await EasyIdeaAiService.generate({
        systemPrompt: `你是一个专业的学术论文分析助手。请对以下论文内容生成一份结构化的中文总结，包括：
- 研究背景与动机
- 核心方法/贡献
- 主要实验结果
- 局限性与未来方向

总结应简洁准确，控制在300-500字。`,
        userPrompt: `论文标题：${selectedRef.title || '未知'}\n\n论文内容：\n${truncated}`,
        projectId: id,
        moduleKey: 'references',
        stream: false,
        allowLegacyFallback: false
      })

      if (result.error) {
        throw result.error
      }

      const summary = result.text || ''
      if (!summary) {
        messageApi.error(t('references.page.ai_no_content'))
        return
      }

      await db.references.update(selectedRef.id, { aiSummary: summary })
      const updated = await db.references.get(selectedRef.id)
      if (updated) setSelectedRef(updated)
      messageApi.success(t('references.summaryGenerated', 'AI摘要已生成'))
    } catch (error) {
      logger.error('Failed to generate summary', error as Error)
      messageApi.error(t('references.summaryFailed', '生成失败'))
    } finally {
      setAiGenerating(false)
    }
  }, [id, messageApi, selectedRef, t])

  // Rename image file
  const handleRenameImage = useCallback(
    async (oldPath: string, newName: string, index: number) => {
      if (!selectedRef) return
      try {
        const dir = oldPath.substring(0, oldPath.lastIndexOf(oldPath.includes('\\') ? '\\' : '/'))
        const sep = dir.includes('\\') ? '\\' : '/'
        const ext = oldPath.substring(oldPath.lastIndexOf('.'))
        const newFileName = newName.endsWith(ext) ? newName : newName + ext
        const newPath = `${dir}${sep}${newFileName}`
        if (newPath === oldPath) {
          setRenamingImage(null)
          return
        }
        await window.api.file.rename(oldPath, newFileName)
        // Update paths in DB
        const paths = getImagePaths(selectedRef)
        paths[index] = newPath
        await db.references.update(selectedRef.id, { imagePathsJson: JSON.stringify(paths) })
        const updated = await db.references.get(selectedRef.id)
        if (updated) setSelectedRef(updated)
        setRenamingImage(null)
        messageApi.success(t('references.page.renamed'))
      } catch (error) {
        logger.error('Failed to rename image', error as Error)
        messageApi.error(t('references.page.rename_failed'))
      }
    },
    [messageApi, selectedRef, t]
  )

  // 手动添加图片到文献
  const handleAddImages = useCallback(async () => {
    if (!selectedRef) return
    try {
      const filePath = await window.api.select({
        properties: ['openFile'],
        filters: [
          { name: t('references.page.image_filter'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'] }
        ]
      })
      if (!filePath) return

      const refsDir = getReferencesDir()
      if (!refsDir) {
        messageApi.error(t('references.page.data_path_not_set'))
        return
      }

      const sep = refsDir.includes('\\') ? '\\' : '/'
      const imagesDir = selectedRef.imagesDir || `${refsDir}${sep}${selectedRef.id}_images`
      await window.api.file.mkdir(imagesDir).catch(() => {})

      const existingPaths = getImagePaths(selectedRef)
      const fileName = filePath.split(/[\\/]/).pop() || `image_${Date.now()}.png`
      const destPath = `${imagesDir}${sep}${fileName}`
      // 读取源文件并写入图片目录
      const data = await window.api.fs.read(filePath)
      await window.api.file.write(destPath, data)
      const newPaths = [...existingPaths, destPath]

      await db.references.update(selectedRef.id, {
        imagesDir,
        imageCount: newPaths.length,
        imagePathsJson: JSON.stringify(newPaths)
      })
      const updated = await db.references.get(selectedRef.id)
      if (updated) setSelectedRef(updated)
      messageApi.success(t('references.page.image_added'))
    } catch (error) {
      logger.error('Failed to add images', error as Error)
      messageApi.error(t('references.page.add_image_failed'))
    }
  }, [getReferencesDir, messageApi, selectedRef, t])
  const startEdit = useCallback(() => {
    if (!selectedRef) return
    form.setFieldsValue({
      title: selectedRef.title,
      authors: getAuthors(selectedRef).join(', '),
      abstract: selectedRef.abstract,
      importance: selectedRef.importance,
      bibtex: selectedRef.bibtex,
      sourceUrl: selectedRef.sourceUrl
    })
    setEditMode(true)
  }, [selectedRef, form])

  // Get importance color
  const getImportanceColor = (importance: number) => {
    if (importance >= 8) return 'red'
    if (importance >= 6) return 'orange'
    if (importance >= 4) return 'cyan'
    return 'default'
  }

  const openReferenceViewer = useCallback(
    (referenceId: string, tab?: ReferenceViewerTabKey) => {
      if (!id) {
        return
      }

      navigate(buildReferenceViewerPath(id, referenceId, tab))
    },
    [id, navigate]
  )

  return (
    <Container>
      <WorkspaceLayout $assistantCollapsed={isWideScreen && assistantCollapsed}>
        <WorkspaceMain data-tour="references-list">
          <Header>
            <HeaderTitleGroup>
              <h3 style={{ margin: 0 }}>{t('projects.modules.references', '参考文献')}</h3>
              <HeaderSubtitle>{t('references.page.header_subtitle')}</HeaderSubtitle>
            </HeaderTitleGroup>
            <HeaderActions>
              <Dropdown
                menu={{ items: publicDatabaseMenuItems, onClick: handleOpenPublicDatabase }}
                placement="bottomRight"
                trigger={['click']}>
                <Button icon={<GlobeHemisphereWest size={14} />}>{t('references.page.public_databases')}</Button>
              </Dropdown>
              {!isWideScreen && (
                <Button icon={<ChatCircle size={14} />} onClick={() => setAssistantDrawerOpen(true)}>
                  {t('references.page.assistant')}
                </Button>
              )}
            </HeaderActions>
          </Header>
          <WorkspaceTabs
            activeKey={viewMode}
            onChange={(key) => {
              const nextMode = key as 'library' | 'discover'
              setViewMode(nextMode)
              if (nextMode === 'discover' && !discoverQuery && suggestedDiscoverQuery) {
                setDiscoverQuery(suggestedDiscoverQuery)
              }
            }}
            items={[
              {
                key: 'library',
                label: (
                  <TabLabel>
                    <TabIconBubble>
                      <FileText size={14} weight="duotone" />
                    </TabIconBubble>
                    {t('references.page.my_references')}
                    <TabCount>{sortedRefs?.length ?? 0}</TabCount>
                  </TabLabel>
                ),
                children: (
                  <Content>
                    <LibraryToolbar>
                      <div>
                        <ListSectionTitle>{t('references.page.my_references')}</ListSectionTitle>
                        <ListSectionHint>{t('references.page.my_references_hint')}</ListSectionHint>
                      </div>
                      <LibraryActionGroup>
                        <Tooltip title={t('references.page.batch_import_tooltip')}>
                          <Button icon={<ListChecks size={14} />} onClick={openBatchImportModal}>
                            {t('references.page.batch_import')}
                          </Button>
                        </Tooltip>
                        <Tooltip title={t('references.page.import_pdf_tooltip')}>
                          <Button
                            data-tour="references-import-btn"
                            icon={smartImporting ? <SpinnerGap size={14} className="spin" /> : <UploadIcon size={14} />}
                            onClick={handleSimpleImportPdf}
                            loading={smartImporting}>
                            {t('references.page.import_pdf')}
                          </Button>
                        </Tooltip>
                        <Button
                          icon={<Plus size={14} />}
                          onClick={openCreateReferenceModal}
                          data-tour="references-add-btn">
                          {t('references.add', '手动添加文献')}
                        </Button>
                      </LibraryActionGroup>
                    </LibraryToolbar>
                    {!sortedRefs || sortedRefs.length === 0 ? (
                      <DiscoverStateCard>
                        <EmptyStateIllustration name="references" height={120} />
                        <div>{t('references.page.empty_library')}</div>
                      </DiscoverStateCard>
                    ) : (
                      <RefGrid>
                        {sortedRefs.map((ref) => {
                          const coverPath = getReferenceCoverPath(ref)
                          const sourceLabel = getReferenceSourceLabel(ref)
                          const authorList = getAuthors(ref)
                          return (
                            <RefCard key={ref.id} onClick={() => handleReferenceCardClick(ref)}>
                              <RefCoverSection>
                                {coverPath ? (
                                  <RefCoverImage
                                    src={toFileRenderUri(coverPath)}
                                    alt={ref.title || 'reference-cover'}
                                  />
                                ) : (
                                  <RefCoverFallback>
                                    <FileText size={28} weight="duotone" />
                                    <RefCoverFallbackInitial>
                                      {(ref.title || 'R').trim().charAt(0).toUpperCase() || 'R'}
                                    </RefCoverFallbackInitial>
                                    <RefCoverHint>{sourceLabel}</RefCoverHint>
                                  </RefCoverFallback>
                                )}
                              </RefCoverSection>
                              <RefBody>
                                <RefHeader>
                                  <RefTitleBlock>
                                    <RefTitle>{ref.title || 'Untitled'}</RefTitle>
                                    {authorList.length > 0 && (
                                      <RefAuthors>
                                        {authorList.slice(0, 4).join(', ')}
                                        {authorList.length > 4 ? ' et al.' : ''}
                                      </RefAuthors>
                                    )}
                                  </RefTitleBlock>
                                  <RefScoreBadge $tone={getImportanceColor(ref.importance)}>
                                    <Star size={12} weight="fill" />
                                    <span>{ref.importance}/10</span>
                                  </RefScoreBadge>
                                </RefHeader>
                                {(ref.year || ref.venue || ref.doi || sourceLabel) && (
                                  <RefSourceRow>
                                    {ref.year && <Tag>{ref.year}</Tag>}
                                    {ref.venue && <Tag>{ref.venue}</Tag>}
                                    {ref.doi && (
                                      <Tag title={ref.doi}>
                                        DOI: {normalizeReferenceDoi(ref.doi).slice(0, 24)}
                                        {normalizeReferenceDoi(ref.doi).length > 24 ? '…' : ''}
                                      </Tag>
                                    )}
                                    {sourceLabel && (
                                      <Tag color={getReferenceSourceColor(sourceLabel)}>{sourceLabel}</Tag>
                                    )}
                                  </RefSourceRow>
                                )}
                                {ref.abstract && <RefAbstract>{ref.abstract}</RefAbstract>}
                                <RefFooter>
                                  <RefMeta>
                                    {ref.pdfPath && (
                                      <Tag icon={<FileText size={10} />} color="green">
                                        PDF
                                      </Tag>
                                    )}
                                    {ref.parsedText && <Tag color="cyan">{t('references.page.parsed_tag')}</Tag>}
                                    {(ref.imageCount ?? 0) > 0 && (
                                      <Tag icon={<ImageIcon size={10} />} color="cyan">
                                        {t('references.page.image_count', { count: ref.imageCount })}
                                      </Tag>
                                    )}
                                    {ref.importance > 7 && !ref.pdfPath && (
                                      <Tag color="red">{t('references.page.needs_pdf_tag')}</Tag>
                                    )}
                                    {ref.aiSummary && (
                                      <Tag icon={<Sparkle size={10} />} color="default">
                                        {t('references.page.ai_summary_tag')}
                                      </Tag>
                                    )}
                                  </RefMeta>
                                  <RefActions>
                                    {!ref.pdfPath && (
                                      <Button
                                        type="text"
                                        size="small"
                                        icon={<DownloadSimple size={14} />}
                                        onClick={(event) => {
                                          event.stopPropagation()
                                          void sendReferenceDownloadTaskToAssistant(
                                            ref,
                                            t('references.discover.reason_click_download')
                                          )
                                        }}>
                                        {t('references.page.download_pdf')}
                                      </Button>
                                    )}
                                    <Button
                                      type="text"
                                      size="small"
                                      icon={<PencilSimple size={14} />}
                                      onClick={(event) => {
                                        event.stopPropagation()
                                        openDetail(ref)
                                      }}>
                                      {t('common.edit', '编辑')}
                                    </Button>
                                    <Popconfirm
                                      title={t('common.delete_confirm', '确定删除?')}
                                      onConfirm={(event) => {
                                        event?.stopPropagation()
                                        void handleDelete(ref.id)
                                      }}
                                      onCancel={(event) => event?.stopPropagation()}>
                                      <Button
                                        type="text"
                                        size="small"
                                        danger
                                        icon={<Trash size={14} />}
                                        onClick={(event) => event.stopPropagation()}
                                      />
                                    </Popconfirm>
                                  </RefActions>
                                </RefFooter>
                              </RefBody>
                            </RefCard>
                          )
                        })}
                      </RefGrid>
                    )}
                  </Content>
                )
              },
              {
                key: 'discover',
                label: (
                  <TabLabel>
                    <TabIconBubble>
                      <GlobeHemisphereWest size={14} weight="duotone" />
                    </TabIconBubble>
                    {t('references.page.search_references')}
                    <TabCount>{discoverResults.length}</TabCount>
                  </TabLabel>
                ),
                children: (
                  <Content>
                    <DiscoverToolbar>
                      <SearchInputWrap>
                        <MagnifyingGlass size={16} />
                        <Input
                          allowClear
                          value={discoverQuery}
                          onChange={(event) => setDiscoverQuery(event.target.value)}
                          onPressEnter={() => void handleDiscoverSearch()}
                          placeholder={t('references.discover.search_placeholder')}
                          variant="borderless"
                        />
                      </SearchInputWrap>
                      <SearchActionGroup>
                        <Button
                          type="primary"
                          icon={<MagnifyingGlass size={14} />}
                          onClick={() => void handleDiscoverSearch()}>
                          {t('references.discover.search')}
                        </Button>
                        <Button icon={<Sparkle size={14} />} onClick={() => void openAiDiscoverModal()}>
                          {t('references.discover.ai_search')}
                        </Button>
                      </SearchActionGroup>
                    </DiscoverToolbar>
                    {discoverStatusText && (
                      <DiscoverStatusBanner>
                        {discoverLoading && <SpinnerGap size={14} className="spin" />}
                        <span>{discoverStatusText}</span>
                      </DiscoverStatusBanner>
                    )}
                    {discoverError && discoverResults.length === 0 ? (
                      <DiscoverStateCard>
                        <div>{discoverError}</div>
                        <Button onClick={() => void handleDiscoverSearch()}>{t('references.discover.retry')}</Button>
                      </DiscoverStateCard>
                    ) : discoverLoading && discoverResults.length === 0 ? (
                      <DiscoverStateCard>
                        <SpinnerGap size={22} className="spin" />
                        <div>{t('references.discover.loading_sources')}</div>
                      </DiscoverStateCard>
                    ) : discoverResults.length === 0 ? (
                      <DiscoverStateCard>
                        <GlobeHemisphereWest size={28} />
                        <div>{t('references.discover.empty_prompt')}</div>
                      </DiscoverStateCard>
                    ) : (
                      <>
                        <ListSectionHeader>
                          <div>
                            <ListSectionTitle>{t('references.discover.candidate_papers')}</ListSectionTitle>
                            <ListSectionHint>{t('references.discover.candidate_papers_hint')}</ListSectionHint>
                          </div>
                        </ListSectionHeader>
                        <DiscoverList>
                          {discoverResults.map((item) => {
                            const matchedRef = existingDiscoverMatches.get(item.id)
                            const loading = discoveringItemKey === item.id
                            const normalizedDoiValue = item.doi?.replace(/^https?:\/\/doi\.org\//i, '') || ''
                            const journalName = getReferenceDiscoveryJournalName(item)
                            const journalMetrics = item.journalMetrics
                            const subjectQuartileEntries = (journalMetrics?.subjectQuartiles || []).filter(
                              (entry) => normalizeDisplayText(entry.category) && normalizeDisplayText(entry.quartile)
                            )
                            const majorQuartileLabel = formatQuartileLabel(journalMetrics?.majorQuartile)
                            const hasJournalMetrics = hasDisplayableJournalMetrics(journalMetrics)
                            const hasAiInsight = Boolean(
                              item.aiRecommendationReason || item.aiContentSummary || item.relevanceScore != null
                            )
                            return (
                              <DiscoverCard key={item.id}>
                                <DiscoverCoverSection>
                                  <DiscoverCoverFallback>
                                    <FileText size={28} weight="duotone" />
                                    <RefCoverFallbackInitial>
                                      {(item.title || 'P').trim().charAt(0).toUpperCase() || 'P'}
                                    </RefCoverFallbackInitial>
                                    <RefCoverHint>{discoverySourceLabel(item.source)}</RefCoverHint>
                                  </DiscoverCoverFallback>
                                </DiscoverCoverSection>
                                <DiscoverMain>
                                  <DiscoverCardHeader>
                                    <DiscoverTitle>{item.title}</DiscoverTitle>
                                    <Space size={6} wrap>
                                      <Tag color={discoverySourceColor(item.source)}>
                                        {discoverySourceLabel(item.source)}
                                      </Tag>
                                      {!item.pdfUrl && !matchedRef?.pdfPath && (
                                        <Tag>{t('references.discover.auto_try_oa_pdf')}</Tag>
                                      )}
                                      {typeof item.citationCount === 'number' && item.citationCount > 0 && (
                                        <Tag color="gold">
                                          {t('references.discover.citation_count', { count: item.citationCount })}
                                        </Tag>
                                      )}
                                      {matchedRef && (
                                        <Tag color="green">{t('references.discover.already_in_library')}</Tag>
                                      )}
                                    </Space>
                                  </DiscoverCardHeader>
                                  {item.authors.length > 0 && (
                                    <DiscoverAuthors>
                                      {item.authors.slice(0, 5).join(', ')}
                                      {item.authors.length > 5 ? ' et al.' : ''}
                                    </DiscoverAuthors>
                                  )}
                                  {journalName && (
                                    <DiscoverVenueLine>
                                      <span>{t('references.discover.journal_venue')}</span>
                                      <strong>{journalName}</strong>
                                    </DiscoverVenueLine>
                                  )}
                                  {hasJournalMetrics && journalMetrics && (
                                    <DiscoverJournalMetricsRow>
                                      {journalMetrics.impactFactor != null && (
                                        <Tag color="cyan">{`IF ${journalMetrics.impactFactor}`}</Tag>
                                      )}
                                      {journalMetrics.jcrQuartile && (
                                        <Tag color={journalMetrics.jcrQuartile === 'Q1' ? 'gold' : 'default'}>
                                          {`JCR ${journalMetrics.jcrQuartile}`}
                                        </Tag>
                                      )}
                                      {(journalMetrics.majorCategory || majorQuartileLabel) && (
                                        <Tag color={majorQuartileLabel.startsWith('1') ? 'red' : 'cyan'}>
                                          {t('references.discover.sci_cas_major', {
                                            value: [journalMetrics.majorCategory, majorQuartileLabel]
                                              .filter(Boolean)
                                              .join(' ')
                                          })}
                                        </Tag>
                                      )}
                                      {subjectQuartileEntries.map((entry) => (
                                        <Tag key={`${entry.category}-${entry.quartile}`}>
                                          {t('references.discover.sci_cas_minor', {
                                            category: entry.category,
                                            quartile: formatQuartileLabel(entry.quartile)
                                          })}
                                        </Tag>
                                      ))}
                                      {journalMetrics.webOfScience && <Tag>{`WOS ${journalMetrics.webOfScience}`}</Tag>}
                                    </DiscoverJournalMetricsRow>
                                  )}
                                  {(item.year || item.doi) && (
                                    <DiscoverMetaRow>
                                      {item.year && <Tag>{item.year}</Tag>}
                                      {item.doi && (
                                        <Tag title={item.doi}>
                                          DOI: {normalizedDoiValue.slice(0, 24)}
                                          {normalizedDoiValue.length > 24 ? '…' : ''}
                                        </Tag>
                                      )}
                                    </DiscoverMetaRow>
                                  )}
                                  {hasAiInsight && (
                                    <DiscoverAiInsightPanel>
                                      <DiscoverRelevanceBadge>
                                        {item.relevanceScore != null ? item.relevanceScore : '--'}
                                        <span>/100</span>
                                        <small>{t('references.discover.relevance')}</small>
                                      </DiscoverRelevanceBadge>
                                      <DiscoverAiInsightBody>
                                        {item.aiRecommendationReason && (
                                          <DiscoverAiInsightBlock>
                                            <span>{t('references.discover.ai_reason')}</span>
                                            <p>{item.aiRecommendationReason}</p>
                                          </DiscoverAiInsightBlock>
                                        )}
                                        {item.aiContentSummary && (
                                          <DiscoverAiInsightBlock>
                                            <span>{t('references.discover.content_overview')}</span>
                                            <p>{item.aiContentSummary}</p>
                                          </DiscoverAiInsightBlock>
                                        )}
                                      </DiscoverAiInsightBody>
                                    </DiscoverAiInsightPanel>
                                  )}
                                  {item.abstract && <DiscoverAbstract>{item.abstract}</DiscoverAbstract>}
                                  <DiscoverActions>
                                    <Button
                                      type="primary"
                                      size="small"
                                      icon={<DownloadSimple size={14} />}
                                      loading={loading}
                                      onClick={() => void handleImportDiscoveredPdf(item)}>
                                      {matchedRef
                                        ? t('references.discover.download_and_complete')
                                        : t('references.discover.download_and_add')}
                                    </Button>
                                    <Button
                                      size="small"
                                      loading={loading}
                                      onClick={() => void handleSaveDiscoveredMetadata(item)}>
                                      {matchedRef
                                        ? t('references.discover.metadata_only_complete')
                                        : t('references.discover.metadata_only_add')}
                                    </Button>
                                    <Button
                                      size="small"
                                      icon={<ArrowSquareOut size={14} />}
                                      onClick={() => window.api.shell.openExternal(item.sourceUrl)}>
                                      {t('references.discover.view_source_btn')}
                                    </Button>
                                  </DiscoverActions>
                                </DiscoverMain>
                              </DiscoverCard>
                            )
                          })}
                        </DiscoverList>
                      </>
                    )}
                  </Content>
                )
              }
            ]}
          />
        </WorkspaceMain>

        {isWideScreen && (
          <AssistantPane $collapsed={assistantCollapsed}>
            {!assistantCollapsed && !discoveryCapabilityReady && (
              <AssistantHint>{t('references.page.assistant_disabled_inline')}</AssistantHint>
            )}
            <AssistantPanelShell $collapsed={assistantCollapsed}>
              <ModuleChatPanel
                ref={chatPanelRef}
                projectId={id || ''}
                moduleType="references"
                selectedContext={selectedReferenceChatContext}
                selectedContextTitle={t('references.viewer.context.current_reference')}
                collapsed={assistantCollapsed}
                onCollapsedChange={setAssistantCollapsed}
              />
            </AssistantPanelShell>
          </AssistantPane>
        )}
      </WorkspaceLayout>

      {!isWideScreen && (
        <Drawer
          title={t('references.page.assistant')}
          open={assistantDrawerOpen}
          onClose={() => setAssistantDrawerOpen(false)}
          width="88vw">
          {!discoveryCapabilityReady && <AssistantHint>{t('references.page.assistant_disabled_drawer')}</AssistantHint>}
          <ModuleChatPanel
            ref={chatPanelRef}
            projectId={id || ''}
            moduleType="references"
            selectedContext={selectedReferenceChatContext}
            selectedContextTitle={t('references.viewer.context.current_reference')}
          />
        </Drawer>
      )}

      <Modal
        title={t('references.discover.ai_modal_title')}
        open={aiDiscoverModalOpen}
        onCancel={() => setAiDiscoverModalOpen(false)}
        onOk={handleConfirmAiDiscoverModal}
        okText={t('references.discover.ai_modal_ok')}
        cancelText={t('references.discover.ai_modal_cancel')}
        width={480}
        okButtonProps={{ disabled: !aiDiscoverCanSearch }}>
        <AiDiscoverQueryBlock>
          <AiDiscoverQueryLabel>{t('references.discover.ai_modal_query_label')}</AiDiscoverQueryLabel>
          <Input.TextArea
            value={aiDiscoverModalQuery}
            onChange={(event) => setAiDiscoverModalQuery(event.target.value)}
            autoSize={{ minRows: 2, maxRows: 4 }}
            status={aiDiscoverCanSearch ? undefined : 'error'}
            placeholder={t('references.discover.ai_modal_query_placeholder')}
          />
        </AiDiscoverQueryBlock>
        <AiDiscoverModalDesc>{t('references.discover.ai_modal_desc')}</AiDiscoverModalDesc>

        {aiDiscoverSourceModules.map((module) => {
          const checked = module.items.length > 0 && module.selectedIds.size === module.items.length
          const indeterminate = module.selectedIds.size > 0 && module.selectedIds.size < module.items.length
          return (
            <AiDiscoverModuleBlock key={module.moduleType}>
              <AiDiscoverModuleHeader onClick={() => toggleAiDiscoverModuleExpanded(module.moduleType)}>
                <Checkbox
                  checked={checked}
                  indeterminate={indeterminate}
                  disabled={module.loading}
                  onChange={(event) => {
                    event.stopPropagation()
                    toggleAiDiscoverModule(module.moduleType, event.target.checked)
                  }}
                  onClick={(event) => event.stopPropagation()}
                />
                <AiDiscoverModuleName>{t(`references.discover.module.${module.moduleType}`)}</AiDiscoverModuleName>
                <AiDiscoverModuleCount>
                  {module.loading ? (
                    <Spin size="small" />
                  ) : (
                    t('references.discover.ai_modal_items_count', { count: module.items.length })
                  )}
                </AiDiscoverModuleCount>
                <AiDiscoverExpandIcon $expanded={module.expanded}>▸</AiDiscoverExpandIcon>
              </AiDiscoverModuleHeader>
              {module.expanded && !module.loading && (
                <AiDiscoverItemList>
                  {module.items.map((item) => (
                    <AiDiscoverItemRow key={item.id}>
                      <Checkbox
                        checked={module.selectedIds.has(item.id)}
                        onChange={(event) => toggleAiDiscoverItem(module.moduleType, item.id, event.target.checked)}
                      />
                      <AiDiscoverItemName title={item.name}>{item.name}</AiDiscoverItemName>
                      <AiDiscoverItemType>{item.type}</AiDiscoverItemType>
                    </AiDiscoverItemRow>
                  ))}
                  {module.items.length === 0 && (
                    <AiDiscoverEmptyHint>{t('references.discover.ai_modal_no_items')}</AiDiscoverEmptyHint>
                  )}
                </AiDiscoverItemList>
              )}
            </AiDiscoverModuleBlock>
          )
        })}
      </Modal>

      {/* Create Modal */}
      <CreateReferenceModal
        title={
          <CreateReferenceModalHeader>
            <CreateReferenceModalIconWrap>
              <FileText size={18} weight="fill" />
            </CreateReferenceModalIconWrap>
            <CreateReferenceModalTitleGroup>
              <CreateReferenceModalTitle>{t('references.add', '手动添加文献')}</CreateReferenceModalTitle>
              <CreateReferenceModalSubtitle>
                {t(
                  'tour.references.addBtn.description',
                  '点击这里手动输入文献信息，包括标题、作者、期刊、年份等字段。'
                )}
              </CreateReferenceModalSubtitle>
            </CreateReferenceModalTitleGroup>
          </CreateReferenceModalHeader>
        }
        open={createOpen}
        onOk={handleCreate}
        onCancel={closeCreateReferenceModal}
        width={560}>
        <CreateReferenceModalBody>
          <CreateReferenceFormShell>
            <Form form={form} layout="vertical">
              <Form.Item name="title" label={t('references.title', '标题')} rules={[{ required: true }]}>
                <Input placeholder={t('references.titlePlaceholder', '论文标题')} />
              </Form.Item>
              <Form.Item name="authors" label={t('references.authors', '作者')}>
                <Input placeholder={t('references.authorsPlaceholder', '作者A, 作者B, 作者C')} />
              </Form.Item>
              <Form.Item name="abstract" label={t('references.abstract', '摘要')}>
                <Input.TextArea rows={4} placeholder={t('references.abstractPlaceholder', '论文摘要...')} />
              </Form.Item>
              <ManualReferenceImportanceField label={t('references.importance', '重要性 (0-10)')} />
              <Form.Item name="sourceUrl" label={t('references.sourceUrl', '来源URL')}>
                <Input placeholder="https://arxiv.org/abs/..." />
              </Form.Item>
              <Form.Item label={t('references.create.document_label')}>
                <ManualReferenceDocumentPicker $hasFile={Boolean(manualReferencePdfPath)}>
                  <ManualReferenceDocumentIcon>
                    <FileText size={18} weight="duotone" />
                  </ManualReferenceDocumentIcon>
                  <ManualReferenceDocumentInfo>
                    <strong>
                      {manualReferencePdfPath
                        ? getDisplayFileName(manualReferencePdfPath)
                        : t('references.create.no_pdf_selected')}
                    </strong>
                    <span title={manualReferencePdfPath}>
                      {manualReferencePdfPath || t('references.create.pdf_hint')}
                    </span>
                  </ManualReferenceDocumentInfo>
                  <ManualReferenceDocumentActions>
                    {manualReferencePdfPath && (
                      <Button size="small" icon={<Trash size={13} />} onClick={() => setManualReferencePdfPath('')}>
                        {t('references.create.remove')}
                      </Button>
                    )}
                    <Button
                      size="small"
                      type="primary"
                      icon={<UploadIcon size={13} />}
                      onClick={handleSelectManualReferencePdf}>
                      {t('references.create.select_pdf')}
                    </Button>
                  </ManualReferenceDocumentActions>
                </ManualReferenceDocumentPicker>
              </Form.Item>
              <Form.Item name="bibtex" label="BibTeX">
                <Input.TextArea rows={3} placeholder="@article{...}" style={{ fontFamily: 'monospace' }} />
              </Form.Item>
            </Form>
          </CreateReferenceFormShell>
        </CreateReferenceModalBody>
      </CreateReferenceModal>

      <BatchImportModal
        title={
          <BatchImportTitle>
            <BatchImportTitleIcon>
              <ListChecks size={18} weight="duotone" />
            </BatchImportTitleIcon>
            <BatchImportTitleText>
              <strong>{t('references.batch.title')}</strong>
              <span>{t('references.batch.subtitle')}</span>
            </BatchImportTitleText>
          </BatchImportTitle>
        }
        open={batchImportOpen}
        onCancel={() => setBatchImportOpen(false)}
        width={1040}
        footer={[
          <Button
            key="zotero-dir"
            icon={<ArrowSquareOut size={14} />}
            disabled={!batchZoteroDirectoryPath}
            onClick={() => {
              if (batchZoteroDirectoryPath) void window.api.file.openPath(batchZoteroDirectoryPath)
            }}>
            {t('references.batch.open_zotero_dir')}
          </Button>,
          <Button
            key="import-selected"
            type="primary"
            disabled={!batchPreview || batchSelectedImportableIds.length === 0}
            loading={batchCommitting}
            onClick={() => void handleCommitBatchImport()}>
            {t('references.batch.import_selected')}
          </Button>
        ]}>
        <BatchImportBody>
          <BatchImportSourcePanel>
            <BatchImportSourceHeader>
              <Radio.Group
                value={batchSourceType}
                onChange={(event) => {
                  batchPreviewRequestSeqRef.current += 1
                  setBatchSourceType(event.target.value)
                  setBatchPreview(null)
                  setBatchSelectedIds([])
                  setBatchCommitResult(null)
                  setBatchPreviewing(false)
                  setBatchZoteroManualJsonAvailable(false)
                  setBatchZoteroDirectoryPath('')
                }}>
                <Radio.Button value="pdf_folder">{t('references.batch.source_pdf_file')}</Radio.Button>
                <Radio.Button value="zotero_json">Zotero</Radio.Button>
              </Radio.Group>
              <BatchImportPrimaryActions>
                <Button
                  type="primary"
                  icon={<FileText size={14} />}
                  loading={batchPreviewing}
                  onClick={() => void handleRunBatchPreview()}>
                  {batchSourceType === 'zotero_json'
                    ? t('references.batch.auto_read_zotero')
                    : t('references.batch.select_file')}
                </Button>
                {batchSourceType === 'zotero_json' && batchZoteroManualJsonAvailable && (
                  <Button disabled={batchPreviewing} onClick={() => void previewManualZoteroJson()}>
                    {t('references.batch.manual_select_json')}
                  </Button>
                )}
              </BatchImportPrimaryActions>
            </BatchImportSourceHeader>
          </BatchImportSourcePanel>

          {batchPreview && (
            <BatchImportSummary>
              <BatchImportStat>
                <span>{t('references.batch.stat_source')}</span>
                <strong>{getBatchSourceLabel(batchPreview.sourceType)}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_candidate')}</span>
                <strong>{batchPreview.summary.total}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_importable')}</span>
                <strong>{batchSelectableCandidateIds.size}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_imported')}</span>
                <strong>{batchImportedCount}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_duplicate')}</span>
                <strong>{batchPreview.summary.duplicates}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_pending')}</span>
                <strong>{batchPreview.summary.metadataPending}</strong>
              </BatchImportStat>
              <BatchImportStat>
                <span>{t('references.batch.stat_with_pdf')}</span>
                <strong>{batchPreview.summary.withPdf}</strong>
              </BatchImportStat>
              <BatchImportStat $tone="danger">
                <span>{t('references.batch.stat_failed')}</span>
                <strong>{batchPreview.summary.failed}</strong>
              </BatchImportStat>
              <BatchImportPath title={batchPreview.sourcePath}>{batchPreview.sourcePath}</BatchImportPath>
            </BatchImportSummary>
          )}

          {batchCommitResult && (
            <BatchCommitBanner $warning={batchCommitResult.failed > 0}>
              <strong>
                {t('references.batch.commit_banner', {
                  created: batchCommitResult.created,
                  updated: batchCommitResult.updated,
                  skipped: batchCommitResult.skipped,
                  failed: batchCommitResult.failed
                })}
              </strong>
            </BatchCommitBanner>
          )}

          {batchPreview && (
            <Table<CorpusImportCandidate>
              size="small"
              rowKey="id"
              dataSource={batchPreview.candidates}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              rowClassName={(record) => (batchImportedCandidateIds.has(record.id) ? 'batch-import-row-imported' : '')}
              rowSelection={{
                selectedRowKeys: batchSelectedImportableIds,
                onChange: (keys) =>
                  setBatchSelectedIds(
                    keys.map(String).filter((candidateId) => batchSelectableCandidateIds.has(candidateId))
                  ),
                getCheckboxProps: (record) => ({
                  disabled: !record.canCommit || batchImportedCandidateIds.has(record.id)
                })
              }}
              scroll={{ x: 900 }}
              columns={[
                {
                  title: t('references.batch.col_status'),
                  dataIndex: 'status',
                  width: 120,
                  render: (_value, record) => getBatchStatusTag(record, batchImportedCandidateIds.has(record.id))
                },
                {
                  title: t('references.batch.col_title_source'),
                  dataIndex: 'title',
                  render: (_value, record) => (
                    <BatchCandidateTitleCell>
                      <strong>{record.title || 'Untitled'}</strong>
                      <span title={record.sourcePath}>{record.sourceFileName}</span>
                    </BatchCandidateTitleCell>
                  )
                },
                {
                  title: t('references.batch.col_author_year'),
                  width: 190,
                  render: (_value, record) => (
                    <BatchCandidateMeta>
                      <span>
                        {record.authors.length > 0
                          ? record.authors.slice(0, 3).join(', ')
                          : t('references.batch.author_pending')}
                      </span>
                      <span>{record.year || t('references.batch.year_pending')}</span>
                    </BatchCandidateMeta>
                  )
                },
                {
                  title: 'DOI / PDF',
                  width: 190,
                  render: (_value, record) => (
                    <BatchCandidateMeta>
                      <span title={record.doi}>{record.doi || t('references.batch.no_doi')}</span>
                      <span>{record.hasPdf ? t('references.batch.with_pdf') : t('references.batch.no_pdf')}</span>
                    </BatchCandidateMeta>
                  )
                },
                {
                  title: t('references.batch.col_hint'),
                  width: 260,
                  render: (_value, record) => (
                    <BatchCandidateIssueCell>
                      {[...record.errors, ...record.warnings].slice(0, 3).map((issue) => (
                        <Tag key={issue} color={record.errors.includes(issue) ? 'red' : 'orange'}>
                          {issue}
                        </Tag>
                      ))}
                      {record.duplicateOfReferenceId && (
                        <Tag color="gold">
                          {t('references.batch.hit_reference', { id: record.duplicateOfReferenceId })}
                        </Tag>
                      )}
                    </BatchCandidateIssueCell>
                  )
                }
              ]}
            />
          )}
          {!batchPreview && (
            <BatchImportEmptyState>
              <FileText size={24} weight="duotone" />
              <span>
                {batchSourceType === 'pdf_folder'
                  ? t('references.batch.empty_pdf')
                  : t('references.batch.empty_zotero')}
              </span>
            </BatchImportEmptyState>
          )}
        </BatchImportBody>
      </BatchImportModal>

      {/* Detail Drawer */}
      <ReferenceDetailDrawer
        title={selectedRef?.title || ''}
        open={detailDrawer}
        onClose={() => setDetailDrawer(false)}
        width={640}
        extra={
          <Space>
            {!editMode ? (
              <>
                <Button icon={<PencilSimple size={14} />} onClick={startEdit}>
                  {t('common.edit', '编辑')}
                </Button>
                {selectedRef && (
                  <Popconfirm
                    title={t('common.delete_confirm', '确定删除?')}
                    onConfirm={() => void handleDelete(selectedRef.id)}>
                    <Button danger icon={<Trash size={14} />}>
                      {t('common.delete', '删除')}
                    </Button>
                  </Popconfirm>
                )}
              </>
            ) : (
              <>
                <Button onClick={() => setEditMode(false)}>{t('common.cancel', '取消')}</Button>
                <Button type="primary" onClick={handleUpdate}>
                  {t('common.save', '保存')}
                </Button>
              </>
            )}
          </Space>
        }>
        {selectedRef && (
          <DetailContent>
            {editMode ? (
              <Form form={form} layout="vertical">
                <Form.Item name="title" label={t('references.title', '标题')} rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
                <Form.Item name="authors" label={t('references.authors', '作者')}>
                  <Input />
                </Form.Item>
                <Form.Item name="abstract" label={t('references.abstract', '摘要')}>
                  <Input.TextArea rows={4} />
                </Form.Item>
                <Form.Item name="importance" label={t('references.importance', '重要性 (0-10)')}>
                  <Rate count={10} />
                </Form.Item>
                <Form.Item name="sourceUrl" label={t('references.sourceUrl', '来源URL')}>
                  <Input />
                </Form.Item>
                <Form.Item name="bibtex" label="BibTeX">
                  <Input.TextArea rows={3} style={{ fontFamily: 'monospace' }} />
                </Form.Item>
              </Form>
            ) : (
              <>
                <Section>
                  <SectionTitle>{t('references.basicInfo', '基本信息')}</SectionTitle>
                  <InfoRow>
                    <InfoLabel>{t('references.importance', '重要性')}</InfoLabel>
                    <Rate count={10} value={selectedRef.importance} disabled />
                    <Tag color={getImportanceColor(selectedRef.importance)} style={{ marginLeft: 8 }}>
                      {selectedRef.importance}/10
                    </Tag>
                  </InfoRow>
                  {getAuthors(selectedRef).length > 0 && (
                    <InfoRow>
                      <InfoLabel>{t('references.authors', '作者')}</InfoLabel>
                      <span>{getAuthors(selectedRef).join(', ')}</span>
                    </InfoRow>
                  )}
                  {selectedRef.sourceUrl && (
                    <InfoRow>
                      <InfoLabel>{t('references.sourceUrl', '来源')}</InfoLabel>
                      <a href={selectedRef.sourceUrl} target="_blank" rel="noopener noreferrer">
                        <ArrowSquareOut size={12} style={{ marginRight: 4 }} />
                        {selectedRef.sourceUrl}
                      </a>
                    </InfoRow>
                  )}
                </Section>

                {selectedRef.abstract && (
                  <Section>
                    <SectionTitle>{t('references.abstract', '摘要')}</SectionTitle>
                    <AbstractText>{selectedRef.abstract}</AbstractText>
                  </Section>
                )}

                <Section>
                  <SectionTitle>
                    <Sparkle size={14} style={{ marginRight: 6 }} />
                    {t('references.aiSummary', 'AI总结')}
                  </SectionTitle>
                  {selectedRef.aiSummary ? (
                    <>
                      <AISummaryText>{selectedRef.aiSummary}</AISummaryText>
                      <Button
                        size="small"
                        icon={aiGenerating ? <SpinnerGap size={14} className="spin" /> : <Sparkle size={14} />}
                        onClick={handleAISummary}
                        loading={aiGenerating}>
                        {t('references.detail.regenerate')}
                      </Button>
                    </>
                  ) : (
                    <EmptySection>
                      <span>{t('references.noAiSummary', '暂无AI总结')}</span>
                      <Button
                        type="primary"
                        size="small"
                        icon={aiGenerating ? <SpinnerGap size={14} className="spin" /> : <Sparkle size={14} />}
                        onClick={handleAISummary}
                        loading={aiGenerating}>
                        {t('references.generateSummary', '生成摘要')}
                      </Button>
                    </EmptySection>
                  )}
                </Section>

                <Section>
                  <SectionTitle>
                    <FileText size={14} style={{ marginRight: 6 }} />
                    PDF
                  </SectionTitle>
                  {selectedRef.pdfPath ? (
                    <PdfInfo>
                      <PdfFileTag
                        icon={<FileText size={10} />}
                        color="green"
                        title={selectedRef.pdfPath.split(/[\\/]/).pop()}>
                        <PdfFileName>{selectedRef.pdfPath.split(/[\\/]/).pop()}</PdfFileName>
                      </PdfFileTag>
                      <Button
                        size="small"
                        icon={<ArrowSquareOut size={12} />}
                        onClick={() => window.api.file.openPath(selectedRef.pdfPath!)}>
                        {t('references.detail.view_pdf')}
                      </Button>
                      {getMarkdownPreviewPath(selectedRef) && (
                        <Button size="small" type="primary" onClick={() => openReferenceViewer(selectedRef.id)}>
                          {t('references.detail.view_markdown')}
                        </Button>
                      )}
                      {selectedRef.pdfPath && (
                        <Button size="small" onClick={() => handleOpenReferenceInterpretation(selectedRef)}>
                          {t('references.detail.interpret_document')}
                        </Button>
                      )}
                      <Button size="small" onClick={handleUploadPdf}>
                        {t('references.replacePdf', '替换')}
                      </Button>
                    </PdfInfo>
                  ) : (
                    <EmptySection>
                      <span>
                        {selectedRef.importance > 7
                          ? t('references.pdfRequired', '重要度>7，必须上传PDF')
                          : t('references.noPdf', '未关联PDF')}
                      </span>
                      <Space size={8}>
                        <Button
                          size="small"
                          icon={<DownloadSimple size={14} />}
                          onClick={() =>
                            void sendReferenceDownloadTaskToAssistant(
                              selectedRef,
                              t('references.discover.reason_click_download')
                            )
                          }>
                          {t('references.page.download_pdf')}
                        </Button>
                        {buildReferenceLandingPageUrl(selectedRef) && (
                          <Button
                            size="small"
                            icon={<ArrowSquareOut size={14} />}
                            onClick={() => void handleOpenLandingPage()}>
                            {t('references.page.open_landing_page')}
                          </Button>
                        )}
                        <Button size="small" icon={<UploadIcon size={14} />} onClick={handleUploadPdf}>
                          {t('references.uploadPdf', '上传PDF')}
                        </Button>
                      </Space>
                    </EmptySection>
                  )}
                  {(selectedRef.parsedMarkdownPath || selectedRef.parsedTextPath || selectedRef.parsedText) && (
                    <ParsedTextBlock>
                      <ParsedTextLabel>
                        {t('references.detail.markdown_generated', {
                          count: selectedRef.fullTextLength ?? selectedRef.parsedText?.length ?? 0
                        })}
                      </ParsedTextLabel>
                      {(selectedRef.parsedMarkdownPath || selectedRef.parsedTextPath) && (
                        <Space size={8} style={{ marginBottom: 8 }}>
                          <Tag color="cyan">
                            {(selectedRef.parsedMarkdownPath || selectedRef.parsedTextPath)?.split(/[\\/]/).pop()}
                          </Tag>
                        </Space>
                      )}
                      {selectedRef.parsedText && <ParsedTextContent>{selectedRef.parsedText}</ParsedTextContent>}
                    </ParsedTextBlock>
                  )}
                </Section>

                {/* 图片管理 */}
                <Section>
                  <SectionTitleRow>
                    <SectionTitle>
                      <ImageIcon size={14} style={{ marginRight: 6 }} />
                      {getImagePaths(selectedRef).length > 0
                        ? t('references.detail.images_with_count', { count: getImagePaths(selectedRef).length })
                        : t('references.detail.images')}
                    </SectionTitle>
                    <Space size={8}>
                      <Button size="small" icon={<Plus size={12} />} onClick={handleAddImages}>
                        {t('references.detail.add_image')}
                      </Button>
                    </Space>
                  </SectionTitleRow>
                  {getImagePaths(selectedRef).length > 0 ? (
                    <ImageGrid>
                      <Image.PreviewGroup>
                        {getImagePaths(selectedRef).map((imgPath, i) => {
                          const fileName = getFileName(imgPath)
                          const nameWithoutExt = fileName.substring(0, fileName.lastIndexOf('.'))
                          return (
                            <ImageCard key={i}>
                              <Image
                                width={140}
                                height={100}
                                style={{ objectFit: 'cover', borderRadius: 4 }}
                                src={toFileRenderUri(imgPath)}
                                alt={fileName}
                              />
                              {renamingImage?.index === i ? (
                                <ImageRenameInput
                                  size="small"
                                  defaultValue={nameWithoutExt}
                                  autoFocus
                                  onPressEnter={(e) =>
                                    handleRenameImage(imgPath, (e.target as HTMLInputElement).value, i)
                                  }
                                  onBlur={(e) => handleRenameImage(imgPath, e.target.value, i)}
                                />
                              ) : (
                                <ImageName
                                  title={t('references.detail.click_to_rename')}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setRenamingImage({ index: i, name: nameWithoutExt })
                                  }}>
                                  {fileName}
                                </ImageName>
                              )}
                            </ImageCard>
                          )
                        })}
                      </Image.PreviewGroup>
                    </ImageGrid>
                  ) : (
                    <EmptySection>
                      <span>{t('references.detail.no_images')}</span>
                    </EmptySection>
                  )}
                </Section>

                {selectedRef.bibtex && (
                  <Section>
                    <SectionTitle>BibTeX</SectionTitle>
                    <BibtexBlock>{selectedRef.bibtex}</BibtexBlock>
                  </Section>
                )}
              </>
            )}
          </DetailContent>
        )}
      </ReferenceDetailDrawer>
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; flex: 1; height: 100%; padding: 20px; min-height: 0;
  overflow: hidden; gap: 16px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-background-soft) 86%, var(--color-background) 14%) 0%, var(--color-background-soft) 100%);
`

const CreateReferenceModal = styled(Modal)`
  --references-create-modal-surface:
    radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 8%, transparent) 0%, transparent 38%),
    linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background) 95%, #f5f8f3 5%) 0%,
      color-mix(in srgb, var(--color-background-soft) 74%, #eef3ed 26%) 100%
    );
  --references-create-modal-shell-bg: color-mix(in srgb, var(--color-background) 90%, var(--color-primary-mute) 10%);
  --references-create-modal-shell-border: color-mix(in srgb, var(--color-border) 78%, var(--color-primary-mute) 22%);
  --references-create-modal-input-bg: color-mix(in srgb, var(--color-background) 85%, var(--color-primary-mute) 15%);
  --references-create-modal-input-border: color-mix(in srgb, var(--color-border) 82%, var(--color-primary-mute) 18%);
  --references-create-modal-close-bg: color-mix(in srgb, var(--color-background-soft) 78%, #eff3ed 22%);
  --references-create-modal-close-hover-bg: color-mix(
    in srgb,
    var(--color-hover) 74%,
    var(--color-primary-mute) 26%
  );
  --references-create-modal-close-border: color-mix(in srgb, var(--color-border) 76%, var(--color-primary-mute) 24%);
  --references-create-modal-footer-bg: linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, rgba(236, 242, 236, 0.52) 100%);
  --references-create-modal-muted-text: color-mix(in srgb, var(--color-text) 72%, var(--color-text-2) 28%);
  --references-create-modal-subtle-text: color-mix(in srgb, var(--color-text-2) 78%, var(--color-text-3) 22%);

  [theme-mode='dark'] & {
    --references-create-modal-surface:
      radial-gradient(circle at top center, rgba(255, 255, 255, 0.03) 0%, transparent 38%),
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.04) 0%, transparent 30%),
      linear-gradient(
        180deg,
        rgba(26, 30, 36, 0.985) 0%,
        rgba(20, 23, 28, 0.995) 100%
      );
    --references-create-modal-shell-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.022) 100%,
      var(--color-background-soft) 0%
    );
    --references-create-modal-shell-border: rgba(148, 163, 184, 0.16);
    --references-create-modal-input-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.02) 100%,
      var(--color-background-soft) 0%
    );
    --references-create-modal-input-border: rgba(148, 163, 184, 0.15);
    --references-create-modal-close-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.045) 100%,
      var(--color-background-soft) 0%
    );
    --references-create-modal-close-hover-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.08) 100%,
      var(--color-background-soft) 0%
    );
    --references-create-modal-close-border: rgba(148, 163, 184, 0.14);
    --references-create-modal-footer-bg: linear-gradient(180deg, rgba(15, 23, 42, 0) 0%, rgba(11, 14, 18, 0.74) 100%);
    --references-create-modal-muted-text: rgba(226, 232, 240, 0.74);
    --references-create-modal-subtle-text: rgba(203, 213, 225, 0.5);
  }

  .ant-modal-mask { background: rgba(148, 163, 184, 0.34); backdrop-filter: blur(14px) saturate(112%); }

  [theme-mode='dark'] & .ant-modal-mask { background: rgba(2, 6, 23, 0.72); }

  .ant-modal-content {
    position: relative; padding: 0 !important; overflow: hidden; border-radius: 24px;
    background: var(--references-create-modal-surface);
    border: 1px solid color-mix(in srgb, var(--references-create-modal-shell-border) 78%, var(--color-primary) 22%);
    box-shadow: 0 24px 56px rgba(15, 23, 42, 0.18), 0 8px 22px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.54);
  }

  [theme-mode='dark'] & .ant-modal-content {
    border-color: rgba(148, 163, 184, 0.14);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.56), 0 10px 26px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }

  .ant-modal-content::before {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.06) 24%, transparent 40%),
      radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 6%, transparent) 0%, transparent 48%);
  }

  [theme-mode='dark'] & .ant-modal-content::before {
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.03) 0%, rgba(255, 255, 255, 0.008) 18%, transparent 30%),
      radial-gradient(circle at top right, rgba(255, 255, 255, 0.018) 0%, transparent 30%);
  }

  .ant-modal-header {
    padding: 24px 24px 0 !important; margin-bottom: 0 !important; border-bottom: none;
    background: transparent;
  }

  .ant-modal-body { padding: 18px 24px 0 !important; }

  .ant-modal-footer {
    display: flex; justify-content: flex-end; gap: 10px; margin-top: 0 !important;
    padding: 18px 24px 24px !important;
    border-top: 1px solid color-mix(in srgb, var(--references-create-modal-shell-border) 72%, transparent);
    background: var(--references-create-modal-footer-bg);
  }

  .ant-modal-close {
    top: 18px; inset-inline-end: 18px; width: 36px; height: 36px; border-radius: 12px;
    color: var(--references-create-modal-subtle-text); background: var(--references-create-modal-close-bg);
    border: 1px solid var(--references-create-modal-close-border);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.56);
    transition: all 0.18s ease;
  }

  .ant-modal-close:hover {
    color: var(--color-text); background: var(--references-create-modal-close-hover-bg);
    border-color: color-mix(in srgb, var(--references-create-modal-close-border) 64%, var(--color-primary) 36%);
  }

  [theme-mode='dark'] & .ant-modal-close {
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  [theme-mode='dark'] & .ant-modal-close:hover { border-color: rgba(148, 163, 184, 0.22); }

  .ant-modal-close-x { display: inline-flex; align-items: center; justify-content: center; }

  .ant-form { display: flex; flex-direction: column; gap: 18px; }

  .ant-form-item { margin-bottom: 0; }

  .ant-form-item-label { padding-bottom: 8px; }

  .ant-form-item-label > label { font-size: 13px; font-weight: 700; color: var(--color-text); }

  .ant-input,
  textarea.ant-input {
    border-radius: 14px; border-color: var(--references-create-modal-input-border);
    background: var(--references-create-modal-input-bg); color: var(--color-text); box-shadow: none;
    transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease, transform 0.18s ease;
  }

  .ant-input::placeholder,
  textarea.ant-input::placeholder { color: var(--references-create-modal-subtle-text); }

  .ant-input { min-height: 46px; padding-inline: 14px; }

  textarea.ant-input { min-height: 112px; padding: 12px 14px; }

  .ant-input:hover,
  textarea.ant-input:hover {
    border-color: color-mix(in srgb, var(--color-primary) 54%, var(--references-create-modal-input-border) 46%);
    background: color-mix(in srgb, var(--references-create-modal-input-bg) 90%, white 10%);
  }

  [theme-mode='dark'] & .ant-input:hover,
  [theme-mode='dark'] & textarea.ant-input:hover { background: rgba(255, 255, 255, 0.03); }

  .ant-input:focus,
  .ant-input-focused,
  textarea.ant-input:focus {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--references-create-modal-input-bg) 84%, white 16%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 12%, transparent);
  }

  [theme-mode='dark'] & .ant-input:focus,
  [theme-mode='dark'] & .ant-input-focused,
  [theme-mode='dark'] & textarea.ant-input:focus {
    background: rgba(255, 255, 255, 0.04); box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12);
  }

  .ant-btn { height: 40px; padding: 0 18px; border-radius: 12px; font-weight: 600; box-shadow: none; }

  .ant-btn-default {
    border-color: var(--references-create-modal-input-border);
    background: var(--references-create-modal-input-bg); color: var(--color-text);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }

  [theme-mode='dark'] & .ant-btn-default { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }

  [theme-mode='dark'] & .ant-btn-default:hover {
    border-color: rgba(148, 163, 184, 0.22); background: rgba(255, 255, 255, 0.055);
  }

  .ant-btn-default:hover {
    border-color: var(--color-primary-soft);
    background: color-mix(in srgb, var(--references-create-modal-input-bg) 76%, var(--color-primary-mute) 24%);
    color: var(--color-text);
  }

  .ant-btn-primary {
    border: none; color: #fff;
    background: linear-gradient( 135deg, var(--color-primary) 0%, color-mix(in srgb, var(--color-primary) 78%, white 22%) 100% );
    box-shadow: 0 12px 24px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }

  .ant-btn-primary:hover { filter: saturate(1.04) brightness(1.02); }
`

const CreateReferenceModalHeader = styled.div`
  display: flex; align-items: flex-start; gap: 14px; padding-right: 28px;
`

const CreateReferenceModalIconWrap = styled.div`
  width: 42px; height: 42px; border-radius: 14px; display: flex; align-items: center; justify-content: center;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--references-create-modal-shell-bg) 82%, var(--color-primary-mute) 18%);
  border: 1px solid color-mix(in srgb, var(--references-create-modal-shell-border) 74%, var(--color-primary) 26%);
  box-shadow: 0 10px 22px color-mix(in srgb, var(--color-primary) 10%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.56);

  [theme-mode='dark'] & {
    color: rgba(134, 239, 172, 0.88); background: rgba(255, 255, 255, 0.03);
    border-color: rgba(148, 163, 184, 0.16);
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const CreateReferenceModalTitleGroup = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

const CreateReferenceModalTitle = styled.div`
  font-size: 22px; font-weight: 700; line-height: 1.3; color: var(--color-text);
`

const CreateReferenceModalSubtitle = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--references-create-modal-muted-text);
`

const CreateReferenceModalBody = styled.div`
  display: flex; flex-direction: column;
`

const CreateReferenceFormShell = styled.div`
  padding: 18px; border-radius: 18px; background: var(--references-create-modal-shell-bg);
  border: 1px solid var(--references-create-modal-shell-border);
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.06), inset 0 1px 0 color-mix(in srgb, var(--color-background) 76%, white 24%);

  [theme-mode='dark'] & { box-shadow: 0 14px 32px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04); }
`

const ManualReferenceDocumentPicker = styled.div<{ $hasFile: boolean }>`
  display: grid; grid-template-columns: 42px minmax(0, 1fr) auto; align-items: center; gap: 12px;
  min-height: 68px; padding: 12px; border-radius: 14px;
  border: 1px solid
    ${({ $hasFile }) =>
      $hasFile
        ? 'color-mix(in srgb, var(--color-primary) 42%, var(--references-create-modal-input-border) 58%)'
        : 'var(--references-create-modal-input-border)'};
  background: ${({ $hasFile }) =>
    $hasFile
      ? 'color-mix(in srgb, var(--color-primary-mute) 22%, var(--references-create-modal-input-bg) 78%)'
      : 'var(--references-create-modal-input-bg)'};
  transition: border-color 0.18s ease, background 0.18s ease;

  [theme-mode='dark'] & {
    border-color: ${({ $hasFile }) => ($hasFile ? 'rgba(74, 222, 128, 0.32)' : 'rgba(148, 163, 184, 0.15)')};
    background: ${({ $hasFile }) => ($hasFile ? 'rgba(20, 83, 45, 0.18)' : 'rgba(255, 255, 255, 0.025)')};
  }

  @media (max-width: 560px) { grid-template-columns: 42px minmax(0, 1fr); }
`

const ManualReferenceDocumentIcon = styled.div`
  display: inline-flex; align-items: center; justify-content: center; width: 42px; height: 42px;
  border-radius: 12px; color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary-mute) 22%, var(--color-background) 78%);
  border: 1px solid color-mix(in srgb, var(--color-primary) 18%, var(--color-border) 82%);

  [theme-mode='dark'] & {
    color: rgba(134, 239, 172, 0.9); background: rgba(34, 197, 94, 0.1);
    border-color: rgba(74, 222, 128, 0.18);
  }
`

const ManualReferenceDocumentInfo = styled.div`
  display: flex; flex-direction: column; gap: 4px; min-width: 0;

  strong {
    color: var(--color-text); font-size: 13px; font-weight: 700; line-height: 1.35; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis;
  }

  span {
    color: var(--references-create-modal-subtle-text); font-size: 12px; line-height: 1.4; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis;
  }
`

const ManualReferenceDocumentActions = styled.div`
  display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px;

  .ant-btn { height: 32px; padding: 0 10px; border-radius: 10px; }

  @media (max-width: 560px) { grid-column: 1 / -1; justify-content: flex-start; }
`

const ReferenceDetailDrawer = styled(Drawer)`
  .ant-drawer-content {
    background: linear-gradient(180deg, var(--color-background) 0%, color-mix(in srgb, var(--color-background-soft) 90%, var(--color-background) 10%) 100%);
  }

  .ant-drawer-header {
    padding: 18px 22px; border-bottom: 1px solid var(--color-border-soft);
    background: color-mix(in srgb, var(--color-background) 88%, var(--color-background-soft) 12%);
  }

  .ant-drawer-title { color: var(--color-text); font-size: 17px; font-weight: 800; line-height: 1.45; }

  .ant-drawer-body { padding: 18px 22px 24px; background: transparent; }

  .ant-drawer-extra { display: flex; gap: 8px; }

  [theme-mode='dark'] & .ant-drawer-content {
    background: linear-gradient(180deg, rgba(31, 37, 44, 0.96) 0%, rgba(25, 30, 36, 0.99) 100%);
  }

  [theme-mode='dark'] & .ant-drawer-header { border-bottom-color: rgba(148, 163, 184, 0.14); }
`

const Header = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;

  @media (max-width: 720px) { flex-direction: column; align-items: stretch; }
`

const HeaderTitleGroup = styled.div`
  display: flex; flex-direction: column; flex: 1 1 auto; gap: 6px; min-width: 0;
`

const HeaderSubtitle = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--color-text-3);

  [theme-mode='dark'] & { color: rgba(203, 213, 225, 0.64); }
`

const HeaderActions = styled.div`
  display: flex; align-items: center; justify-content: flex-end; flex: 0 0 auto; flex-wrap: nowrap; gap: 10px;
  margin-left: auto;

  .ant-btn { min-height: 40px; border-radius: 12px; white-space: nowrap; }

  @media (max-width: 720px) { justify-content: flex-start; flex-wrap: wrap; margin-left: 0; }
`

const BatchImportModal = styled(Modal)`
  .ant-modal-content {
    overflow: hidden; border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
    border-radius: 18px;
    background:
      radial-gradient(circle at top left, color-mix(in srgb, var(--color-primary) 9%, transparent) 0%, transparent 38%),
      linear-gradient(180deg, var(--color-background) 0%, color-mix(in srgb, var(--color-background-soft) 72%, var(--color-background) 28%) 100%);
    box-shadow: 0 26px 58px rgba(15, 23, 42, 0.18);
  }

  [theme-mode='dark'] & .ant-modal-content {
    border-color: rgba(148, 163, 184, 0.2);
    background:
      radial-gradient(circle at top left, color-mix(in srgb, var(--color-primary) 14%, transparent) 0%, transparent 42%),
      linear-gradient(180deg, rgba(15, 23, 42, 0.98) 0%, rgba(2, 6, 23, 0.98) 100%);
    box-shadow: 0 26px 64px rgba(0, 0, 0, 0.48);
  }

  .ant-modal-header {
    margin: 0; padding: 22px 24px 16px;
    border-bottom: 1px solid color-mix(in srgb, var(--color-border) 78%, transparent);
    background: transparent;
  }

  .ant-modal-body { padding: 18px 24px 20px; }

  .ant-modal-footer {
    margin: 0; padding: 14px 24px 18px;
    border-top: 1px solid color-mix(in srgb, var(--color-border) 78%, transparent);
    background: color-mix(in srgb, var(--color-background) 82%, var(--color-background-soft) 18%);
  }

  [theme-mode='dark'] & .ant-modal-footer {
    border-top-color: rgba(148, 163, 184, 0.14); background: rgba(15, 23, 42, 0.68);
  }

  .ant-btn { border-radius: 10px; }

  .ant-radio-button-wrapper {
    border-color: color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
    background: color-mix(in srgb, var(--color-background) 88%, var(--color-background-soft) 12%);
    color: var(--color-text-2);
  }

  .ant-radio-button-wrapper:first-child { border-start-start-radius: 10px; border-end-start-radius: 10px; }

  .ant-radio-button-wrapper:last-child { border-start-end-radius: 10px; border-end-end-radius: 10px; }

  [theme-mode='dark'] & .ant-radio-button-wrapper {
    border-color: rgba(148, 163, 184, 0.2); background: rgba(15, 23, 42, 0.74);
    color: rgba(226, 232, 240, 0.78);
  }

  .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled) {
    z-index: 1; color: #fff; background: var(--color-primary); border-color: var(--color-primary);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 18%, transparent);
  }

  .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled)::before { background: transparent; }

  .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled):hover {
    color: #fff; background: color-mix(in srgb, var(--color-primary) 88%, #111827 12%);
    border-color: var(--color-primary);
  }

  [theme-mode='dark'] & .ant-radio-button-wrapper-checked:not(.ant-radio-button-wrapper-disabled) {
    color: rgba(255, 255, 255, 0.96); background: color-mix(in srgb, var(--color-primary) 82%, #0f172a 18%);
    border-color: color-mix(in srgb, var(--color-primary) 88%, #e2e8f0 12%);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 26%, transparent);
  }

  .ant-table-wrapper {
    border: 1px solid color-mix(in srgb, var(--color-border) 82%, transparent); border-radius: 14px;
    overflow: hidden;
    background: color-mix(in srgb, var(--color-background) 94%, var(--color-background-soft) 6%);
  }

  [theme-mode='dark'] & .ant-table-wrapper {
    border-color: rgba(148, 163, 184, 0.16); background: rgba(15, 23, 42, 0.72);
  }

  .ant-table { background: transparent; }

  .ant-table-thead > tr > th {
    background: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-background) 18%);
    color: var(--color-text-2); font-size: 12px; font-weight: 700;
  }

  [theme-mode='dark'] & .ant-table-thead > tr > th {
    background: rgba(30, 41, 59, 0.78); color: rgba(226, 232, 240, 0.74);
    border-bottom-color: rgba(148, 163, 184, 0.14);
  }

  .ant-table-tbody > tr > td {
    border-bottom-color: color-mix(in srgb, var(--color-border) 68%, transparent);
    background: color-mix(in srgb, var(--color-background) 96%, transparent);
  }

  [theme-mode='dark'] & .ant-table-tbody > tr > td {
    border-bottom-color: rgba(148, 163, 184, 0.1); background: rgba(15, 23, 42, 0.54);
  }

  .ant-table-tbody > tr.ant-table-row-selected > td {
    background: color-mix(in srgb, var(--color-primary) 9%, var(--color-background) 91%);
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.ant-table-row-selected > td {
    background: color-mix(in srgb, var(--color-primary) 14%, rgba(15, 23, 42, 0.76) 86%);
  }

  .ant-table-tbody > tr.batch-import-row-imported > td {
    background: color-mix(in srgb, #16a34a 8%, var(--color-background) 92%);
  }

  .ant-table-tbody > tr.batch-import-row-imported > td:first-child { box-shadow: inset 3px 0 0 #16a34a; }

  [theme-mode='dark'] & .ant-table-tbody > tr.batch-import-row-imported > td {
    background: color-mix(in srgb, #22c55e 12%, rgba(15, 23, 42, 0.74) 88%);
  }
`

const BatchImportTitle = styled.div`
  display: flex; align-items: flex-start; gap: 12px; color: var(--color-text);
`

const BatchImportTitleIcon = styled.div`
  display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px;
  flex: 0 0 auto; border-radius: 12px;
  color: color-mix(in srgb, var(--color-primary) 82%, var(--color-text) 18%);
  background: color-mix(in srgb, var(--color-primary) 12%, var(--color-background) 88%);
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%);

  [theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-primary) 18%, rgba(15, 23, 42, 0.82) 82%);
    border-color: color-mix(in srgb, var(--color-primary) 34%, rgba(148, 163, 184, 0.2) 66%);
  }
`

const BatchImportTitleText = styled.div`
  display: flex; flex-direction: column; gap: 4px; min-width: 0;

  strong { font-size: 16px; line-height: 1.35; color: var(--color-text); }

  span { font-size: 12px; line-height: 1.55; color: var(--color-text-3); white-space: normal; }
`

const BatchImportBody = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const BatchImportSourcePanel = styled.div`
  display: flex; flex-direction: column; align-items: stretch; gap: 12px; padding: 14px;
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 14px;
  background: color-mix(in srgb, var(--color-background) 86%, var(--color-background-soft) 14%);

  [theme-mode='dark'] & { border-color: rgba(148, 163, 184, 0.16); background: rgba(15, 23, 42, 0.62); }
`

const BatchImportSourceHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
`

const BatchImportPrimaryActions = styled.div`
  display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap;
`

const BatchImportSummary = styled.div`
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 14px; border-radius: 14px;
  background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary-mute) 12%);
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);

  [theme-mode='dark'] & { background: rgba(15, 23, 42, 0.64); border-color: rgba(148, 163, 184, 0.16); }
`

const BatchImportStat = styled.div<{ $tone?: 'danger' }>`
  display: inline-flex; align-items: baseline; gap: 6px; min-height: 30px; padding: 5px 9px;
  border-radius: 10px;
  border: 1px solid
    ${({ $tone }) =>
      $tone === 'danger'
        ? 'color-mix(in srgb, #ef4444 24%, var(--color-border) 76%)'
        : 'color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%)'};
  background: ${({ $tone }) =>
    $tone === 'danger'
      ? 'color-mix(in srgb, #ef4444 7%, var(--color-background) 93%)'
      : 'color-mix(in srgb, var(--color-background) 88%, var(--color-primary-mute) 12%)'};

  span { color: var(--color-text-3); font-size: 11px; font-weight: 700; }

  strong {
    color: ${({ $tone }) => ($tone === 'danger' ? '#dc2626' : 'var(--color-text)')};
    font-size: 13px; font-weight: 800;
  }

  [theme-mode='dark'] & {
    border-color: ${({ $tone }) => ($tone === 'danger' ? 'rgba(248, 113, 113, 0.28)' : 'rgba(148, 163, 184, 0.18)')};
    background: ${({ $tone }) => ($tone === 'danger' ? 'rgba(127, 29, 29, 0.18)' : 'rgba(30, 41, 59, 0.5)')};
  }

  [theme-mode='dark'] & strong {
    color: ${({ $tone }) => ($tone === 'danger' ? '#fca5a5' : 'rgba(248, 250, 252, 0.92)')};
  }
`

const BatchImportPath = styled.span`
  min-width: 160px; flex: 1; color: var(--color-text-3); overflow: hidden; white-space: nowrap;
  text-overflow: ellipsis;
`

const BatchCommitBanner = styled.div<{ $warning?: boolean }>`
  display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border-radius: 12px;
  border: 1px solid
    ${({ $warning }) =>
      $warning
        ? 'color-mix(in srgb, #f59e0b 28%, var(--color-border) 72%)'
        : 'color-mix(in srgb, #16a34a 26%, var(--color-border) 74%)'};
  background: ${({ $warning }) =>
    $warning
      ? 'color-mix(in srgb, #f59e0b 8%, var(--color-background) 92%)'
      : 'color-mix(in srgb, #16a34a 8%, var(--color-background) 92%)'};

  strong { color: var(--color-text); font-size: 13px; line-height: 1.55; }

  span { color: var(--color-text-3); font-size: 12px; line-height: 1.55; }

  [theme-mode='dark'] & {
    border-color: ${({ $warning }) => ($warning ? 'rgba(251, 191, 36, 0.28)' : 'rgba(74, 222, 128, 0.28)')};
    background: ${({ $warning }) => ($warning ? 'rgba(120, 53, 15, 0.2)' : 'rgba(20, 83, 45, 0.2)')};
  }
`

const BatchCandidateTitleCell = styled.div`
  display: flex; flex-direction: column; gap: 4px; min-width: 0;

  strong { color: var(--color-text); font-size: 13px; line-height: 1.35; }

  span { color: var(--color-text-3); font-size: 12px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
`

const BatchCandidateMeta = styled.div`
  display: flex; flex-direction: column; gap: 4px; min-width: 0; color: var(--color-text-2); font-size: 12px;

  span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
`

const BatchCandidateIssueCell = styled.div`
  display: flex; flex-wrap: wrap; gap: 4px;
`

const BatchImportEmptyState = styled.div`
  display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 178px;
  gap: 10px; border: 1px dashed color-mix(in srgb, var(--color-border) 72%, var(--color-primary) 28%);
  border-radius: 14px; color: var(--color-text-3);
  background: color-mix(in srgb, var(--color-background-soft) 64%, transparent); font-size: 13px;

  svg { color: color-mix(in srgb, var(--color-primary) 72%, var(--color-text-3) 28%); }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.2); background: rgba(15, 23, 42, 0.42);
    color: rgba(203, 213, 225, 0.68);
  }
`

const WorkspaceLayout = styled.div<{ $assistantCollapsed?: boolean }>`
  flex: 1; height: 100%; min-height: 0; display: grid;
  grid-template-columns: ${({ $assistantCollapsed }) =>
    $assistantCollapsed ? `minmax(0, 1fr) ${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'minmax(0, 1fr) 400px'};
  gap: 18px; align-items: stretch;

  @media (max-width: 1359px) { grid-template-columns: minmax(0, 1fr); }
`

const WorkspaceMain = styled.div`
  flex: 1; height: 100%; min-width: 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
  gap: 14px;
`

const WorkspaceTabs = styled(Tabs)`
  display: flex; flex: 1; min-height: 0; flex-direction: column; overflow: hidden;

  .ant-tabs-nav { margin: 0 0 14px; flex: none; }

  .ant-tabs-nav::before { border-bottom-color: transparent; }

  .ant-tabs-nav-wrap {
    padding: 4px; border-radius: 16px;
    border: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
    background: color-mix(in srgb, var(--color-background) 78%, var(--color-background-soft) 22%);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.62), 0 10px 22px rgba(15, 23, 42, 0.04);
  }

  .ant-tabs-nav-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; width: 100%; }

  .ant-tabs-tab {
    margin: 0 !important; padding: 10px 14px !important; border-radius: 14px; transition: all 0.18s ease;
    justify-content: center;
  }

  .ant-tabs-tab-btn { width: 100%; display: flex; justify-content: center; }

  .ant-tabs-tab:hover { color: var(--color-text); }

  .ant-tabs-tab-active {
    background: color-mix(in srgb, var(--color-primary) 10%, var(--color-background) 90%);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.06);
  }

  .ant-tabs-ink-bar { display: none; }

  .ant-tabs-content-holder,
  .ant-tabs-content { display: flex; flex: 1; min-height: 0; height: 100%; overflow: hidden; flex-direction: column; }

  .ant-tabs-tabpane { flex: 1; min-height: 0; height: 100%; overflow: hidden; }

  .ant-tabs-tabpane:not(.ant-tabs-tabpane-hidden) { display: flex; flex-direction: column; }

  .ant-tabs-tabpane-hidden { display: none !important; }

  [theme-mode='dark'] & {
    .ant-tabs-nav-wrap {
      border-color: rgba(148, 163, 184, 0.14); background: rgba(255, 255, 255, 0.03);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 16px 28px rgba(0, 0, 0, 0.18);
    }

    .ant-tabs-tab-active { background: rgba(74, 222, 128, 0.1); box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18); }
  }
`

const TabLabel = styled.div`
  display: inline-flex; align-items: center; gap: 8px; font-weight: 600;
`

const TabIconBubble = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border-radius: 999px; color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
`

const TabCount = styled.span`
  display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px;
  padding: 0 8px; border-radius: 999px; font-size: 12px; color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, transparent);
`

const AssistantPane = styled.div<{ $collapsed?: boolean }>`
  flex: 1;
  min-width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : '0')};
  min-height: 0; height: 100%; align-self: stretch; display: flex; flex-direction: column; overflow: hidden;
`

const AssistantPanelShell = styled.div<{ $collapsed?: boolean }>`
  display: flex; flex: 1; min-height: 0; height: 100%; overflow: hidden;
  border-radius: ${({ $collapsed }) => ($collapsed ? '0' : '20px')};
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.06);

  > * { flex: 1; min-width: 0; min-height: 0; }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.82) 0%, rgba(29, 35, 42, 0.96) 100%);
    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.22);
  }
`

const AssistantHint = styled.div`
  flex: none; margin-bottom: 12px; padding: 12px 14px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-warning, #faad14) 22%, var(--color-border) 78%);
  background: color-mix(in srgb, var(--color-warning, #faad14) 8%, var(--color-background) 92%);
  color: var(--color-text-2); font-size: 12px; line-height: 1.6;

  [theme-mode='dark'] & {
    border-color: rgba(250, 173, 20, 0.2); background: rgba(250, 173, 20, 0.08);
    color: rgba(226, 232, 240, 0.82);
  }
`

const Content = styled.div`
  flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 16px; overflow: hidden;
`

const DiscoverToolbar = styled.div`
  display: flex; align-items: stretch; gap: 12px; padding: 14px; border-radius: 18px;
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 12px 26px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.42);

  @media (max-width: 960px) { flex-direction: column; align-items: stretch; }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.82) 0%, rgba(29, 35, 42, 0.94) 100%);
    box-shadow: 0 14px 30px rgba(0, 0, 0, 0.2);
  }
`

const SearchInputWrap = styled.div`
  display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0; min-height: 56px; padding: 0 16px;
  border-radius: 16px;
  border: 1.5px solid color-mix(in srgb, var(--color-primary) 30%, var(--color-border) 70%);
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-background) 94%, white 6%) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 10px 22px rgba(22, 163, 74, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.52);
  color: color-mix(in srgb, var(--color-primary) 64%, var(--color-text-2) 36%);
  transition: border-color 0.18s ease, box-shadow 0.18s ease, transform 0.18s ease;

  &:focus-within {
    border-color: color-mix(in srgb, var(--color-primary) 66%, white 34%);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-primary) 14%, transparent), 0 16px 34px rgba(22, 163, 74, 0.12);
    transform: translateY(-1px);
  }

  .ant-input { font-size: 15px; font-weight: 600; }

  .ant-input::placeholder { color: var(--color-text-3); font-weight: 500; }

  [theme-mode='dark'] & {
    border-color: rgba(74, 222, 128, 0.28);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.88) 0%, rgba(29, 35, 42, 0.96) 100%);
    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
`

const SearchActionGroup = styled.div`
  display: flex; align-items: stretch; gap: 10px; flex-wrap: wrap;

  .ant-btn,
  .ant-select { height: 56px; }

  .ant-btn { min-width: 104px; border-radius: 16px; font-weight: 600; box-shadow: 0 10px 22px rgba(15, 23, 42, 0.06); }

  .ant-select .ant-select-selector {
    height: 56px !important; border-radius: 16px !important; align-items: center;
    border-width: 1.5px !important;
  }

  @media (max-width: 960px) { width: 100%; }
`

const AiDiscoverQueryBlock = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px;
`

const AiDiscoverQueryLabel = styled.div`
  font-size: 13px; font-weight: 500; color: var(--color-text);
`

const AiDiscoverModalDesc = styled.div`
  font-size: 13px; color: var(--color-text-2); margin-bottom: 16px;
`

const AiDiscoverModuleBlock = styled.div`
  border: 1px solid var(--color-border); border-radius: 8px; margin-bottom: 8px; overflow: hidden;
`

const AiDiscoverModuleHeader = styled.div`
  display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer;
  background: var(--color-background-soft);

  &:hover { background: var(--color-background-mute); }
`

const AiDiscoverModuleName = styled.span`
  font-weight: 500; font-size: 13px;
`

const AiDiscoverModuleCount = styled.span`
  font-size: 11px; color: var(--color-text-3); margin-left: auto;
`

const AiDiscoverExpandIcon = styled.span<{ $expanded: boolean }>`
  font-size: 12px; transition: transform 0.2s;
  transform: rotate(${({ $expanded }) => ($expanded ? '90deg' : '0deg')});
`

const AiDiscoverItemList = styled.div`
  padding: 4px 12px 8px 36px;
`

const AiDiscoverItemRow = styled.div`
  display: flex; align-items: center; gap: 8px; padding: 4px 0;
`

const AiDiscoverItemName = styled.span`
  font-size: 12px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const AiDiscoverItemType = styled.span`
  font-size: 10px; color: var(--color-text-3); padding: 1px 6px; background: var(--color-background-soft);
  border-radius: 4px;
`

const AiDiscoverEmptyHint = styled.div`
  font-size: 12px; color: var(--color-text-3); padding: 8px 0;
`

const DiscoverStatusBanner = styled.div`
  display: inline-flex; align-items: center; gap: 8px; padding: 10px 12px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 16%, var(--color-border) 84%);
  background: color-mix(in srgb, var(--color-primary) 8%, var(--color-background) 92%); font-size: 12px;
  color: var(--color-text-2);

  .spin { animation: spin 1s linear infinite; }

  [theme-mode='dark'] & {
    border-color: rgba(74, 222, 128, 0.16); background: rgba(74, 222, 128, 0.08);
    color: rgba(226, 232, 240, 0.8);
  }
`

const DiscoverStateCard = styled.div`
  min-height: 220px; border-radius: 18px;
  border: 1px dashed color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
  padding: 24px; text-align: center; color: var(--color-text-2);

  .spin { animation: spin 1s linear infinite; }

  @keyframes spin {
    from { transform: rotate(0deg); }

    to { transform: rotate(360deg); }
  }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.16);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.82) 0%, rgba(29, 35, 42, 0.94) 100%);
    color: rgba(226, 232, 240, 0.84);
  }
`

const LibraryToolbar = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 16px 18px;
  border-radius: 18px;
  border: 1px solid color-mix(in srgb, var(--color-border) 86%, var(--color-primary) 14%);
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--color-background) 96%, #f8fbf6 4%) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 14px 28px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.52);

  @media (max-width: 960px) { flex-direction: column; align-items: stretch; }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.84) 0%, rgba(29, 35, 42, 0.96) 100%);
    box-shadow: 0 16px 30px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const LibraryActionGroup = styled.div`
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px;
  margin-left: auto;

  .ant-btn {
    min-height: 44px; border-radius: 14px; padding-inline: 14px; font-weight: 600;
    box-shadow: 0 10px 22px rgba(15, 23, 42, 0.06);
  }

  @media (max-width: 960px) { margin-left: 0; justify-content: flex-start; }
`
const ListSectionHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const ListSectionTitle = styled.div`
  font-size: 16px; font-weight: 700; color: var(--color-text);
`

const ListSectionHint = styled.div`
  margin-top: 4px; font-size: 12px; line-height: 1.6; color: var(--color-text-3);
`

const DiscoverList = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 16px; min-height: 0; overflow-y: auto;
  padding-right: 4px; padding-bottom: 8px;
`

const DiscoverCard = styled.div`
  display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: stretch; gap: 16px; min-width: 0;
  padding: 18px; border-radius: 18px;
  border: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.4);
  transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;

  &:hover {
    transform: translateY(-1px);
    border-color: color-mix(in srgb, var(--color-primary) 32%, var(--color-border) 68%);
    box-shadow: 0 16px 28px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.48);
  }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.82) 0%, rgba(29, 35, 42, 0.94) 100%);
    box-shadow: 0 12px 26px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  [theme-mode='dark'] &:hover {
    border-color: rgba(74, 222, 128, 0.32);
    box-shadow: 0 18px 30px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }

  @media (max-width: 900px) { grid-template-columns: 1fr; min-height: 236px; height: 236px; }
`

const DiscoverCoverSection = styled.div`
  position: relative; isolation: isolate; width: 104px; min-width: 104px; height: 142px; overflow: hidden;
  border-radius: 18px 16px 16px 18px;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(154, 106, 22, 0.1) 100%);
  box-shadow: 0 12px 24px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.36);

  &::before {
    content: ''; position: absolute; inset: 0 auto 0 0; width: 12px; border-radius: 18px 0 0 18px;
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.22) 0%, rgba(15, 23, 42, 0.08) 100%);
    box-shadow: inset -1px 0 0 rgba(255, 255, 255, 0.18), inset 1px 0 0 rgba(15, 23, 42, 0.1); z-index: 2;
  }

  &::after {
    content: ''; position: absolute; inset: 8px 8px 8px auto; width: 14px; border-radius: 999px;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.36) 0%, rgba(255, 255, 255, 0.04) 100%);
    opacity: 0.72; z-index: 2;
  }

  @media (max-width: 900px) { width: 100%; height: 132px; }
`

const DiscoverCoverFallback = styled.div`
  position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 10px; padding-left: 12px; color: rgba(15, 23, 42, 0.62);
  border-radius: 18px 16px 16px 18px;
  background:
    radial-gradient(circle at top left, rgba(16, 185, 129, 0.24) 0%, transparent 36%),
    radial-gradient(circle at bottom right, rgba(154, 106, 22, 0.16) 0%, transparent 40%),
    linear-gradient(135deg, rgba(255, 255, 255, 0.92) 0%, rgba(241, 245, 249, 0.96) 100%);

  [theme-mode='dark'] & {
    color: rgba(226, 232, 240, 0.86);
    background:
      radial-gradient(circle at top left, rgba(74, 222, 128, 0.18) 0%, transparent 34%),
      radial-gradient(circle at bottom right, rgba(251, 191, 36, 0.12) 0%, transparent 40%),
      linear-gradient(135deg, rgba(22, 28, 35, 0.98) 0%, rgba(29, 35, 42, 0.96) 100%);
  }
`

const DiscoverMain = styled.div`
  display: flex; flex-direction: column; gap: 10px; min-width: 0;
`

const DiscoverCardHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
`

const DiscoverTitle = styled.div`
  flex: 1; min-width: 0; font-size: 15px; font-weight: 600; line-height: 1.5;
`

const DiscoverAuthors = styled.div`
  font-size: 12px; line-height: 1.6; color: var(--color-text-2);

  [theme-mode='dark'] & { color: rgba(226, 232, 240, 0.76); }
`

const DiscoverVenueLine = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: baseline; font-size: 13px;
  line-height: 1.55;

  span { color: var(--color-text-3); font-weight: 600; }

  strong { min-width: 0; color: var(--color-text); font-weight: 700; }
`

const DiscoverJournalMetricsRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px;

  .ant-tag {
    margin-inline-end: 0; min-height: 26px; padding: 3px 9px; border-radius: 999px; display: inline-flex;
    align-items: center; font-weight: 600;
  }
`

const DiscoverMetaRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;

  .ant-tag {
    margin-inline-end: 0; min-height: 28px; padding: 3px 10px; border-radius: 999px; font-weight: 600;
    display: inline-flex; align-items: center;
  }
`

const DiscoverAiInsightPanel = styled.div`
  display: grid; grid-template-columns: 82px minmax(0, 1fr); gap: 12px; padding: 12px; border-radius: 14px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 20%, var(--color-border) 80%);
  background:
    radial-gradient(circle at top left, color-mix(in srgb, var(--color-primary) 12%, transparent) 0%, transparent 48%),
    color-mix(in srgb, var(--color-primary) 7%, var(--color-background) 93%);

  [theme-mode='dark'] & {
    border-color: rgba(74, 222, 128, 0.18);
    background: radial-gradient(circle at top left, rgba(74, 222, 128, 0.1) 0%, transparent 48%), rgba(74, 222, 128, 0.06);
  }

  @media (max-width: 720px) { grid-template-columns: 1fr; }
`

const DiscoverRelevanceBadge = styled.div`
  display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 78px;
  border-radius: 12px;
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--color-primary) 86%, #ffffff 14%) 0%,
    color-mix(in srgb, var(--color-primary) 72%, #0f766e 28%) 100%
  );
  color: #ffffff; font-size: 24px; font-weight: 800; line-height: 1;
  box-shadow: 0 10px 22px color-mix(in srgb, var(--color-primary) 22%, transparent);

  span { margin-top: 2px; font-size: 11px; font-weight: 700; opacity: 0.9; }

  small { margin-top: 5px; font-size: 11px; font-weight: 700; opacity: 0.9; }
`

const DiscoverAiInsightBody = styled.div`
  display: flex; flex-direction: column; gap: 9px; min-width: 0;
`

const DiscoverAiInsightBlock = styled.div`
  display: flex; flex-direction: column; gap: 3px; min-width: 0;

  span {
    font-size: 12px; font-weight: 700;
    color: color-mix(in srgb, var(--color-primary) 74%, var(--color-text) 26%);
  }

  p { margin: 0; font-size: 13px; line-height: 1.62; color: var(--color-text-2); }

  [theme-mode='dark'] & span { color: rgba(134, 239, 172, 0.9); }
`

const DiscoverAbstract = styled.div`
  font-size: 13px; line-height: 1.65; color: var(--color-text-3); display: -webkit-box; -webkit-line-clamp: 4;
  -webkit-box-orient: vertical; overflow: hidden;

  [theme-mode='dark'] & { color: rgba(203, 213, 225, 0.7); }
`

const DiscoverActions = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto;

  .ant-btn { min-height: 34px; border-radius: 12px; padding-inline: 12px; font-weight: 600; }
`

const RefGrid = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 16px; min-height: 0; overflow-y: auto;
  padding: 0 4px 16px 4px;
`

const RefCard = styled.div`
  display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: stretch; min-height: 174px;
  overflow: hidden; border: 1px solid color-mix(in srgb, var(--color-border) 88%, var(--color-primary) 12%);
  border-radius: 20px;
  background: linear-gradient(180deg, var(--color-background) 0%, color-mix(in srgb, var(--color-background-soft) 78%, var(--color-background) 22%) 100%);
  cursor: pointer; transition: transform 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;

  &:hover {
    border-color: color-mix(in srgb, var(--color-primary) 34%, var(--color-border) 66%);
    transform: translateY(-1px); box-shadow: 0 12px 28px rgba(15, 23, 42, 0.08);
  }

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(36, 42, 49, 0.78) 0%, rgba(29, 35, 42, 0.9) 100%);
    box-shadow: 0 12px 24px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }

  [theme-mode='dark'] &:hover {
    border-color: rgba(74, 222, 128, 0.34);
    background: linear-gradient(180deg, rgba(41, 48, 56, 0.84) 0%, rgba(34, 40, 48, 0.94) 100%);
    box-shadow: 0 16px 28px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  @media (max-width: 900px) { grid-template-columns: 1fr; }
`

function getRefScoreBadgePalette(tone: string) {
  switch (tone) {
    case 'red':
      return {
        lightBg: 'rgba(239, 68, 68, 0.12)',
        lightBorder: 'rgba(239, 68, 68, 0.22)',
        lightColor: '#b91c1c',
        darkBg: 'rgba(239, 68, 68, 0.16)',
        darkBorder: 'rgba(248, 113, 113, 0.26)',
        darkColor: '#fecaca'
      }
    case 'orange':
    case 'gold':
      return {
        lightBg: 'rgba(245, 158, 11, 0.14)',
        lightBorder: 'rgba(245, 158, 11, 0.24)',
        lightColor: '#b45309',
        darkBg: 'rgba(245, 158, 11, 0.16)',
        darkBorder: 'rgba(251, 191, 36, 0.24)',
        darkColor: '#fde68a'
      }
    case 'green':
    case 'success':
      return {
        lightBg: 'rgba(16, 185, 129, 0.14)',
        lightBorder: 'rgba(16, 185, 129, 0.24)',
        lightColor: '#047857',
        darkBg: 'rgba(16, 185, 129, 0.16)',
        darkBorder: 'rgba(52, 211, 153, 0.24)',
        darkColor: '#bbf7d0'
      }
    default:
      return {
        lightBg: 'rgba(31, 122, 122, 0.12)',
        lightBorder: 'rgba(31, 122, 122, 0.2)',
        lightColor: '#0f766e',
        darkBg: 'rgba(45, 138, 87, 0.16)',
        darkBorder: 'rgba(74, 222, 128, 0.24)',
        darkColor: '#bbf7d0'
      }
  }
}

const RefHeader = styled.div`
  display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;

  @media (max-width: 900px) { flex-direction: column; align-items: flex-start; }
`

const RefTitleBlock = styled.div`
  display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 6px;
`

const RefScoreBadge = styled.div<{ $tone: string }>`
  ${({ $tone }) => {
    const palette = getRefScoreBadgePalette($tone)
    return `
      --ref-score-bg: ${palette.lightBg};
      --ref-score-border: ${palette.lightBorder};
      --ref-score-color: ${palette.lightColor};
      --ref-score-bg-dark: ${palette.darkBg};
      --ref-score-border-dark: ${palette.darkBorder};
      --ref-score-color-dark: ${palette.darkColor};
    `
  }}

  display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; padding: 6px 10px;
  border-radius: 999px; border: 1px solid var(--ref-score-border); background: var(--ref-score-bg);
  color: var(--ref-score-color); font-size: 12px; font-weight: 700; line-height: 1; white-space: nowrap;

  [theme-mode='dark'] & {
    border-color: var(--ref-score-border-dark); background: var(--ref-score-bg-dark);
    color: var(--ref-score-color-dark);
  }
`

const RefActions = styled.div`
  display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-left: auto;

  .ant-btn { display: inline-flex; align-items: center; border-radius: 12px; padding-inline: 12px; height: 32px; }
`

const RefCoverSection = styled.div`
  position: relative; isolation: isolate; width: 104px; min-width: 104px; height: 142px; overflow: hidden;
  border-radius: 18px 16px 16px 18px;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(154, 106, 22, 0.1) 100%);

  &::before {
    content: ''; position: absolute; inset: 0 auto 0 0; width: 12px; border-radius: 18px 0 0 18px;
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.22) 0%, rgba(15, 23, 42, 0.08) 100%);
    box-shadow: inset -1px 0 0 rgba(255, 255, 255, 0.18), inset 1px 0 0 rgba(15, 23, 42, 0.1); z-index: 2;
  }

  &::after {
    content: ''; position: absolute; inset: 8px 8px 8px auto; width: 14px; border-radius: 999px;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.36) 0%, rgba(255, 255, 255, 0.04) 100%);
    opacity: 0.72; z-index: 2;
  }

  @media (max-width: 900px) { width: 100%; height: 132px; }
`

const RefCoverImage = styled.img`
  position: relative; z-index: 1; width: 100%; height: 100%; object-fit: cover; object-position: center top;
  display: block;
`

const RefCoverFallback = styled.div`
  position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 10px; padding-left: 12px; color: rgba(15, 23, 42, 0.62);
  background:
    radial-gradient(circle at top left, rgba(16, 185, 129, 0.24) 0%, transparent 36%),
    radial-gradient(circle at bottom right, rgba(154, 106, 22, 0.16) 0%, transparent 40%),
    linear-gradient(135deg, rgba(255, 255, 255, 0.92) 0%, rgba(241, 245, 249, 0.96) 100%);

  [theme-mode='dark'] & {
    color: rgba(226, 232, 240, 0.86);
    background:
      radial-gradient(circle at top left, rgba(74, 222, 128, 0.18) 0%, transparent 34%),
      radial-gradient(circle at bottom right, rgba(251, 191, 36, 0.12) 0%, transparent 40%),
      linear-gradient(135deg, rgba(22, 28, 35, 0.98) 0%, rgba(29, 35, 42, 0.96) 100%);
  }
`

const RefCoverHint = styled.div`
  padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 600;
  background: rgba(255, 255, 255, 0.58); color: rgba(15, 23, 42, 0.68);

  [theme-mode='dark'] & { background: rgba(255, 255, 255, 0.08); color: rgba(226, 232, 240, 0.82); }
`

const RefCoverFallbackInitial = styled.div`
  display: inline-flex; align-items: center; justify-content: center; width: 42px; height: 42px;
  border-radius: 14px; font-size: 18px; font-weight: 700; background: rgba(255, 255, 255, 0.56);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.52);

  [theme-mode='dark'] & { background: rgba(255, 255, 255, 0.08); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.1); }
`

const RefBody = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; overflow: hidden;
  padding: 16px 16px 22px;
`

const RefTitle = styled.div`
  font-weight: 700; font-size: 16px; line-height: 1.55; color: var(--color-text); display: -webkit-box;
  -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;

  [theme-mode='dark'] & { color: rgba(248, 250, 252, 0.96); }
`

const RefAuthors = styled.div`
  font-size: 12px; color: var(--color-text-2); line-height: 1.65; display: -webkit-box; -webkit-line-clamp: 1;
  -webkit-box-orient: vertical; overflow: hidden;

  [theme-mode='dark'] & { color: rgba(226, 232, 240, 0.74); }
`

const RefSourceRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;

  .ant-tag {
    margin-inline-end: 0; min-height: 28px; padding: 3px 10px; border-radius: 999px; font-weight: 600;
    display: inline-flex; align-items: center;
  }
`

const RefAbstract = styled.div`
  font-size: 13px; line-height: 1.65; color: var(--color-text-3); display: -webkit-box; -webkit-line-clamp: 4;
  -webkit-box-orient: vertical; overflow: hidden;
`

const RefFooter = styled.div`
  display: flex; justify-content: space-between; align-items: flex-end; margin-top: auto; gap: 12px;
  flex-wrap: wrap;
`

const RefMeta = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px;

  .ant-tag {
    margin-inline-end: 0; min-height: 28px; padding: 3px 10px; border-radius: 999px; font-weight: 600;
    display: inline-flex; align-items: center;
  }
`

const DetailContent = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const Section = styled.div`
  display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border-radius: 14px;
  border: 1px solid var(--color-border-soft);
  background: linear-gradient(180deg, var(--color-background) 0%, var(--color-background-soft) 100%);
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.42);

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.14);
    background: linear-gradient(180deg, rgba(38, 44, 51, 0.82) 0%, rgba(31, 37, 44, 0.92) 100%);
    box-shadow: 0 12px 24px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }
`

const SectionTitle = styled.div`
  font-weight: 600; font-size: 13px; color: var(--color-text-2); display: flex; align-items: center;

  [theme-mode='dark'] & { color: rgba(226, 232, 240, 0.84); }
`

const SectionTitleRow = styled.div`
  display: flex; justify-content: space-between; align-items: center;
`

const InfoRow = styled.div`
  display: flex; align-items: center; gap: 8px; font-size: 13px; flex-wrap: wrap;
`

const InfoLabel = styled.span`
  min-width: 60px; color: var(--color-text-3);

  [theme-mode='dark'] & { color: rgba(203, 213, 225, 0.56); }
`

const AbstractText = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--color-text-2); padding: 12px;
  background: var(--color-background-soft); border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--color-border-soft) 86%, transparent);

  [theme-mode='dark'] & {
    color: rgba(226, 232, 240, 0.78); background: rgba(255, 255, 255, 0.025);
    border-color: rgba(148, 163, 184, 0.12);
  }
`

const AISummaryText = styled(AbstractText)`
  border-left: 3px solid var(--color-primary);
`

const EmptySection = styled.div`
  display: flex; align-items: center; justify-content: space-between; padding: 12px;
  background: var(--color-background-soft); border-radius: 6px; font-size: 13px; color: var(--color-text-3);
  border: 1px solid color-mix(in srgb, var(--color-border-soft) 86%, transparent); gap: 12px;

  [theme-mode='dark'] & {
    color: rgba(203, 213, 225, 0.58); background: rgba(255, 255, 255, 0.022);
    border-color: rgba(148, 163, 184, 0.12);
  }
`

const PdfInfo = styled.div`
  display: flex; align-items: flex-start; gap: 8px; flex-wrap: wrap; min-width: 0;

  .ant-btn { flex: 0 0 auto; }
`

const PdfFileTag = styled(Tag)`
  flex: 0 1 100%; min-width: 0; width: 100%; max-width: 100%; margin-inline-end: 0; box-sizing: border-box;
  display: inline-flex; align-items: center;

  .ant-tag-icon { flex: 0 0 auto; }
`

const PdfFileName = styled.span`
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const ParsedTextBlock = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const ParsedTextLabel = styled.div`
  font-size: 11px; color: var(--color-text-3);
`

const ParsedTextContent = styled.pre`
  padding: 12px; background: var(--color-background-soft); border-radius: 6px; font-family: monospace;
  font-size: 11px; white-space: pre-wrap; word-break: break-all; max-height: 200px; overflow-y: auto;
  color: var(--color-text-2); border: 1px solid color-mix(in srgb, var(--color-border-soft) 86%, transparent);

  [theme-mode='dark'] & {
    color: rgba(226, 232, 240, 0.76); background: rgba(255, 255, 255, 0.024);
    border-color: rgba(148, 163, 184, 0.12);
  }
`

const BibtexBlock = styled.pre`
  padding: 12px; background: var(--color-background-soft); border-radius: 6px; font-family: monospace;
  font-size: 11px; white-space: pre-wrap; word-break: break-all; max-height: 200px; overflow-y: auto;
  border: 1px solid color-mix(in srgb, var(--color-border-soft) 86%, transparent);

  [theme-mode='dark'] & { background: rgba(255, 255, 255, 0.024); border-color: rgba(148, 163, 184, 0.12); }
`

const ImageGrid = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px;
`

const ImageCard = styled.div`
  display: flex; flex-direction: column; align-items: center; gap: 4px;
`

const ImageName = styled.div`
  font-size: 11px; color: var(--color-text-3); text-align: center; max-width: 140px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; cursor: pointer;
  &:hover { color: var(--color-primary); text-decoration: underline; }
`

const ImageRenameInput = styled(Input)`
  width: 140px; font-size: 11px; text-align: center;
`

export default ReferencesPage
