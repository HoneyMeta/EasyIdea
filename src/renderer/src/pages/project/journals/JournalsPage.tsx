import { BookmarkSimple, CaretDown, CaretUp, MagnifyingGlass, Sparkle, SpinnerGap, X } from '@phosphor-icons/react'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import { BUILTIN_JOURNALS_WORKFLOW_SKILL } from '@renderer/services/BuiltInSkillService'
import { loggerService } from '@renderer/services/LoggerService'
import { getJournalsTourSteps } from '@renderer/services/tour'
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  InputNumber,
  message,
  Modal,
  Pagination,
  Select,
  Space,
  Splitter,
  Table,
  Tag
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled, { createGlobalStyle, css } from 'styled-components'

import ModuleChatPanel, { type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import {
  getFavoriteJournals,
  getJournalDataMeta,
  hasJournalAccessToken,
  type JournalDataBundle,
  type JournalRecord,
  type JournalSearchFilters,
  searchJournalData,
  toggleJournalFavorite
} from './journalDataService'
import { applyJournalFavoriteNotes, getJournalFavoriteNote, setJournalFavoriteNote } from './journalFavoriteNotes'
import { dismissJournalNotice, isJournalNoticeDismissed } from './journalNoticeState'
import { subscribeJournalsSmartMatchSync } from './journalSmartMatchSync'
import { type JournalsViewState, loadJournalsViewState, saveJournalsViewState } from './journalViewState'

const logger = loggerService.withContext('JournalsPage')

const WOS_OPTIONS = ['SCIE', 'SSCI', 'AHCI', 'ESCI']
const JCR_QUARTILES = ['Q1', 'Q2', 'Q3', 'Q4']
const CAS_QUARTILES = ['1', '2', '3', '4']
const CAS_NOTICE_ID = 'cas-2026-data-tip'

function formatCasQuartileLabel(value?: string | null, fallback = '-'): string {
  const normalized = (value || '').trim()
  if (!normalized || normalized === '-') return fallback

  let compact = normalized.startsWith('中科院') ? normalized.slice(3).trim() : normalized

  if (compact.startsWith('一区')) compact = `1${compact.slice(2)}`
  else if (compact.startsWith('二区')) compact = `2${compact.slice(2)}`
  else if (compact.startsWith('三区')) compact = `3${compact.slice(2)}`
  else if (compact.startsWith('四区')) compact = `4${compact.slice(2)}`

  const digitMatch = compact.match(/^([1-4])(区)?(.*)$/)
  if (digitMatch) {
    const [, quartile, , rawSuffix] = digitMatch
    const suffix = (rawSuffix || '').trim()
    return `中科院${quartile}区${suffix ? ` ${suffix}` : ''}`
  }

  if (compact.includes('区')) {
    return compact.startsWith('中科院') ? compact : `中科院${compact}`
  }

  return normalized.startsWith('中科院') ? normalized : `中科院${normalized}`
}

function formatSubjectQuartileLabel(value?: string | null, fallback = '-'): string {
  const normalized = (value || '').trim()
  if (!normalized || normalized === '-') return fallback

  if (/^[一二三四]区/.test(normalized)) return normalized

  const digitMatch = normalized.match(/^([1-4])(区)?(.*)$/)
  if (digitMatch) {
    const [, quartile, hasSuffix, rawSuffix] = digitMatch
    if (hasSuffix) return normalized
    return `${quartile}区${rawSuffix || ''}`.trim()
  }

  return normalized
}

function getQuartileBucket(value?: string | null): string | null {
  const normalized = (value || '').trim()
  if (!normalized) return null

  const digitMatch = normalized.match(/^Q?([1-4])(区)?/i)
  if (digitMatch) return digitMatch[1]

  const chineseMatch = normalized.match(/^([一二三四])区?/)
  if (!chineseMatch) return null

  return (
    {
      一: '1',
      二: '2',
      三: '3',
      四: '4'
    }[chineseMatch[1]] || null
  )
}

function getSubjectQuartileLabels(journal: JournalRecord | null): string[] {
  if (!journal) return []

  const values = [
    journal.subject1Quartile,
    journal.subject2Quartile,
    journal.subject3Quartile,
    journal.subject4Quartile,
    journal.subject5Quartile,
    journal.subject6Quartile
  ]
    .map((value) => getQuartileBucket(value))
    .filter((value): value is string => Boolean(value))

  return [...new Set(values)].sort((left, right) => Number(left) - Number(right)).map((value) => `${value}区`)
}

function formatSubjectQuartileSummary(journal: JournalRecord | null, fallback = '-'): string {
  const labels = getSubjectQuartileLabels(journal)
  return labels.length > 0 ? labels.join(' / ') : fallback
}

function toJournalSlug(journal: string): string {
  return encodeURIComponent((journal || 'journal').trim().replace(/\s+/g, '-').slice(0, 80))
}

function buildJournalDetailPath(projectId: string, journal: JournalRecord): string {
  return `/project/${projectId}/journals/detail/${encodeURIComponent(journal.journalId)}/${toJournalSlug(journal.journal)}`
}

function getJournalOfficialLinks(journal: JournalRecord): NonNullable<JournalRecord['officialLinks']> {
  return Array.isArray(journal.officialLinks) ? journal.officialLinks.filter((link) => link.url?.trim()) : []
}

function buildOfficialWebsiteSearchPrompt(journal: JournalRecord): string {
  const issnLine = journal.issnCombined || [journal.issn, journal.eissn].filter(Boolean).join(' / ') || '-'

  return [
    '你现在在 journals 页为单本期刊搜索官网。',
    `目标期刊：${journal.journal}`,
    `Journal ID：${journal.journalId}`,
    `ISSN/EISSN：${issnLine}`,
    `JCR 学科：${journal.jcrCategory2024 || '-'}`,
    `中科院大类：${journal.majorCategory || '-'}`,
    '必须遵守 OpenCode Only：直接调用可用 MCP 工具，不要输出 legacy tool_calls JSON。',
    '请调用 journals_search_official_site，优先搜索官网、投稿入口、Author Guidelines 或 Instructions for Authors。',
    'MCP 工具只负责确定性搜索和回显，不会在工具内部做 AI 推理；可信性判断由当前 OpenCode 会话完成。',
    '最终请用 Markdown 链接回显可信官网，例如 [官网](https://...)；若结果不确定，明确标注“待核实”。',
    '不要启动投稿自动化，不要打开旧 AI 投递流程，不要尝试自动填写投稿表单。'
  ].join('\n\n')
}

const JournalsPage: FC = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { id } = useParams<{ id: string }>()
  const { project } = useProject(id)
  const [messageApi, messageContextHolder] = message.useMessage()

  useTour({
    tourId: 'journals',
    steps: getJournalsTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 800
  })

  const [authVersion, setAuthVersion] = useState(0)
  const [meta, setMeta] = useState<JournalDataBundle | null>(null)
  const [results, setResults] = useState<JournalRecord[]>([])
  const [favoriteResults, setFavoriteResults] = useState<JournalRecord[]>([])
  const [resultTotal, setResultTotal] = useState(0)
  const [loadingMeta, setLoadingMeta] = useState(false)
  const [loadingData, setLoadingData] = useState(false)
  const [favoriteLoading, setFavoriteLoading] = useState(false)
  const [favoritesLoaded, setFavoritesLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selectedJournal, setSelectedJournal] = useState<JournalRecord | null>(null)
  const [openJournalTabs, setOpenJournalTabs] = useState<JournalRecord[]>([])
  const [activeTabKey, setActiveTabKey] = useState('search')
  const [showCasNotice, setShowCasNotice] = useState(() => !isJournalNoticeDismissed(CAS_NOTICE_ID))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [hasSearched, setHasSearched] = useState(false)
  const [resultMode, setResultMode] = useState<'idle' | 'search' | 'smart' | 'favorites'>('idle')
  const [filterPanelOpen, setFilterPanelOpen] = useState(true)
  const [smartMatchLoading, setSmartMatchLoading] = useState(false)
  const [smartMatchContextLabel, setSmartMatchContextLabel] = useState<string | null>(null)
  const [smartMatchMissing, setSmartMatchMissing] = useState<string[]>([])
  const [submittedFilters, setSubmittedFilters] = useState<JournalSearchFilters | null>(null)
  const [noteEditorOpen, setNoteEditorOpen] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const [noteTarget, setNoteTarget] = useState<JournalRecord | null>(null)

  const [viewStateReady, setViewStateReady] = useState(false)

  const [keyword, setKeyword] = useState('')
  const [issn, setIssn] = useState('')
  const [subjectKeyword, setSubjectKeyword] = useState('')
  const [subjectCategories, setSubjectCategories] = useState<string[]>([])
  const [majorCategories, setMajorCategories] = useState<string[]>([])
  const [jcrCategories, setJcrCategories] = useState<string[]>([])
  const [webOfScience, setWebOfScience] = useState<string[]>([])
  const [majorQuartiles, setMajorQuartiles] = useState<string[]>([])
  const [minorQuartiles, setMinorQuartiles] = useState<string[]>([])
  const [jcrQuartiles, setJcrQuartiles] = useState<string[]>([])
  const [openAccessOnly, setOpenAccessOnly] = useState(false)
  const [oaIndexedOnly, setOaIndexedOnly] = useState(false)
  const [reviewOnly, setReviewOnly] = useState(false)
  const [topOnly, setTopOnly] = useState(false)
  const [sortBy, setSortBy] = useState<'if_desc' | 'if_asc' | 'journal_asc' | 'cas_asc'>('if_desc')
  const [ifMin, setIfMin] = useState<number | null>(null)
  const [ifMax, setIfMax] = useState<number | null>(null)

  const skipInitialSearchRef = useRef(false)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const pendingSmartMatchSyncRef = useRef(false)
  const smartMatchSyncTimeoutRef = useRef<number | null>(null)
  const { queueInternalTask: queueInternalModuleTask } = useDeferredModuleChatSend({
    chatPanelRef,
    ready: true
  })

  useEffect(() => {
    const handleAuthUpdated = () => {
      setAuthVersion((value) => value + 1)
    }

    window.addEventListener('easyidea-auth-updated', handleAuthUpdated)
    return () => window.removeEventListener('easyidea-auth-updated', handleAuthUpdated)
  }, [])

  const isAuthenticated = hasJournalAccessToken()

  const currentFilters = useMemo<JournalSearchFilters>(
    () => ({
      keyword,
      issn,
      subjectKeyword,
      subjectCategories,
      majorCategories,
      jcrCategories,
      webOfScience,
      majorQuartiles,
      minorQuartiles,
      jcrQuartiles,
      openAccessMode: openAccessOnly ? 'oa' : 'all',
      oaIndexedOnly,
      reviewOnly,
      topOnly,
      ifMin,
      ifMax,
      sortBy
    }),
    [
      keyword,
      issn,
      subjectKeyword,
      subjectCategories,
      majorCategories,
      jcrCategories,
      webOfScience,
      majorQuartiles,
      minorQuartiles,
      jcrQuartiles,
      openAccessOnly,
      oaIndexedOnly,
      reviewOnly,
      topOnly,
      ifMin,
      ifMax,
      sortBy
    ]
  )

  const applyFilterValues = useCallback((filters: JournalSearchFilters | null | undefined) => {
    setKeyword(filters?.keyword || '')
    setIssn(filters?.issn || '')
    setSubjectKeyword(filters?.subjectKeyword || '')
    setSubjectCategories(filters?.subjectCategories || [])
    setMajorCategories(filters?.majorCategories || [])
    setJcrCategories(filters?.jcrCategories || [])
    setWebOfScience(filters?.webOfScience || [])
    setMajorQuartiles(filters?.majorQuartiles || [])
    setMinorQuartiles(filters?.minorQuartiles || [])
    setJcrQuartiles(filters?.jcrQuartiles || [])
    setOpenAccessOnly(
      filters?.openAccessMode === 'oa' ||
        Boolean((filters as { openAccessOnly?: boolean } | null | undefined)?.openAccessOnly)
    )
    setOaIndexedOnly(Boolean(filters?.oaIndexedOnly))
    setReviewOnly(Boolean(filters?.reviewOnly))
    setTopOnly(Boolean(filters?.topOnly))
    setIfMin(filters?.ifMin ?? null)
    setIfMax(filters?.ifMax ?? null)
    setSortBy(filters?.sortBy ?? 'if_desc')
  }, [])

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = []
    if (keyword) parts.push(`${t('journals.filter.keyword')}：${keyword}`)
    if (issn) parts.push(`ISSN：${issn}`)
    if (subjectKeyword) parts.push(`${t('journals.filter.subject_keyword')}：${subjectKeyword}`)
    if (subjectCategories.length > 0) parts.push(`${t('journals.filter.cas_subject')}：${subjectCategories.join('、')}`)
    if (majorCategories.length > 0)
      parts.push(`${t('journals.common.cas_major_category')}：${majorCategories.join('、')}`)
    if (jcrCategories.length > 0) parts.push(`${t('journals.common.jcr_category')}：${jcrCategories.join('、')}`)
    if (webOfScience.length > 0) parts.push(`WOS：${webOfScience.join('、')}`)
    if (majorQuartiles.length > 0) parts.push(`${t('journals.common.cas_major_label')}：${majorQuartiles.join('、')}区`)
    if (minorQuartiles.length > 0)
      parts.push(`${t('journals.common.cas_subject_label')}：${minorQuartiles.join('、')}区`)
    if (jcrQuartiles.length > 0) parts.push(`${t('journals.common.jcr_quartile')}：${jcrQuartiles.join('、')}`)
    if (ifMin !== null && ifMin !== undefined) parts.push(`IF ≥ ${ifMin}`)
    if (ifMax !== null && ifMax !== undefined) parts.push(`IF ≤ ${ifMax}`)
    if (openAccessOnly) parts.push(t('journals.filter.only_oa'))
    if (oaIndexedOnly) parts.push(t('journals.filter.only_oaj'))
    if (reviewOnly) parts.push(t('journals.filter.only_review'))
    if (topOnly) parts.push(t('journals.filter.only_top'))
    return parts.length > 0 ? parts.join('；') : t('journals.filter.no_filters')
  }, [
    t,
    keyword,
    issn,
    subjectKeyword,
    subjectCategories,
    majorCategories,
    jcrCategories,
    webOfScience,
    majorQuartiles,
    minorQuartiles,
    jcrQuartiles,
    ifMin,
    ifMax,
    openAccessOnly,
    oaIndexedOnly,
    reviewOnly,
    topOnly
  ])

  const majorCategoryOptions = useMemo(
    () =>
      (meta?.facets.majorCategories || []).map((item) => ({
        value: item.value,
        label: `${item.value} (${item.count})`
      })),
    [meta]
  )

  const jcrCategoryOptions = useMemo(
    () =>
      (meta?.facets.jcrCategories || []).map((item) => ({ value: item.value, label: `${item.value} (${item.count})` })),
    [meta]
  )

  const subjectCategoryOptions = useMemo(
    () =>
      (meta?.facets.subjectCategories || []).map((item) => ({
        value: item.value,
        label: `${item.value} (${item.count})`
      })),
    [meta]
  )

  const hydrateFavoriteNotes = useCallback(
    (records: JournalRecord[]) => (id ? applyJournalFavoriteNotes(id, records) : records),
    [id]
  )

  useEffect(() => {
    if (!id || !isAuthenticated) {
      setViewStateReady(false)
      skipInitialSearchRef.current = false
      return
    }

    const restored = loadJournalsViewState(id)
    if (!restored) {
      setViewStateReady(true)
      return
    }

    setMeta(restored.meta)
    applyFilterValues(restored.currentFilters)
    setSubmittedFilters(restored.submittedFilters)
    setResults(hydrateFavoriteNotes(restored.results))
    setFavoriteResults(hydrateFavoriteNotes(restored.favoriteResults))
    setFavoritesLoaded(restored.favoritesLoaded)
    setResultTotal(restored.resultTotal)
    setPage(restored.page)
    setPageSize(restored.pageSize)
    setHasSearched(restored.hasSearched)
    setResultMode(restored.resultMode)
    setFilterPanelOpen(restored.filterPanelOpen)
    setSmartMatchContextLabel(restored.smartMatchContextLabel)
    setSmartMatchMissing(restored.smartMatchMissing)
    setLoadError(restored.loadError)
    setActiveTabKey('search')

    const restoredSelection = [...restored.favoriteResults, ...restored.results].find(
      (item) => item.journalId === restored.selectedJournalId
    )
    setSelectedJournal(restoredSelection || null)

    if (restored.resultMode === 'search' && restored.submittedFilters && restored.results.length > 0) {
      skipInitialSearchRef.current = true
    }

    setViewStateReady(true)
  }, [applyFilterValues, hydrateFavoriteNotes, id, isAuthenticated])

  const applyJournalPatch = useCallback((journalId: string, updater: (record: JournalRecord) => JournalRecord) => {
    setResults((prev) => prev.map((item) => (item.journalId === journalId ? updater(item) : item)))
    setFavoriteResults((prev) => prev.map((item) => (item.journalId === journalId ? updater(item) : item)))
    setOpenJournalTabs((prev) => prev.map((item) => (item.journalId === journalId ? updater(item) : item)))
    setSelectedJournal((prev) => (prev?.journalId === journalId ? updater(prev) : prev))
  }, [])

  const clearSmartMatchSyncTimeout = useCallback(() => {
    if (smartMatchSyncTimeoutRef.current != null && typeof window !== 'undefined') {
      window.clearTimeout(smartMatchSyncTimeoutRef.current)
      smartMatchSyncTimeoutRef.current = null
    }
  }, [])

  const applySyncedSmartMatchState = useCallback(
    (state: JournalsViewState) => {
      pendingSmartMatchSyncRef.current = false
      clearSmartMatchSyncTimeout()
      const nextResults = hydrateFavoriteNotes(state.results)
      const nextFavoriteResults = hydrateFavoriteNotes(state.favoriteResults || [])
      if (state.meta !== undefined) {
        setMeta(state.meta)
      }
      if (state.currentFilters) {
        applyFilterValues(state.currentFilters)
      }
      if (state.submittedFilters !== undefined) {
        setSubmittedFilters(state.submittedFilters)
      }
      setResults(nextResults)
      if (state.favoriteResults) {
        setFavoriteResults(nextFavoriteResults)
      }
      if (typeof state.favoritesLoaded === 'boolean') {
        setFavoritesLoaded(state.favoritesLoaded)
      }
      setResultTotal(state.resultTotal)
      setHasSearched(true)
      setResultMode('smart')
      setPage(state.page || 1)
      setPageSize(state.pageSize || 20)
      setSmartMatchContextLabel(state.smartMatchContextLabel)
      setSmartMatchMissing(state.smartMatchMissing)
      setLoadError(state.loadError)
      if (typeof state.filterPanelOpen === 'boolean') {
        setFilterPanelOpen(state.filterPanelOpen)
      } else if (state.results.length > 0) {
        setFilterPanelOpen(false)
      }
      const selected =
        [...nextResults, ...nextFavoriteResults].find((item) => item.journalId === state.selectedJournalId) ||
        nextResults[0] ||
        null
      setSelectedJournal(selected)
      setLoadingData(false)
      setSmartMatchLoading(false)
      setActiveTabKey('search')
    },
    [applyFilterValues, clearSmartMatchSyncTimeout, hydrateFavoriteNotes]
  )

  useEffect(() => {
    if (!id) {
      return
    }

    return subscribeJournalsSmartMatchSync(id, applySyncedSmartMatchState)
  }, [applySyncedSmartMatchState, id])

  useEffect(() => {
    return () => {
      clearSmartMatchSyncTimeout()
    }
  }, [clearSmartMatchSyncTimeout])

  const loadMeta = useCallback(async () => {
    if (!isAuthenticated) {
      setMeta(null)
      return
    }

    setLoadingMeta(true)
    try {
      const data = await getJournalDataMeta()
      setMeta(data)
    } catch (error) {
      logger.error('Failed to load journal meta', error as Error)
      messageApi.error(error instanceof Error ? error.message : t('journals.page.meta_load_failed'))
    } finally {
      setLoadingMeta(false)
    }
  }, [isAuthenticated, messageApi, t])

  useEffect(() => {
    if (!isAuthenticated) {
      setMeta(null)
      setResults([])
      setFavoriteResults([])
      setFavoritesLoaded(false)
      setResultTotal(0)
      setHasSearched(false)
      setResultMode('idle')
      setSubmittedFilters(null)
      setLoadError(null)
      return
    }

    void loadMeta()
  }, [isAuthenticated, authVersion, loadMeta])

  const executeSearch = useCallback(
    async (filters: JournalSearchFilters, nextPage: number, nextPageSize: number) => {
      if (!isAuthenticated) {
        messageApi.warning(t('journals.page.login_required'))
        return
      }

      setLoadingData(true)
      setLoadError(null)
      try {
        const result = await searchJournalData({
          ...filters,
          page: nextPage,
          pageSize: nextPageSize
        })
        setResults(hydrateFavoriteNotes(result.items))
        setResultTotal(result.total)
        setMeta((prev) => ({
          dataDir: result.dataDir,
          loadedAt: result.loadedAt,
          summary: result.summary,
          facets: prev?.facets || { majorCategories: [], jcrCategories: [], subjectCategories: [] }
        }))
        if (result.total > 0) {
          setFilterPanelOpen(false)
        }
      } catch (error) {
        const text = error instanceof Error ? error.message : t('journals.page.search_failed')
        logger.error('Failed to search journals', error as Error)
        setLoadError(text)
      } finally {
        setLoadingData(false)
      }
    },
    [hydrateFavoriteNotes, isAuthenticated, messageApi, t]
  )

  useEffect(() => {
    if (!submittedFilters || resultMode !== 'search' || !isAuthenticated) {
      return
    }

    if (skipInitialSearchRef.current) {
      skipInitialSearchRef.current = false
      return
    }

    void executeSearch(submittedFilters, page, pageSize)
  }, [submittedFilters, resultMode, isAuthenticated, page, pageSize, executeSearch])

  const handleSearch = useCallback(() => {
    if (!isAuthenticated) {
      messageApi.warning(t('journals.page.login_required'))
      return
    }

    setPage(1)
    setPageSize(20)
    setHasSearched(true)
    setResultMode('search')
    setSmartMatchMissing([])
    setSubmittedFilters({ ...currentFilters })
  }, [isAuthenticated, messageApi, currentFilters, t])

  const handleResetFilters = useCallback(() => {
    setKeyword('')
    setIssn('')
    setSubjectKeyword('')
    setSubjectCategories([])
    setMajorCategories([])
    setJcrCategories([])
    setWebOfScience([])
    setMajorQuartiles([])
    setJcrQuartiles([])
    setOpenAccessOnly(false)
    setOaIndexedOnly(false)
    setReviewOnly(false)
    setTopOnly(false)
    setIfMin(null)
    setIfMax(null)
    setSortBy('if_desc')
    setResults([])
    setResultTotal(0)
    setHasSearched(false)
    setResultMode('idle')
    setSubmittedFilters(null)
    setLoadError(null)
    setSmartMatchMissing([])
  }, [])

  const loadFavoriteResults = useCallback(async () => {
    if (!isAuthenticated) {
      messageApi.warning(t('journals.page.login_required'))
      return
    }

    setFavoriteLoading(true)
    setFavoritesLoaded(true)
    setResultMode('favorites')
    setLoadError(null)
    setPage(1)
    setPageSize(20)
    setActiveTabKey('search')

    try {
      const items = hydrateFavoriteNotes(await getFavoriteJournals())
      setFavoriteResults(items)
      setSelectedJournal(null)
    } catch (error) {
      const text = error instanceof Error ? error.message : t('journals.page.favorites_load_failed')
      logger.error('Failed to load favorite journals', error as Error)
      setLoadError(text)
    } finally {
      setFavoriteLoading(false)
    }
  }, [hydrateFavoriteNotes, isAuthenticated, messageApi, t])

  const openFavoriteNoteEditor = useCallback(
    (record: JournalRecord) => {
      if (!id) return
      if (!record.databaseVerified) {
        messageApi.info(t('journals.page.note_requires_verified'))
        return
      }

      setNoteTarget(record)
      setNoteDraft(record.favoriteNote || getJournalFavoriteNote(id, record.journalId) || '')
      setNoteEditorOpen(true)
    },
    [id, messageApi, t]
  )

  const handleSaveFavoriteNote = useCallback(async () => {
    if (!id || !noteTarget) return
    if (!noteTarget.databaseVerified) {
      messageApi.info(t('journals.page.favorite_note_requires_verified'))
      return
    }

    try {
      let favorited = noteTarget.isFavorite
      if (!favorited) {
        favorited = await toggleJournalFavorite(noteTarget.journalId)
      }
      if (!favorited) {
        throw new Error(t('journals.page.favorite_failed'))
      }

      const normalized = noteDraft.trim()
      setJournalFavoriteNote(id, noteTarget.journalId, normalized)

      applyJournalPatch(noteTarget.journalId, (current) => ({
        ...current,
        isFavorite: true,
        favoriteNote: normalized || undefined
      }))

      setFavoriteResults((prev) => {
        const existing = prev.some((item) => item.journalId === noteTarget.journalId)
        const nextRecord = {
          ...noteTarget,
          isFavorite: true,
          favoriteNote: normalized || undefined
        }
        return existing
          ? prev.map((item) =>
              item.journalId === noteTarget.journalId
                ? { ...item, isFavorite: true, favoriteNote: normalized || undefined }
                : item
            )
          : [nextRecord, ...prev]
      })

      setNoteEditorOpen(false)
      setNoteTarget(null)
      messageApi.success(normalized ? t('journals.page.note_saved') : t('journals.page.note_cleared'))
    } catch (error) {
      messageApi.error(error instanceof Error ? error.message : t('journals.page.note_save_failed'))
    }
  }, [applyJournalPatch, id, messageApi, noteDraft, noteTarget, t])

  const handleSmartMatch = useCallback(async () => {
    if (!id) {
      messageApi.warning(t('journals.page.project_not_found'))
      return
    }

    if (!isAuthenticated) {
      messageApi.warning(t('journals.page.login_required'))
      return
    }

    pendingSmartMatchSyncRef.current = true
    clearSmartMatchSyncTimeout()
    setSmartMatchLoading(true)
    setLoadError(null)

    if (typeof window !== 'undefined') {
      smartMatchSyncTimeoutRef.current = window.setTimeout(() => {
        if (!pendingSmartMatchSyncRef.current) {
          return
        }
        pendingSmartMatchSyncRef.current = false
        smartMatchSyncTimeoutRef.current = null
        const syncedState = loadJournalsViewState(id)
        if (syncedState?.resultMode === 'smart' && syncedState.results.length > 0) {
          applySyncedSmartMatchState(syncedState)
          return
        }
        setSmartMatchLoading(false)
      }, 45000)
    }

    const internalPrompt = [
      '你现在在执行 journals 页的“智能匹配”。',
      `当前筛选条件：${activeFilterSummary}`,
      '必须先调用 journals_get_innovation_context 读取创新内容。',
      'journals_get_innovation_context 会自动检查一秒写作、一秒灵感、一秒编程；不要因为某一个模块内容不足就直接停止。',
      '然后基于创新内容自行生成合适的检索 queries，并调用 journals_external_search 做真实外部检索。',
      '接着整理候选期刊，并调用 journals_resolve_recommendations 做本地数据库核验。',
      '对最终匹配的每本期刊，必须调用 journals_search_official_site 搜索官网、投稿入口、Author Guidelines 或 Instructions for Authors。',
      '最后必须调用 journals_apply_smart_match_results，把核验后的结果同步到左侧列表；matched 项必须尽量包含 officialLinks，不要只在聊天里输出推荐文字。',
      '写回 journals_apply_smart_match_results 的 recommendationReason、recommendationDifficulty、recommendationEvidence、officialLinks 都是用户可见字段，除期刊名、论文题名、DOI、ISSN、官网链接等原文信息外，解释字段必须使用当前 EasyIdea 用户语言。',
      '最终回复也要列出已找到的官网 Markdown 链接；如果链接不确定，明确标注“待核实”。',
      '如果最终仍没有足够创新内容，不要直接拒绝用户；要继续询问用户补充研究主题、核心方法、应用场景或关键词，再继续匹配。',
      '对不确定的信息要明确标注需要进一步核实；MCP 工具只做确定性搜索、核验和同步，不会在工具内部调用 AI。'
    ].join('\n\n')

    queueInternalModuleTask(t('journals.page.smart_match_task'), internalPrompt, {
      includeCurrentContext: true,
      selectedSkills: [BUILTIN_JOURNALS_WORKFLOW_SKILL]
    })
  }, [
    activeFilterSummary,
    applySyncedSmartMatchState,
    clearSmartMatchSyncTimeout,
    id,
    isAuthenticated,
    messageApi,
    t,
    queueInternalModuleTask
  ])
  const getJournalTabKey = useCallback((journal: JournalRecord) => `journal:${journal.journalId}`, [])

  const openJournalTab = useCallback(
    (journal: JournalRecord) => {
      if (!id) {
        return
      }

      setSelectedJournal(journal)
      navigate(buildJournalDetailPath(id, journal))
    },
    [id, navigate]
  )

  const handleSearchOfficialWebsite = useCallback(
    (journal: JournalRecord) => {
      if (!id) {
        return
      }

      queueInternalModuleTask(
        t('journals.common.search_official_task', { journal: journal.journal }),
        buildOfficialWebsiteSearchPrompt(journal),
        {
          includeCurrentContext: true,
          selectedSkills: [BUILTIN_JOURNALS_WORKFLOW_SKILL]
        }
      )
    },
    [id, queueInternalModuleTask, t]
  )

  const closeJournalTab = useCallback(
    (journalId: string) => {
      const nextTabs = openJournalTabs.filter((item) => item.journalId !== journalId)
      setOpenJournalTabs(nextTabs)

      if (activeTabKey === `journal:${journalId}`) {
        const fallback = nextTabs[nextTabs.length - 1] || null
        setActiveTabKey(fallback ? getJournalTabKey(fallback) : 'search')
        setSelectedJournal(fallback)
        return
      }

      if (selectedJournal?.journalId === journalId) {
        setSelectedJournal(nextTabs[nextTabs.length - 1] || null)
      }
    },
    [activeTabKey, getJournalTabKey, openJournalTabs, selectedJournal]
  )

  const handleToggleFavorite = useCallback(
    async (record: JournalRecord) => {
      if (!record.databaseVerified) {
        messageApi.info(t('journals.page.favorite_requires_verified'))
        return
      }

      try {
        const favorited = await toggleJournalFavorite(record.journalId)
        const favoriteNote = id
          ? getJournalFavoriteNote(id, record.journalId) || record.favoriteNote
          : record.favoriteNote

        applyJournalPatch(record.journalId, (current) => ({
          ...current,
          isFavorite: favorited,
          favoriteNote: favoriteNote || current.favoriteNote
        }))

        setFavoriteResults((prev) => {
          if (!favorited) {
            return prev.filter((item) => item.journalId !== record.journalId)
          }

          const nextRecord: JournalRecord = {
            ...record,
            isFavorite: true,
            favoriteNote: favoriteNote || undefined
          }
          const existing = prev.some((item) => item.journalId === record.journalId)
          return existing
            ? prev.map((item) =>
                item.journalId === record.journalId
                  ? { ...item, isFavorite: true, favoriteNote: favoriteNote || item.favoriteNote }
                  : item
              )
            : [nextRecord, ...prev]
        })

        messageApi.success(favorited ? t('journals.page.favorited') : t('journals.page.unfavorited'))
      } catch (error) {
        messageApi.error(error instanceof Error ? error.message : t('journals.page.favorite_update_failed'))
      }
    },
    [applyJournalPatch, id, messageApi, t]
  )

  const activeJournal = useMemo(
    () => openJournalTabs.find((item) => getJournalTabKey(item) === activeTabKey) || null,
    [activeTabKey, getJournalTabKey, openJournalTabs]
  )

  const hasActiveTextSelection = useCallback(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return Boolean(window.getSelection?.()?.toString().trim())
  }, [])

  const subjectEntries = useMemo(() => getJournalSubjectEntries(activeJournal), [activeJournal])

  const resultSourceResults = useMemo(
    () => (resultMode === 'favorites' ? favoriteResults : results),
    [favoriteResults, resultMode, results]
  )

  const visibleResults = useMemo(() => {
    if (resultMode === 'smart' || resultMode === 'favorites') {
      return resultSourceResults.slice((page - 1) * pageSize, page * pageSize)
    }
    return resultSourceResults
  }, [page, pageSize, resultMode, resultSourceResults])

  const currentResultTotal = resultMode === 'search' ? resultTotal : resultSourceResults.length
  const hasResultList = resultMode === 'favorites' ? favoritesLoaded : hasSearched
  const resultLoading = resultMode === 'favorites' ? favoriteLoading : loadingData || smartMatchLoading
  const resultEmptyDescription =
    resultMode === 'favorites' ? t('journals.page.favorites_empty') : t('journals.page.results_empty')
  const resultTitle =
    resultMode === 'smart'
      ? t('journals.page.smart_results')
      : resultMode === 'favorites'
        ? t('journals.page.favorite_journals')
        : t('journals.page.search_results')
  useEffect(() => {
    if (!id || !isAuthenticated || !viewStateReady) {
      return
    }

    saveJournalsViewState(id, {
      meta,
      currentFilters,
      submittedFilters,
      results,
      favoriteResults,
      favoritesLoaded,
      resultTotal,
      page,
      pageSize,
      hasSearched,
      resultMode,
      filterPanelOpen,
      smartMatchContextLabel,
      smartMatchMissing,
      selectedJournalId: selectedJournal?.journalId || null,
      loadError
    })
  }, [
    currentFilters,
    favoriteResults,
    favoritesLoaded,
    filterPanelOpen,
    hasSearched,
    id,
    isAuthenticated,
    loadError,
    meta,
    page,
    pageSize,
    resultMode,
    resultTotal,
    results,
    selectedJournal,
    smartMatchContextLabel,
    smartMatchMissing,
    submittedFilters,
    viewStateReady
  ])

  const columns = useMemo<ColumnsType<JournalRecord>>(
    () => [
      {
        title: resultTitle,
        dataIndex: 'journal',
        key: 'journalCard',
        render: (_value, record) => {
          const entrySubjects = getJournalSubjectEntries(record).slice(0, 4)
          const subjectQuartileSummary = formatSubjectQuartileSummary(record)
          const officialLinks = getJournalOfficialLinks(record)
          return (
            <ResultCard
              onClick={() => {
                if (hasActiveTextSelection()) {
                  return
                }
                openJournalTab(record)
              }}>
              <ResultHeader>
                <ResultTitleBlock>
                  <ResultTitleRow>
                    <JournalLink
                      onClick={(event) => {
                        event.stopPropagation()
                        if (hasActiveTextSelection()) {
                          return
                        }
                        openJournalTab(record)
                      }}>
                      {record.journal}
                    </JournalLink>
                    {record.databaseVerified && <Tag color="blue">{t('journals.card.verified')}</Tag>}
                    {record.verificationSource === 'database_fuzzy' && (
                      <Tag color="gold">{t('journals.card.fuzzy_match')}</Tag>
                    )}
                    {record.isFavorite && <Tag color="gold">{t('journals.card.favorited')}</Tag>}
                    {record.favoriteNote && <Tag color="purple">{t('journals.card.has_note')}</Tag>}
                  </ResultTitleRow>
                  <ResultSubTitle>
                    {record.jcrCategory2024 || record.majorCategory || t('journals.card.no_subject_info')}
                  </ResultSubTitle>
                </ResultTitleBlock>
                <ResultActionRow>
                  <Button
                    size="small"
                    disabled={!record.databaseVerified}
                    onClick={(event) => {
                      event.stopPropagation()
                      void handleToggleFavorite(record)
                    }}>
                    {record.isFavorite ? t('journals.card.unfavorite') : t('journals.card.favorite')}
                  </Button>
                  <Button
                    size="small"
                    disabled={!record.databaseVerified}
                    onClick={(event) => {
                      event.stopPropagation()
                      openFavoriteNoteEditor(record)
                    }}>
                    {record.favoriteNote ? t('journals.card.edit_note') : t('journals.card.add_note')}
                  </Button>
                  {officialLinks.length === 0 && (
                    <Button
                      size="small"
                      data-testid={`journal-ai-official-search-btn-${record.journalId}`}
                      aria-label={t('journals.common.ai_search_official')}
                      onClick={(event) => {
                        event.stopPropagation()
                        handleSearchOfficialWebsite(record)
                      }}>
                      {t('journals.common.ai_search_official')}
                    </Button>
                  )}
                  <Button
                    size="small"
                    type="primary"
                    onClick={(event) => {
                      event.stopPropagation()
                      openJournalTab(record)
                    }}>
                    {t('journals.card.view_detail')}
                  </Button>
                </ResultActionRow>
              </ResultHeader>
              <ResultTagRow>
                <Tag color="cyan">{`IF ${record.jif2024 ?? '-'}`}</Tag>
                <Tag
                  color={
                    record.jcrQuartile2024 === 'Q1' ? 'gold' : 'default'
                  }>{`JCR ${record.jcrQuartile2024 || '-'}`}</Tag>
                <Tag color={record.majorQuartile?.startsWith('1') ? 'red' : 'blue'}>
                  {t('journals.card.cas_major_tag', { value: record.majorQuartile || '-' })}
                </Tag>
                {subjectQuartileSummary !== '-' && (
                  <Tag color="purple">{t('journals.card.cas_subject_tag', { value: subjectQuartileSummary })}</Tag>
                )}
                {record.webOfScience && <Tag>{`WOS ${record.webOfScience}`}</Tag>}
                {record.top && record.top !== '-' && <Tag color="volcano">{`Top ${record.top}`}</Tag>}
                {record.openAccess && record.openAccess !== '-' && <Tag color="green">{`OA ${record.openAccess}`}</Tag>}
                {record.review && record.review !== '-' && <Tag color="purple">{`Review ${record.review}`}</Tag>}
                {record.recommendationDifficulty && (
                  <Tag color="orange">
                    {t('journals.card.difficulty_tag', { value: record.recommendationDifficulty })}
                  </Tag>
                )}
                {record.recommendationScore != null && (
                  <Tag color="magenta">{t('journals.common.match_score', { score: record.recommendationScore })}</Tag>
                )}
              </ResultTagRow>

              <ResultHighlightGrid>
                <ResultHighlightItem>
                  <span>{t('journals.card.impact_factor')}</span>
                  <strong>{record.jif2024 ?? '-'}</strong>
                </ResultHighlightItem>
                <ResultHighlightItem>
                  <span>{t('journals.common.jcr_quartile')}</span>
                  <strong>{record.jcrQuartile2024 || '-'}</strong>
                </ResultHighlightItem>
                <ResultHighlightItem>
                  <span>{t('journals.common.cas_major_label')}</span>
                  <strong>{formatCasQuartileLabel(record.majorQuartile)}</strong>
                </ResultHighlightItem>
                <ResultHighlightItem>
                  <span>{t('journals.card.database_index')}</span>
                  <strong>{record.webOfScience || t('journals.card.not_labeled')}</strong>
                </ResultHighlightItem>
              </ResultHighlightGrid>

              <ResultMetaGrid>
                <ResultMetaItem>
                  <span>{'ISSN / EISSN'}</span>
                  <strong>{record.issnCombined || '-'}</strong>
                </ResultMetaItem>
                <ResultMetaItem>
                  <span>{t('journals.common.cas_major_category')}</span>
                  <strong>{record.majorCategory || '-'}</strong>
                </ResultMetaItem>
                <ResultMetaItem>
                  <span>{t('journals.common.cas_subject_label')}</span>
                  <strong>{subjectQuartileSummary}</strong>
                </ResultMetaItem>
                <ResultMetaItem>
                  <span>{t('journals.common.jcr_category')}</span>
                  <strong>{record.jcrCategory2024 || '-'}</strong>
                </ResultMetaItem>
                <ResultMetaItem>
                  <span>{t('journals.common.year')}</span>
                  <strong>{record.year || '-'}</strong>
                </ResultMetaItem>
              </ResultMetaGrid>

              {officialLinks.length > 0 && (
                <ResultBlock>
                  <ResultSectionTitle>{t('journals.common.official_entry')}</ResultSectionTitle>
                  <ResultOfficialLinkRow>
                    {officialLinks.map((link) => (
                      <ResultOfficialLink
                        key={`${record.journalId}-${link.url}`}
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}>
                        {link.label || t('journals.card.official_site')}
                      </ResultOfficialLink>
                    ))}
                  </ResultOfficialLinkRow>
                </ResultBlock>
              )}

              {record.favoriteNote && (
                <ResultBlock>
                  <ResultSectionTitle>{t('journals.card.favorite_note')}</ResultSectionTitle>
                  <ResultReasonText>{record.favoriteNote}</ResultReasonText>
                </ResultBlock>
              )}

              {record.recommendationReason && (
                <ResultBlock>
                  <ResultSectionTitle>{t('journals.common.recommendation_reason')}</ResultSectionTitle>
                  <ResultReasonText>{record.recommendationReason}</ResultReasonText>
                </ResultBlock>
              )}

              {record.recommendationEvidence && record.recommendationEvidence.length > 0 && (
                <ResultBlock>
                  <ResultSectionTitle>{t('journals.common.recommendation_evidence')}</ResultSectionTitle>
                  <ResultEvidenceList>
                    {record.recommendationEvidence.map((item) => (
                      <ReasonItem key={item}>{item}</ReasonItem>
                    ))}
                  </ResultEvidenceList>
                </ResultBlock>
              )}

              {entrySubjects.length > 0 && (
                <ResultBlock>
                  <ResultSectionTitle>{t('journals.common.cas_subject_label')}</ResultSectionTitle>
                  <Space size={[8, 8]} wrap>
                    {entrySubjects.map((entry) => (
                      <Tag key={`${entry.category}-${entry.quartile || 'none'}`} color="purple">
                        {entry.quartile
                          ? `${entry.category} (${formatSubjectQuartileLabel(entry.quartile)})`
                          : entry.category}
                      </Tag>
                    ))}
                  </Space>
                </ResultBlock>
              )}
            </ResultCard>
          )
        }
      }
    ],
    [
      handleToggleFavorite,
      handleSearchOfficialWebsite,
      hasActiveTextSelection,
      openFavoriteNoteEditor,
      openJournalTab,
      resultTitle,
      t
    ]
  )

  return (
    <>
      <JournalsModalTheme />
      {messageContextHolder}
      <PageScope>
        <Navbar>
          <NavbarCenter style={{ justifyContent: 'space-between', width: '100%', padding: '0 20px', gap: 12 }}>
            <NavLeftGroup>
              <NavTitle>
                <MagnifyingGlass size={18} />
                <span>{t('projects.modules.journals', '期刊查询')}</span>
                {project?.name && <ProjectName>- {project.name}</ProjectName>}
              </NavTitle>
              <NavTabs>
                <NavTabButton $active={activeTabKey === 'search'} onClick={() => setActiveTabKey('search')}>
                  <span>{t('journals.page.search_panel')}</span>
                </NavTabButton>
                {openJournalTabs.map((journal) => {
                  const tabKey = getJournalTabKey(journal)
                  return (
                    <NavTabButton
                      key={tabKey}
                      $active={activeTabKey === tabKey}
                      onClick={() => {
                        setActiveTabKey(tabKey)
                        setSelectedJournal(journal)
                      }}>
                      <NavTabLabel>{journal.journal}</NavTabLabel>
                      <NavTabClose
                        onClick={(event) => {
                          event.stopPropagation()
                          closeJournalTab(journal.journalId)
                        }}>
                        ×
                      </NavTabClose>
                    </NavTabButton>
                  )
                })}
              </NavTabs>
            </NavLeftGroup>

            <NavActionGroup>
              {smartMatchContextLabel && (
                <Tag color="purple">{t('journals.page.last_match_source', { source: smartMatchContextLabel })}</Tag>
              )}
            </NavActionGroup>
          </NavbarCenter>
        </Navbar>

        <Container>
          <Splitter style={{ height: '100%', width: '100%' }}>
            <Splitter.Panel defaultSize="68%" min="45%" max="80%">
              <MainPane data-tour="journals-main">
                {showCasNotice && (
                  <ModuleNotice
                    type="info"
                    showIcon
                    closable
                    closeIcon={<X size={14} weight="bold" />}
                    message={
                      <NoticeInline>
                        <NoticeLabel>{t('journals.page.notice_label')}</NoticeLabel>
                        <NoticeText>{t('journals.page.cas_2026_notice')}</NoticeText>
                      </NoticeInline>
                    }
                    onClose={() => {
                      dismissJournalNotice(CAS_NOTICE_ID)
                      setShowCasNotice(false)
                    }}
                  />
                )}
                {activeTabKey !== 'search' && activeJournal ? (
                  <GradientCard>
                    <CardInner>
                      <HeroTitleRow>
                        <HeroTitle>{activeJournal.journal}</HeroTitle>
                        <Space>
                          {activeJournal.recommendationScore != null && (
                            <Tag color="purple">
                              {t('journals.common.match_score', { score: activeJournal.recommendationScore })}
                            </Tag>
                          )}
                          <Button
                            size="small"
                            disabled={!activeJournal.databaseVerified}
                            onClick={() => openFavoriteNoteEditor(activeJournal)}>
                            {activeJournal.favoriteNote ? t('journals.card.edit_note') : t('journals.card.add_note')}
                          </Button>
                          <Button
                            size="small"
                            disabled={!activeJournal.databaseVerified}
                            onClick={() => void handleToggleFavorite(activeJournal)}>
                            {activeJournal.isFavorite ? t('journals.card.unfavorite') : t('journals.card.add_favorite')}
                          </Button>
                        </Space>
                      </HeroTitleRow>
                      {activeJournal.recommendationReason && (
                        <HeroDescription>{activeJournal.recommendationReason}</HeroDescription>
                      )}
                      <Descriptions bordered size="small" column={2} style={{ marginTop: 16 }}>
                        <Descriptions.Item label={t('journals.common.year')}>
                          {activeJournal.year || '-'}
                        </Descriptions.Item>
                        <Descriptions.Item label="IF">{activeJournal.jif2024 ?? '-'}</Descriptions.Item>
                        <Descriptions.Item label={t('journals.common.jcr_quartile')}>
                          {activeJournal.jcrQuartile2024 || '-'}
                        </Descriptions.Item>
                        <Descriptions.Item label={t('journals.common.jcr_category')}>
                          {activeJournal.jcrCategory2024 || '-'}
                        </Descriptions.Item>
                        <Descriptions.Item label={t('journals.common.cas_major_category')}>
                          {activeJournal.majorCategory || '-'}
                        </Descriptions.Item>
                        <Descriptions.Item label={t('journals.common.cas_major_label')}>
                          {formatCasQuartileLabel(activeJournal.majorQuartile)}
                        </Descriptions.Item>
                        <Descriptions.Item label={t('journals.common.cas_subject_label')}>
                          {formatSubjectQuartileSummary(activeJournal)}
                        </Descriptions.Item>
                        <Descriptions.Item label="WOS">{activeJournal.webOfScience || '-'}</Descriptions.Item>
                        <Descriptions.Item label="Open Access">{activeJournal.openAccess || '-'}</Descriptions.Item>
                        <Descriptions.Item label="OAJ">{activeJournal.oaIndexed || '-'}</Descriptions.Item>
                        <Descriptions.Item label="Top">{activeJournal.top || '-'}</Descriptions.Item>
                        <Descriptions.Item label="Review">{activeJournal.review || '-'}</Descriptions.Item>
                        <Descriptions.Item label="ISSN/EISSN">{activeJournal.issnCombined || '-'}</Descriptions.Item>
                      </Descriptions>
                      {activeJournal.recommendationEvidence && activeJournal.recommendationEvidence.length > 0 && (
                        <ReasonBlock>
                          <SectionTitle>{t('journals.common.recommendation_evidence')}</SectionTitle>
                          {activeJournal.recommendationEvidence.map((item) => (
                            <ReasonItem key={item}>{item}</ReasonItem>
                          ))}
                        </ReasonBlock>
                      )}
                      {activeJournal.favoriteNote && (
                        <ReasonBlock>
                          <SectionTitle>{t('journals.card.favorite_note')}</SectionTitle>
                          <ReasonItem>{activeJournal.favoriteNote}</ReasonItem>
                        </ReasonBlock>
                      )}

                      {subjectEntries.length > 0 && (
                        <ReasonBlock>
                          <SectionTitle>{t('journals.common.cas_subject_label')}</SectionTitle>
                          <Space size={[8, 8]} wrap>
                            {subjectEntries.map((entry) => (
                              <Tag key={`${entry.category}-${entry.quartile || 'none'}`} color="purple">
                                {entry.quartile
                                  ? `${entry.category} (${formatSubjectQuartileLabel(entry.quartile)})`
                                  : entry.category}
                              </Tag>
                            ))}
                          </Space>
                        </ReasonBlock>
                      )}
                    </CardInner>
                  </GradientCard>
                ) : (
                  <>
                    <SoftCard>
                      <CardInner>
                        <SectionHeader>
                          <SectionTitle>{t('journals.filter.multi_search')}</SectionTitle>
                          <Button type="text" onClick={() => setFilterPanelOpen((value) => !value)}>
                            <Space size={6}>
                              {filterPanelOpen ? <CaretUp size={16} /> : <CaretDown size={16} />}
                              <span>
                                {filterPanelOpen ? t('journals.filter.collapse') : t('journals.filter.expand')}
                              </span>
                            </Space>
                          </Button>
                        </SectionHeader>
                        <HintText>{activeFilterSummary}</HintText>
                        {filterPanelOpen && (
                          <>
                            <FilterGrid>
                              <Input
                                value={keyword}
                                onChange={(event) => setKeyword(event.target.value)}
                                placeholder={t('journals.filter.keyword_placeholder')}
                                disabled={!isAuthenticated}
                              />
                              <Input
                                value={issn}
                                onChange={(event) => setIssn(event.target.value)}
                                placeholder={t('journals.filter.issn_placeholder')}
                                disabled={!isAuthenticated}
                              />
                              <Input
                                value={subjectKeyword}
                                onChange={(event) => setSubjectKeyword(event.target.value)}
                                placeholder={t('journals.filter.subject_keyword_placeholder')}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                showSearch
                                optionFilterProp="label"
                                value={subjectCategories}
                                onChange={setSubjectCategories}
                                placeholder={t('journals.filter.cas_subject')}
                                options={subjectCategoryOptions}
                                loading={loadingMeta}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                showSearch
                                optionFilterProp="label"
                                value={majorCategories}
                                onChange={setMajorCategories}
                                placeholder={t('journals.common.cas_major_category')}
                                options={majorCategoryOptions}
                                loading={loadingMeta}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                showSearch
                                optionFilterProp="label"
                                value={jcrCategories}
                                onChange={setJcrCategories}
                                placeholder={t('journals.common.jcr_category')}
                                options={jcrCategoryOptions}
                                loading={loadingMeta}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                value={webOfScience}
                                onChange={setWebOfScience}
                                placeholder="Web of Science"
                                options={WOS_OPTIONS.map((value) => ({ value, label: value }))}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                value={majorQuartiles}
                                onChange={setMajorQuartiles}
                                placeholder={t('journals.common.cas_major_label')}
                                options={CAS_QUARTILES.map((value) => ({ value, label: `${value}区` }))}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                value={minorQuartiles}
                                onChange={setMinorQuartiles}
                                placeholder={t('journals.common.cas_subject_label')}
                                options={CAS_QUARTILES.map((value) => ({ value, label: `${value}区` }))}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                mode="multiple"
                                value={jcrQuartiles}
                                onChange={setJcrQuartiles}
                                placeholder={t('journals.common.jcr_quartile')}
                                options={JCR_QUARTILES.map((value) => ({ value, label: value }))}
                                disabled={!isAuthenticated}
                              />
                              <InputNumber
                                value={ifMin ?? undefined}
                                onChange={(value) => setIfMin(value ?? null)}
                                placeholder={t('journals.filter.if_min')}
                                min={0}
                                style={{ width: '100%' }}
                                disabled={!isAuthenticated}
                              />
                              <InputNumber
                                value={ifMax ?? undefined}
                                onChange={(value) => setIfMax(value ?? null)}
                                placeholder={t('journals.filter.if_max')}
                                min={0}
                                style={{ width: '100%' }}
                                disabled={!isAuthenticated}
                              />
                              <Select
                                value={sortBy}
                                onChange={setSortBy}
                                options={[
                                  { value: 'if_desc', label: t('journals.filter.sort_if_desc') },
                                  { value: 'if_asc', label: t('journals.filter.sort_if_asc') },
                                  { value: 'cas_asc', label: t('journals.filter.sort_cas') },
                                  { value: 'journal_asc', label: t('journals.filter.sort_journal_az') }
                                ]}
                                disabled={!isAuthenticated}
                              />
                            </FilterGrid>
                            <SwitchRow>
                              <FilterSwitch
                                $active={openAccessOnly}
                                onClick={() => setOpenAccessOnly((value) => !value)}>
                                {t('journals.filter.only_oa')}
                              </FilterSwitch>
                              <FilterSwitch $active={oaIndexedOnly} onClick={() => setOaIndexedOnly((value) => !value)}>
                                {t('journals.filter.only_oaj')}
                              </FilterSwitch>
                              <FilterSwitch $active={reviewOnly} onClick={() => setReviewOnly((value) => !value)}>
                                {t('journals.filter.only_review')}
                              </FilterSwitch>
                              <FilterSwitch $active={topOnly} onClick={() => setTopOnly((value) => !value)}>
                                {t('journals.filter.only_top')}
                              </FilterSwitch>
                            </SwitchRow>
                            <FilterActionRow>
                              <Button
                                type="primary"
                                icon={<MagnifyingGlass size={16} />}
                                onClick={handleSearch}
                                disabled={!isAuthenticated}>
                                {t('journals.filter.start_search')}
                              </Button>
                              <Button
                                data-tour="journals-smart-match"
                                icon={<Sparkle size={16} />}
                                onClick={() => void handleSmartMatch()}
                                loading={smartMatchLoading}
                                disabled={!isAuthenticated}>
                                {t('journals.page.smart_match')}
                              </Button>
                              <Button
                                icon={<BookmarkSimple size={16} />}
                                type={resultMode === 'favorites' ? 'default' : 'dashed'}
                                onClick={() => void loadFavoriteResults()}
                                loading={favoriteLoading}
                                disabled={!isAuthenticated}>
                                {favoritesLoaded
                                  ? t('journals.page.favorite_journals_count', { count: favoriteResults.length })
                                  : t('journals.page.favorite_journals')}
                              </Button>
                              <Button onClick={handleResetFilters} disabled={!isAuthenticated}>
                                {t('journals.filter.reset')}
                              </Button>
                            </FilterActionRow>
                            <Modal
                              title={
                                noteTarget
                                  ? t('journals.page.edit_note_title', { journal: noteTarget.journal })
                                  : t('journals.card.edit_note')
                              }
                              open={noteEditorOpen}
                              rootClassName="journals-theme-modal"
                              onOk={() => void handleSaveFavoriteNote()}
                              onCancel={() => {
                                setNoteEditorOpen(false)
                                setNoteTarget(null)
                              }}
                              destroyOnHidden>
                              <Input.TextArea
                                value={noteDraft}
                                onChange={(event) => setNoteDraft(event.target.value)}
                                rows={5}
                                maxLength={1000}
                                placeholder={t('journals.page.note_placeholder')}
                                showCount
                              />
                            </Modal>
                          </>
                        )}
                      </CardInner>
                    </SoftCard>

                    {loadError && <Alert style={{ marginBottom: 12 }} type="error" showIcon message={loadError} />}
                    {smartMatchMissing.length > 0 && (
                      <Alert
                        style={{ marginBottom: 12 }}
                        type="warning"
                        showIcon
                        message={t('journals.page.smart_match_missing', { journals: smartMatchMissing.join('、') })}
                      />
                    )}

                    <SoftCard>
                      <CardInner>
                        <SectionHeader>
                          <SectionTitle>{resultTitle}</SectionTitle>
                          <Space>
                            {resultMode === 'smart' && <Tag color="purple">{t('journals.page.from_ai_match')}</Tag>}
                            {resultMode === 'favorites' && <Tag color="gold">{t('journals.page.favorite_list')}</Tag>}
                            {hasResultList && (
                              <Tag color="blue">{t('journals.page.result_count', { count: currentResultTotal })}</Tag>
                            )}
                          </Space>
                        </SectionHeader>

                        {!hasResultList ? (
                          <Empty
                            description={
                              resultMode === 'favorites'
                                ? t('journals.page.favorites_empty_hint')
                                : t('journals.page.search_empty_hint')
                            }
                          />
                        ) : (
                          <>
                            <ResultTableShell>
                              <Table
                                rowKey="journalId"
                                columns={columns}
                                dataSource={visibleResults}
                                loading={resultLoading}
                                size="small"
                                showHeader={false}
                                pagination={false}
                                scroll={{ y: 'calc(100vh - 360px)' }}
                                locale={{
                                  emptyText: resultLoading ? (
                                    <SpinnerGap size={28} />
                                  ) : (
                                    <Empty description={resultEmptyDescription} />
                                  )
                                }}
                              />
                            </ResultTableShell>
                            {currentResultTotal > 0 && (
                              <ResultPagination>
                                <Pagination
                                  current={page}
                                  pageSize={pageSize}
                                  total={currentResultTotal}
                                  showSizeChanger
                                  pageSizeOptions={[20, 50, 100]}
                                  onChange={(nextPage, nextPageSize) => {
                                    const resolvedPageSize = nextPageSize || pageSize
                                    setPage(nextPage)
                                    setPageSize(resolvedPageSize)
                                  }}
                                />
                              </ResultPagination>
                            )}
                          </>
                        )}
                      </CardInner>
                    </SoftCard>
                  </>
                )}
              </MainPane>
            </Splitter.Panel>

            <Splitter.Panel defaultSize="32%" min="20%" max="55%">
              {isAuthenticated ? (
                <ModuleChatPanel
                  ref={chatPanelRef}
                  data-tour="journals-ai-chat"
                  projectId={id || ''}
                  moduleType="journals"
                  extraHeaderRight={
                    <Button size="small" onClick={() => void handleSmartMatch()} loading={smartMatchLoading}>
                      {t('journals.page.smart_match')}
                    </Button>
                  }
                  quickPhrases={[
                    {
                      label: t('journals.page.phrase_recommend'),
                      prompt: '请根据当前项目与筛选结果，为我推荐适合投稿的期刊，并说明理由。'
                    },
                    { label: t('journals.page.phrase_compare'), prompt: '请对比当前候选期刊的优势、风险与适用场景。' },
                    {
                      label: t('journals.page.phrase_analyze_risk'),
                      prompt: '请分析当前候选期刊可能存在的投稿风险与信息缺口。'
                    },
                    {
                      label: t('journals.page.phrase_narrow'),
                      prompt: '请根据当前项目方向，建议我如何进一步调整筛选条件。'
                    }
                  ]}
                  selectedContext={
                    selectedJournal
                      ? [
                          {
                            id: selectedJournal.journalId,
                            label: `${selectedJournal.journal} | IF ${selectedJournal.jif2024 ?? '-'} | ${selectedJournal.jcrQuartile2024 || t('journals.common.jcr_unknown')}`,
                            type: 'custom'
                          }
                        ]
                      : []
                  }
                  selectedContextTitle={t('journals.page.current_selected_journal')}
                />
              ) : (
                <AuthPanel>
                  <Card size="small">
                    <Alert type="warning" showIcon message={t('journals.page.login_required')} />
                  </Card>
                </AuthPanel>
              )}
            </Splitter.Panel>
          </Splitter>
        </Container>
      </PageScope>
    </>
  )
}

function getJournalSubjectEntries(journal: JournalRecord | null): Array<{ category: string; quartile?: string }> {
  if (!journal) {
    return []
  }

  return [
    { category: journal.subject1, quartile: journal.subject1Quartile },
    { category: journal.subject2, quartile: journal.subject2Quartile },
    { category: journal.subject3, quartile: journal.subject3Quartile },
    { category: journal.subject4, quartile: journal.subject4Quartile },
    { category: journal.subject5, quartile: journal.subject5Quartile },
    { category: journal.subject6, quartile: journal.subject6Quartile }
  ]
    .map((entry) => ({ category: (entry.category || '').trim(), quartile: (entry.quartile || '').trim() || undefined }))
    .filter((entry) => Boolean(entry.category))
}

export default JournalsPage

const journalsThemeScope = css`
  --journals-shell-background:
    radial-gradient(circle at 8% 10%, rgba(255, 182, 193, 0.18), transparent 24%),
    radial-gradient(circle at 88% 12%, rgba(167, 243, 208, 0.22), transparent 28%),
    radial-gradient(circle at 30% 78%, rgba(253, 224, 71, 0.16), transparent 26%),
    linear-gradient(180deg, rgba(255, 250, 245, 0.96) 0%, rgba(245, 252, 248, 0.98) 42%, rgba(241, 249, 255, 0.96) 100%);
  --journals-surface-background: linear-gradient(180deg, rgba(255, 255, 255, 0.88), rgba(255, 251, 247, 0.82));
  --journals-surface-border: rgba(255, 255, 255, 0.82);
  --journals-surface-shadow: 0 18px 40px rgba(152, 173, 140, 0.12);
  --journals-hero-background: linear-gradient(
    135deg,
    rgba(255, 241, 242, 0.9),
    rgba(236, 253, 245, 0.84),
    rgba(239, 246, 255, 0.86)
  );
  --journals-hero-border: rgba(255, 255, 255, 0.72);
  --journals-hero-shadow: 0 18px 42px rgba(120, 143, 112, 0.12);
  --journals-result-background: linear-gradient(180deg, rgba(255, 255, 255, 0.94), rgba(249, 255, 251, 0.88));
  --journals-result-border: rgba(217, 230, 221, 0.9);
  --journals-result-shadow: 0 14px 34px rgba(132, 158, 123, 0.12);
  --journals-result-accent: linear-gradient(180deg, rgba(104, 94, 255, 0.92), rgba(34, 197, 94, 0.68));
  --journals-highlight-background: linear-gradient(135deg, rgba(245, 248, 255, 0.92), rgba(240, 253, 244, 0.92));
  --journals-highlight-border: rgba(214, 224, 235, 0.9);
  --journals-meta-background: linear-gradient(135deg, rgba(255, 240, 245, 0.72), rgba(236, 253, 245, 0.72));
  --journals-reason-background: linear-gradient(135deg, rgba(236, 253, 245, 0.84), rgba(255, 247, 237, 0.84));
  --journals-summary-background: linear-gradient(135deg, rgba(248, 250, 255, 0.95), rgba(240, 253, 244, 0.92));
  --journals-summary-border: rgba(217, 230, 221, 0.9);
  --journals-divider: rgba(196, 214, 188, 0.28);
  --journals-tab-border: var(--color-border);
  --journals-tab-background: transparent;
  --journals-tab-active-border: rgba(104, 94, 255, 0.35);
  --journals-tab-active-background: rgba(104, 94, 255, 0.12);
  --journals-link-color: var(--color-primary);
  --journals-control-background: rgba(255, 255, 255, 0.96);
  --journals-control-border: rgba(214, 224, 235, 0.9);
  --journals-control-placeholder: rgba(100, 116, 139, 0.76);
  --journals-control-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.86);
  --journals-empty-color: var(--color-text-3);
  --journals-pagination-background: rgba(255, 255, 255, 0.92);
  --journals-pagination-border: rgba(214, 224, 235, 0.9);
  --journals-pagination-active-background: rgba(239, 246, 255, 0.96);
  --journals-pagination-active-border: rgba(96, 165, 250, 0.3);
  --journals-pagination-active-color: #1d4ed8;
  --journals-note-button-background: rgba(255, 255, 255, 0.94);
  --journals-note-button-border: rgba(203, 213, 225, 0.88);
  --journals-note-button-color: #334155;

  [theme-mode='dark'] & {
    --journals-shell-background:
      radial-gradient(circle at 8% 8%, rgba(236, 72, 153, 0.12), transparent 24%),
      radial-gradient(circle at 92% 10%, rgba(16, 185, 129, 0.12), transparent 26%),
      radial-gradient(circle at 50% 100%, rgba(59, 130, 246, 0.12), transparent 34%),
      linear-gradient(180deg, #071018 0%, #0b1320 44%, #0f1828 100%);
    --journals-surface-background: linear-gradient(180deg, rgba(10, 17, 27, 0.96), rgba(14, 22, 34, 0.98));
    --journals-surface-border: rgba(148, 163, 184, 0.16);
    --journals-surface-shadow: 0 22px 48px rgba(2, 6, 23, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --journals-hero-background:
      radial-gradient(circle at 0% 0%, rgba(244, 114, 182, 0.14) 0%, transparent 30%),
      radial-gradient(circle at 100% 0%, rgba(16, 185, 129, 0.14) 0%, transparent 30%),
      linear-gradient(135deg, rgba(15, 23, 42, 0.98) 0%, rgba(19, 24, 38, 0.98) 48%, rgba(12, 31, 34, 0.98) 100%);
    --journals-hero-border: rgba(148, 163, 184, 0.18);
    --journals-hero-shadow: 0 26px 58px rgba(2, 6, 23, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --journals-result-background: linear-gradient(180deg, rgba(12, 18, 27, 0.98), rgba(16, 23, 34, 0.98));
    --journals-result-border: rgba(148, 163, 184, 0.16);
    --journals-result-shadow: 0 18px 38px rgba(2, 6, 23, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --journals-result-accent: linear-gradient(180deg, rgba(129, 140, 248, 0.92), rgba(45, 212, 191, 0.82));
    --journals-highlight-background: linear-gradient(135deg, rgba(15, 23, 42, 0.92), rgba(11, 37, 35, 0.88));
    --journals-highlight-border: rgba(148, 163, 184, 0.16);
    --journals-meta-background: linear-gradient(135deg, rgba(34, 26, 44, 0.88), rgba(13, 44, 37, 0.84));
    --journals-reason-background: linear-gradient(135deg, rgba(12, 40, 33, 0.88), rgba(67, 37, 17, 0.84));
    --journals-summary-background: linear-gradient(135deg, rgba(14, 22, 34, 0.96), rgba(11, 35, 33, 0.92));
    --journals-summary-border: rgba(148, 163, 184, 0.16);
    --journals-divider: rgba(148, 163, 184, 0.16);
    --journals-tab-border: rgba(148, 163, 184, 0.18);
    --journals-tab-background: rgba(15, 23, 42, 0.48);
    --journals-tab-active-border: rgba(96, 165, 250, 0.3);
    --journals-tab-active-background: rgba(30, 41, 59, 0.92);
    --journals-link-color: #93c5fd;
    --journals-control-background: rgba(15, 23, 42, 0.84);
    --journals-control-border: rgba(148, 163, 184, 0.22);
    --journals-control-placeholder: rgba(148, 163, 184, 0.68);
    --journals-control-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
    --journals-empty-color: rgba(203, 213, 225, 0.72);
    --journals-pagination-background: rgba(15, 23, 42, 0.84);
    --journals-pagination-border: rgba(148, 163, 184, 0.22);
    --journals-pagination-active-background: rgba(30, 41, 59, 0.96);
    --journals-pagination-active-border: rgba(96, 165, 250, 0.34);
    --journals-pagination-active-color: #bfdbfe;
    --journals-note-button-background: rgba(15, 23, 42, 0.84);
    --journals-note-button-border: rgba(148, 163, 184, 0.22);
    --journals-note-button-color: rgba(226, 232, 240, 0.88);
  }

  .ant-empty-description {
    color: var(--journals-empty-color);
  }

  .ant-tag:not(.ant-tag-has-color) {
    border-color: var(--journals-control-border);
    background: var(--journals-control-background);
    color: var(--color-text-2);
  }
`

const PageScope = styled.div`
  ${journalsThemeScope}
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
`

const journalsControlTone = css`
  .ant-input,
  .ant-input-number,
  .ant-select .ant-select-selector {
    border-color: var(--journals-control-border) !important;
    background: var(--journals-control-background) !important;
    box-shadow: var(--journals-control-shadow);
    color: var(--color-text) !important;
  }

  .ant-input-number input,
  .ant-input,
  .ant-select-selection-item {
    color: var(--color-text) !important;
  }

  .ant-input::placeholder,
  textarea.ant-input::placeholder,
  .ant-input-number input::placeholder,
  .ant-select-selection-placeholder {
    color: var(--journals-control-placeholder) !important;
  }

  .ant-select-arrow,
  .ant-input-number-handler,
  .ant-input-number-handler-up-inner,
  .ant-input-number-handler-down-inner {
    color: var(--color-text-3) !important;
  }

  .ant-input-number-handler-wrap {
    border-inline-start: 1px solid var(--journals-control-border);
    background: transparent;
  }

  .ant-select-multiple .ant-select-selection-item {
    border: 1px solid var(--journals-control-border);
    background: var(--journals-summary-background);
    color: var(--color-text) !important;
  }
`

const JournalsModalTheme = createGlobalStyle`
  .journals-theme-modal {
    --journals-modal-content-background: linear-gradient(180deg, rgba(255, 255, 255, 0.99) 0%, rgba(255, 248, 241, 0.98) 100%);
    --journals-modal-content-border: rgba(226, 232, 240, 0.92);
    --journals-modal-content-shadow: 0 26px 72px rgba(15, 23, 42, 0.18);
    --journals-modal-title-color: #0f172a;
    --journals-modal-close-color: rgba(71, 85, 105, 0.86);
    --journals-modal-close-background: rgba(248, 250, 252, 0.92);
    --journals-modal-close-border: rgba(226, 232, 240, 0.92);
    --journals-modal-footer-border: rgba(226, 232, 240, 0.88);
    --journals-modal-footer-background: linear-gradient(180deg, rgba(255, 255, 255, 0.4) 0%, rgba(248, 250, 252, 0.92) 100%);
    --journals-modal-control-background: rgba(255, 255, 255, 0.96);
    --journals-modal-control-border: rgba(203, 213, 225, 0.9);
    --journals-modal-control-placeholder: rgba(148, 163, 184, 0.88);
    --journals-modal-secondary-background: rgba(248, 250, 252, 0.98);
    --journals-modal-secondary-border: rgba(203, 213, 225, 0.9);
    --journals-modal-secondary-color: #334155;
  }

  body[theme-mode='dark'] .journals-theme-modal {
    --journals-modal-content-background: linear-gradient(180deg, rgba(10, 17, 27, 0.99) 0%, rgba(14, 22, 34, 0.98) 100%);
    --journals-modal-content-border: rgba(148, 163, 184, 0.2);
    --journals-modal-content-shadow: 0 30px 84px rgba(2, 6, 23, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.05);
    --journals-modal-title-color: #f8fafc;
    --journals-modal-close-color: rgba(203, 213, 225, 0.76);
    --journals-modal-close-background: rgba(15, 23, 42, 0.84);
    --journals-modal-close-border: rgba(148, 163, 184, 0.2);
    --journals-modal-footer-border: rgba(148, 163, 184, 0.18);
    --journals-modal-footer-background: linear-gradient(180deg, rgba(15, 23, 42, 0.08) 0%, rgba(10, 17, 27, 0.96) 100%);
    --journals-modal-control-background: rgba(15, 23, 42, 0.84);
    --journals-modal-control-border: rgba(148, 163, 184, 0.22);
    --journals-modal-control-placeholder: rgba(148, 163, 184, 0.68);
    --journals-modal-secondary-background: rgba(15, 23, 42, 0.84);
    --journals-modal-secondary-border: rgba(148, 163, 184, 0.22);
    --journals-modal-secondary-color: rgba(226, 232, 240, 0.88);
  }

  .journals-theme-modal .ant-modal-content {
    border-radius: 24px;
    border: 1px solid var(--journals-modal-content-border);
    background: var(--journals-modal-content-background);
    box-shadow: var(--journals-modal-content-shadow);
    overflow: hidden;
  }

  .journals-theme-modal .ant-modal-header {
    background: transparent;
    border-bottom: none;
    padding-bottom: 0;
  }

  .journals-theme-modal .ant-modal-title {
    color: var(--journals-modal-title-color);
    font-weight: 700;
  }

  .journals-theme-modal .ant-modal-close {
    top: 16px;
    right: 16px;
    width: 34px;
    height: 34px;
    border-radius: 12px;
    color: var(--journals-modal-close-color);
    background: var(--journals-modal-close-background);
    border: 1px solid var(--journals-modal-close-border);
  }

  .journals-theme-modal .ant-modal-body {
    color: var(--journals-modal-title-color);
  }

  .journals-theme-modal .ant-modal-footer {
    border-top: 1px solid var(--journals-modal-footer-border);
    background: var(--journals-modal-footer-background);
  }

  .journals-theme-modal .ant-input,
  .journals-theme-modal textarea.ant-input {
    border-color: var(--journals-modal-control-border) !important;
    background: var(--journals-modal-control-background) !important;
    color: var(--journals-modal-title-color) !important;
  }

  .journals-theme-modal .ant-input::placeholder,
  .journals-theme-modal textarea.ant-input::placeholder {
    color: var(--journals-modal-control-placeholder) !important;
  }

  .journals-theme-modal .ant-btn:not(.ant-btn-primary) {
    color: var(--journals-modal-secondary-color);
    border-color: var(--journals-modal-secondary-border);
    background: var(--journals-modal-secondary-background);
  }
`

const NavLeftGroup = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
  -webkit-app-region: no-drag;
`

const NavTitle = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-text-1);
`

const ProjectName = styled.span`
  font-size: 14px;
  color: var(--color-text-2);
`

const NavTabs = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow-x: auto;
`

const NavTabButton = styled.button<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 240px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--journals-tab-active-border)' : 'var(--journals-tab-border)')};
  background: ${({ $active }) =>
    $active ? 'var(--journals-tab-active-background)' : 'var(--journals-tab-background)'};
  color: var(--color-text-1);
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
`

const NavTabLabel = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const NavTabClose = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  color: var(--color-text-3);
`

const NavActionGroup = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  -webkit-app-region: no-drag;
`

const Container = styled.div`
  display: flex;
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow: hidden;
  background: var(--journals-shell-background);
`

const MainPane = styled.div`
  height: 100%;
  padding: 14px;
  overflow: auto;
`

const ModuleNotice = styled(Alert)`
  margin-bottom: 12px;
  border-radius: 16px;

  &.ant-alert {
    padding: 10px 14px;
  }

  .ant-alert-icon {
    margin-inline-end: 10px;
    font-size: 18px;
  }

  .ant-alert-content {
    min-width: 0;
  }

  .ant-alert-message {
    display: block;
  }

  .ant-alert-close-icon {
    inset-inline-end: 12px;
    top: 10px;
  }
`

const NoticeInline = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding-right: 18px;
`

const NoticeLabel = styled.span`
  flex-shrink: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 22px;
  color: var(--color-text-1);
`

const NoticeText = styled.span`
  min-width: 0;
  font-size: 13px;
  line-height: 22px;
  color: var(--color-text-2);
`

const AuthPanel = styled.div`
  ${journalsControlTone}
  height: 100%;
  padding: 12px;

  .ant-card {
    border-radius: 22px;
    border-color: var(--journals-surface-border);
    background: var(--journals-surface-background);
    box-shadow: var(--journals-surface-shadow);
  }
`

const GradientCard = styled.div`
  margin-bottom: 12px;
  border-radius: 24px;
  background: var(--journals-hero-background);
  border: 1px solid var(--journals-hero-border);
  box-shadow: var(--journals-hero-shadow);

  .ant-descriptions {
    margin-top: 16px;
  }

  .ant-descriptions-view {
    overflow: hidden;
    border-radius: 18px;
    border: 1px solid var(--journals-highlight-border);
  }

  .ant-descriptions-bordered .ant-descriptions-item-label {
    background: var(--journals-highlight-background);
    border-color: var(--journals-highlight-border);
    color: var(--color-text-2);
  }

  .ant-descriptions-bordered .ant-descriptions-item-content {
    background: var(--journals-control-background);
    border-color: var(--journals-control-border);
    color: var(--color-text-1);
  }
`

const SoftCard = styled.div`
  margin-bottom: 14px;
  border-radius: 24px;
  background: var(--journals-surface-background);
  border: 1px solid var(--journals-surface-border);
  backdrop-filter: blur(20px);
  box-shadow: var(--journals-surface-shadow);
`

const CardInner = styled.div`
  padding: 18px 20px;
  user-select: text;
`

const HeroTitleRow = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  flex-wrap: wrap;
`

const HeroTitle = styled.div`
  font-size: 24px;
  font-weight: 700;
  color: var(--color-text-1);
  user-select: text;
`

const HeroDescription = styled.div`
  margin-top: 8px;
  max-width: 880px;
  color: var(--color-text-2);
  line-height: 1.7;
  user-select: text;
`

const SectionHeader = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  margin-bottom: 10px;
`

const SectionTitle = styled.div`
  font-size: 15px;
  font-weight: 700;
  color: var(--color-text-1);
`

const HintText = styled.div`
  margin-bottom: 14px;
  font-size: 13px;
  color: var(--color-text-3);
  line-height: 1.7;
`

const FilterGrid = styled.div`
  ${journalsControlTone}
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;

  @media (max-width: 1200px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
`

const SwitchRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
`

const FilterActionRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--journals-divider);
`

const FilterSwitch = styled.button<{ $active: boolean }>`
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--journals-tab-active-border)' : 'var(--journals-tab-border)')};
  background: ${({ $active }) =>
    $active ? 'var(--journals-tab-active-background)' : 'var(--journals-tab-background)'};
  color: var(--color-text-1);
  cursor: pointer;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
`

const JournalLink = styled.button`
  padding: 0;
  border: none;
  background: transparent;
  color: var(--journals-link-color);
  cursor: pointer;
  text-align: left;
  font-weight: 600;
  user-select: text;
`

const ResultCard = styled.div`
  position: relative;
  overflow: hidden;
  border-radius: 22px;
  padding: 18px;
  background: var(--journals-result-background);
  border: 1px solid var(--journals-result-border);
  box-shadow: var(--journals-result-shadow);
  cursor: pointer;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease,
    border-color 0.18s ease;

  &::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 4px;
    background: var(--journals-result-accent);
  }

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 22px 44px rgba(2, 6, 23, 0.18);
    border-color: var(--journals-tab-active-border);
  }

  * {
    user-select: text;
  }
`

const ResultHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
`

const ResultTitleBlock = styled.div`
  min-width: 0;
  flex: 1;
`

const ResultTitleRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`

const ResultSubTitle = styled.div`
  margin-top: 8px;
  color: var(--color-text-2);
  line-height: 1.6;
  user-select: text;
`

const ResultActionRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
`

const ResultTagRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
`

const ResultHighlightGrid = styled.div`
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;

  @media (max-width: 1280px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const ResultHighlightItem = styled.div`
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--journals-highlight-background);
  border: 1px solid var(--journals-highlight-border);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.8);

  span {
    display: block;
    font-size: 12px;
    color: var(--color-text-3);
    margin-bottom: 6px;
  }

  strong {
    display: block;
    font-size: 16px;
    line-height: 1.3;
    color: var(--color-text-1);
    word-break: break-word;
  }
`

const ResultMetaGrid = styled.div`
  margin-top: 14px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;

  @media (max-width: 1100px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const ResultMetaItem = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--journals-meta-background);

  span {
    color: var(--color-text-3);
    font-size: 12px;
  }

  strong {
    color: var(--color-text-1);
    line-height: 1.6;
    word-break: break-word;
  }

  user-select: text;
`

const ResultBlock = styled.div`
  margin-top: 16px;
`

const ResultOfficialLinkRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`

const ResultOfficialLink = styled.a`
  display: inline-flex;
  align-items: center;
  padding: 6px 10px;
  border-radius: 999px;
  border: 1px solid var(--journals-tab-active-border);
  background: var(--journals-tab-active-background);
  color: var(--journals-link-color);
  font-weight: 600;
  text-decoration: none;

  &:hover {
    color: var(--journals-link-color);
    border-color: var(--journals-link-color);
  }
`

const ResultSectionTitle = styled.div`
  margin-bottom: 10px;
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text-1);
`

const ResultReasonText = styled.div`
  padding: 12px 14px;
  border-radius: 16px;
  background: var(--journals-reason-background);
  color: var(--color-text-2);
  line-height: 1.8;
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
`

const ResultEvidenceList = styled.div`
  display: grid;
  gap: 8px;
`

const ResultTableShell = styled.div`
  .ant-table {
    background: transparent;
    color: var(--color-text-1);
  }

  .ant-table-container,
  .ant-table-content,
  .ant-table-body {
    background: transparent;
  }

  .ant-table-tbody > tr > td {
    padding: 0 0 14px !important;
    border-bottom: none !important;
    background: transparent !important;
  }

  .ant-table-tbody > tr:last-child > td {
    padding-bottom: 0 !important;
  }

  .ant-table-tbody > tr.ant-table-row:hover > td {
    background: transparent !important;
  }

  .ant-table-placeholder .ant-table-cell {
    background: transparent !important;
  }
`

const ResultPagination = styled.div`
  ${journalsControlTone}
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;

  .ant-pagination-item,
  .ant-pagination-prev .ant-pagination-item-link,
  .ant-pagination-next .ant-pagination-item-link {
    border-color: var(--journals-pagination-border);
    background: var(--journals-pagination-background);
  }

  .ant-pagination-item a,
  .ant-pagination-prev .ant-pagination-item-link,
  .ant-pagination-next .ant-pagination-item-link {
    color: var(--color-text-2);
  }

  .ant-pagination-item-active {
    border-color: var(--journals-pagination-active-border);
    background: var(--journals-pagination-active-background);
  }

  .ant-pagination-item-active a {
    color: var(--journals-pagination-active-color);
  }
`

const ReasonBlock = styled.div`
  margin-top: 16px;
`

const ReasonItem = styled.div`
  padding: 10px 12px;
  border-radius: 16px;
  background: var(--journals-highlight-background);
  color: var(--color-text-2);
  line-height: 1.6;
  user-select: text;

  & + & {
    margin-top: 8px;
  }
`
