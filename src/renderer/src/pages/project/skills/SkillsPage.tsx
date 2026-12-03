import {
  ArrowLeftOutlined,
  CompassOutlined,
  FireOutlined,
  GlobalOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  TranslationOutlined
} from '@ant-design/icons'
import { loggerService } from '@logger'
import { useTheme } from '@renderer/context/ThemeProvider'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import type { ModuleChatPanelHandle } from '@renderer/pages/project/shared/ModuleChatPanel'
import ModuleChatPanel, { MODULE_CHAT_COLLAPSED_WIDTH } from '@renderer/pages/project/shared/ModuleChatPanel'
import { useDeferredModuleChatSend } from '@renderer/pages/project/shared/useDeferredModuleChatSend'
import {
  BUILTIN_SKILL_CREATOR_SKILL,
  BUILTIN_SKILL_INSTALLER_SKILL,
  ensureBuiltInModuleSkills,
  isBuiltInModuleSkill
} from '@renderer/services/BuiltInSkillService'
import { ScopedSkillService } from '@renderer/services/ScopedSkillService'
import { SkillAiService } from '@renderer/services/SkillAiService'
import { SkillBindingService } from '@renderer/services/SkillBindingService'
import { SkillMarketplaceService } from '@renderer/services/SkillMarketplaceService'
import { getSkillsTourSteps } from '@renderer/services/tour'
import type {
  ProjectModuleKey,
  ScopedInstalledSkill,
  SkillBinding,
  SkillDraft,
  SkillMarketplaceEntry,
  SkillRecommendation,
  SkillScope
} from '@renderer/types'
import {
  Button,
  Checkbox,
  Empty,
  Input,
  message,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { CSSProperties, FC } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import { useParams } from 'react-router-dom'
import styled, { createGlobalStyle, css } from 'styled-components'

import { useMarketplaceSearch } from './useMarketplaceSearch'

const logger = loggerService.withContext('SkillsPage')

const PROJECT_MODULE_KEYS: ProjectModuleKey[] = [
  'all',
  'idea',
  'coding',
  'writing',
  'report',
  'research',
  'datahub',
  'references',
  'authors',
  'git',
  'journals'
]

const PAGE_SIZE = 12
const TOP_PANEL_SCROLL_HEIGHT = 336

type SkillsModalStyleOptions = {
  body?: CSSProperties
  footer?: CSSProperties
}

const getSkillsModalStyles = (isDark: boolean, options: SkillsModalStyleOptions = {}) =>
  ({
    content: {
      padding: 0,
      overflow: 'hidden',
      borderRadius: 28,
      border: isDark ? '1px solid rgba(148, 163, 184, 0.2)' : '1px solid rgba(45, 32, 18, 0.14)',
      background: isDark
        ? 'linear-gradient(180deg, rgba(10, 17, 27, 0.99) 0%, rgba(14, 22, 34, 0.98) 100%)'
        : 'linear-gradient(180deg, rgba(255, 255, 255, 0.99) 0%, rgba(255, 248, 238, 0.98) 100%)',
      boxShadow: isDark
        ? '0 28px 80px rgba(2, 6, 23, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.06)'
        : '0 28px 80px rgba(45, 32, 18, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.88)'
    },
    header: {
      marginBottom: 0,
      padding: '22px 24px 0',
      borderBottom: 'none',
      background: 'transparent'
    },
    body: {
      padding: '18px 24px 24px',
      background: 'transparent',
      ...options.body
    },
    ...(options.footer
      ? {
          footer: {
            marginTop: 0,
            ...options.footer
          }
        }
      : {}),
    mask: {
      background: isDark ? 'rgba(2, 6, 23, 0.64)' : 'rgba(45, 32, 18, 0.18)',
      backdropFilter: 'blur(14px)'
    }
  }) as const

type InstalledSkillRow = {
  scope: SkillScope
  installed: ScopedInstalledSkill
  binding?: SkillBinding
}

type MarketDisplayEntry = SkillMarketplaceEntry & {
  aiRecommendedReason?: string
  installedScopes: SkillScope[]
}

type SkillDetailState = { kind: 'market'; entry: MarketDisplayEntry } | { kind: 'installed'; row: InstalledSkillRow }

const CATEGORY_OPTIONS = [
  { value: 'recommended', labelKey: 'projects.skills.filters.categories.recommended' },
  { value: 'installable', labelKey: 'projects.skills.filters.categories.installable' },
  { value: 'discovery', labelKey: 'projects.skills.filters.categories.discovery' },
  { value: 'installed', labelKey: 'projects.skills.filters.categories.installed' }
] as const

const SORT_OPTIONS = [
  { value: 'recommended', labelKey: 'projects.skills.filters.sort.recommended' },
  { value: 'popular', labelKey: 'projects.skills.filters.sort.popular' },
  { value: 'name', labelKey: 'projects.skills.filters.sort.name' },
  { value: 'provider', labelKey: 'projects.skills.filters.sort.provider' }
] as const

function getBindingKey(scope: SkillScope, filename: string) {
  return `${scope}:${filename}`
}

function buildInstalledRowKey(row: InstalledSkillRow) {
  return `installed:${row.scope}:${row.installed.filename}`
}

function buildMarketEntryKey(entry: SkillMarketplaceEntry) {
  return `market:${entry.provider}:${entry.name}:${entry.sourcePath || entry.externalUrl || 'local'}`
}

function buildInstallActionKey(entry: SkillMarketplaceEntry, scope: SkillScope) {
  return `${buildMarketEntryKey(entry)}:${scope}`
}

function buildSkillMarkdown(draft: SkillDraft) {
  return [
    '---',
    `name: ${JSON.stringify(draft.name)}`,
    `description: ${JSON.stringify(draft.description)}`,
    '---',
    '',
    draft.body.trim(),
    ''
  ].join('\n')
}

function normalizeName(value?: string) {
  return (value || '').trim().toLowerCase()
}

function inferProvider(sourcePath?: string): string {
  if (sourcePath?.startsWith('marketplace:skill:')) {
    return 'claude-plugins.dev'
  }

  return 'local'
}

function isProjectModuleKey(value: string): value is ProjectModuleKey {
  return PROJECT_MODULE_KEYS.includes(value as ProjectModuleKey)
}

function getPrimaryStat(entry: SkillMarketplaceEntry) {
  return entry.stats?.downloads ?? entry.stats?.installs ?? entry.stats?.stars ?? 0
}

function dedupeMarketplaceEntries<T extends SkillMarketplaceEntry>(entries: T[]): T[] {
  const map = new Map<string, T>()

  for (const entry of entries) {
    map.set(buildMarketEntryKey(entry), entry)
  }

  return Array.from(map.values())
}

function getMarketMetrics(entry: SkillMarketplaceEntry): Array<{ key: 'downloads' | 'stars'; value: number }> {
  const metrics: Array<{ key: 'downloads' | 'stars'; value: number }> = []
  const downloads = entry.stats?.downloads ?? entry.stats?.installs

  if (downloads) {
    metrics.push({ key: 'downloads', value: downloads })
  }
  if (entry.stats?.stars) {
    metrics.push({ key: 'stars', value: entry.stats.stars })
  }

  return metrics
}

function formatMarketMetric(value: number) {
  return new Intl.NumberFormat('en-US').format(value)
}

function getInstalledScopes(entry: SkillMarketplaceEntry): SkillScope[] {
  return 'installedScopes' in entry && Array.isArray((entry as MarketDisplayEntry).installedScopes)
    ? (entry as MarketDisplayEntry).installedScopes
    : []
}

function isEntryInstalledInScope(entry: SkillMarketplaceEntry, scope: SkillScope) {
  return getInstalledScopes(entry).includes(scope)
}

function formatElapsedTime(seconds: number) {
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`
}

const fetchMarketplaceEntries = (query: string) => SkillMarketplaceService.search(query)

const SkillsPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const { project } = useProject(id)
  const { t, i18n } = useTranslation()

  useTour({
    tourId: 'skills',
    steps: getSkillsTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 800
  })
  const { theme } = useTheme()
  const userLanguage = i18n.resolvedLanguage || 'zh-CN'
  const isDetailRoute = false
  const isDark = theme === 'dark'
  const [messageApi, messageContextHolder] = message.useMessage()

  const [installedLoading, setInstalledLoading] = useState(false)
  const [recommending] = useState(false)
  const [chatLoading, setChatLoading] = useState(false)
  const [assistantCollapsed, setAssistantCollapsed] = useState(false)
  const [translatingKey, setTranslatingKey] = useState<string | null>(null)
  const [draftLoading, setDraftLoading] = useState(false)
  const [createLoading, setCreateLoading] = useState(false)
  const [projectInstalled, setProjectInstalled] = useState<ScopedInstalledSkill[]>([])
  const [globalInstalled, setGlobalInstalled] = useState<ScopedInstalledSkill[]>([])
  const [marketQuery, setMarketQuery] = useState('')
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [selectedProvider, setSelectedProvider] = useState<string>('all')
  const [selectedTag, setSelectedTag] = useState<string>('all')
  const [sortBy, setSortBy] = useState<string>('recommended')
  const [visibleMarketCount, setVisibleMarketCount] = useState(PAGE_SIZE)
  const [selectedDetail, setSelectedDetail] = useState<SkillDetailState | null>(null)
  const [skillContentMap, setSkillContentMap] = useState<Record<string, string>>({})
  const [translatedMap, setTranslatedMap] = useState<Record<string, string>>({})
  const [aiRecommendations] = useState<SkillRecommendation[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  // 添加自定义 Skill（上传 / 从 GitHub 安装）+ 派发右侧 AI 助手
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const { queueInternalTask } = useDeferredModuleChatSend({
    chatPanelRef,
    ready: true,
    onShowChat: () => setAssistantCollapsed(false)
  })
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState<'github' | 'upload'>('github')
  const [githubUrl, setGithubUrl] = useState('')
  const [importLoading, setImportLoading] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftGoal, setDraftGoal] = useState('')
  const [draftModules, setDraftModules] = useState<ProjectModuleKey[]>(['all'])
  const [draftNotes, setDraftNotes] = useState('')
  const [draftResult, setDraftResult] = useState<SkillDraft | null>(null)
  const [draftPreviewText, setDraftPreviewText] = useState('')
  const [draftPreviewStage, setDraftPreviewStage] = useState<'idle' | 'drafting' | 'structuring'>('idle')
  const [recommendedEntries] = useState<SkillMarketplaceEntry[]>([])
  const [installProgressMap, setInstallProgressMap] = useState<Record<string, number>>({})
  const [assistantStatus, setAssistantStatus] = useState<'idle' | 'streaming' | 'tooling'>('idle')
  const [chatElapsedSeconds, setChatElapsedSeconds] = useState(0)
  const installProgressTimersRef = useRef<Record<string, number>>({})
  const pageContainerRef = useRef<HTMLDivElement>(null)
  const draftPreviewRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!chatLoading) {
      setChatElapsedSeconds(0)
      setAssistantStatus('idle')
      return
    }

    setChatElapsedSeconds(0)
    const timer = window.setInterval(() => {
      setChatElapsedSeconds((current) => current + 1)
    }, 1000)

    return () => window.clearInterval(timer)
  }, [chatLoading])

  useLayoutEffect(() => {
    const container = pageContainerRef.current
    if (!container) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      container.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    })

    return () => window.cancelAnimationFrame(frameId)
  }, [id])

  useEffect(() => {
    if (!draftPreviewText) {
      return
    }

    const preview = draftPreviewRef.current
    if (!preview) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      preview.scrollTop = preview.scrollHeight
    })

    return () => window.cancelAnimationFrame(frameId)
  }, [draftPreviewStage, draftPreviewText])

  const projectBindings =
    useLiveQuery(() => (id ? db.skill_bindings.where('projectId').equals(id).toArray() : []), [id]) ?? []
  const globalBindings = useLiveQuery(() => db.skill_bindings.where('scope').equals('global').toArray(), []) ?? []

  const detailModalStyles = useMemo(
    () =>
      getSkillsModalStyles(isDark, {
        body: {
          maxHeight: '72vh',
          overflowY: 'auto'
        }
      }),
    [isDark]
  )

  const createModalStyles = useMemo(
    () =>
      getSkillsModalStyles(isDark, {
        body: {
          maxHeight: 'calc(100vh - 220px)',
          overflowY: 'auto',
          paddingBottom: 20
        },
        footer: {
          position: 'sticky',
          bottom: 0,
          background: isDark
            ? 'linear-gradient(180deg, rgba(15, 23, 42, 0.08) 0%, rgba(10, 17, 27, 0.96) 100%)'
            : 'linear-gradient(180deg, rgba(255, 255, 255, 0.92) 0%, rgba(255, 248, 238, 0.98) 100%)',
          margin: '0 -24px -20px',
          padding: '12px 24px calc(12px + env(safe-area-inset-bottom, 0px))',
          borderTop: isDark ? '1px solid rgba(148, 163, 184, 0.18)' : '1px solid rgba(45, 32, 18, 0.12)',
          zIndex: 2
        }
      }),
    [isDark]
  )

  const bindingMap = useMemo(() => {
    const map = new Map<string, SkillBinding>()
    for (const binding of [...projectBindings, ...globalBindings]) {
      map.set(getBindingKey(binding.scope, binding.filename), binding)
    }
    return map
  }, [globalBindings, projectBindings])

  const installedRows = useMemo<InstalledSkillRow[]>(() => {
    return [
      ...projectInstalled.map((installed) => ({
        scope: 'project' as const,
        installed,
        binding: bindingMap.get(getBindingKey('project', installed.filename))
      })),
      ...globalInstalled.map((installed) => ({
        scope: 'global' as const,
        installed,
        binding: bindingMap.get(getBindingKey('global', installed.filename))
      }))
    ].sort((left, right) => {
      if (left.scope !== right.scope) {
        return left.scope === 'project' ? -1 : 1
      }
      return (left.installed.metadata.name || left.installed.filename).localeCompare(
        right.installed.metadata.name || right.installed.filename,
        'zh-CN'
      )
    })
  }, [bindingMap, globalInstalled, projectInstalled])

  const moduleOptions = useMemo(
    () =>
      PROJECT_MODULE_KEYS.map((key) => ({
        label: key === 'all' ? t('projects.skills.moduleTargets.all') : t(`projects.modules.${key}`, key),
        value: key
      })),
    [t]
  )

  const installedLookup = useMemo(() => {
    const map = new Map<string, InstalledSkillRow[]>()
    for (const row of installedRows) {
      const aliases = new Set([
        normalizeName(row.installed.filename),
        normalizeName(row.installed.metadata.name),
        normalizeName(row.installed.metadata.sourcePath)
      ])
      for (const alias of aliases) {
        if (!alias) continue
        const list = map.get(alias) || []
        list.push(row)
        map.set(alias, list)
      }
    }
    return map
  }, [installedRows])

  const refreshInstalled = useCallback(async () => {
    if (!id) {
      return
    }

    setInstalledLoading(true)
    try {
      await ensureBuiltInModuleSkills()
      // forceRebuild：刷新时直接扫盘重建，保证与磁盘一致（卸载/AI 删盘后不再残留旧技能）。
      const [projectSkills, globalSkills] = await Promise.all([
        ScopedSkillService.listInstalled({ scope: 'project', projectId: id, forceRebuild: true }),
        ScopedSkillService.listInstalled({ scope: 'global', forceRebuild: true })
      ])
      setProjectInstalled(projectSkills)
      setGlobalInstalled(globalSkills)
    } catch (error) {
      logger.error('Failed to refresh installed skills', error as Error)
      messageApi.error(t('projects.skills.messages.refreshFailed'))
    } finally {
      setInstalledLoading(false)
    }
  }, [id, t])

  const notifyMarketSearchFailed = useCallback(
    () => messageApi.error(t('projects.skills.messages.marketSearchFailed')),
    [messageApi, t]
  )
  const {
    entries: marketEntries,
    loading: marketLoading,
    failed: marketSearchFailed,
    search: searchMarketplace
  } = useMarketplaceSearch(fetchMarketplaceEntries, notifyMarketSearchFailed)

  useEffect(() => {
    void refreshInstalled()
  }, [refreshInstalled])

  useEffect(() => {
    return () => {
      for (const timerId of Object.values(installProgressTimersRef.current)) {
        window.clearInterval(timerId)
      }
      installProgressTimersRef.current = {}
    }
  }, [])

  useEffect(() => {
    const timeoutId = window.setTimeout(
      () => {
        void searchMarketplace(marketQuery)
      },
      marketQuery.trim() ? 260 : 0
    )

    return () => window.clearTimeout(timeoutId)
  }, [marketQuery, searchMarketplace])

  useEffect(() => {
    setVisibleMarketCount(PAGE_SIZE)
  }, [selectedCategories, selectedProvider, selectedTag, sortBy, marketEntries, aiRecommendations])

  const marketDisplayEntries = useMemo<MarketDisplayEntry[]>(() => {
    const recommendationMap = new Map(aiRecommendations.map((item) => [normalizeName(item.name), item.reason]))
    const mergedEntries = dedupeMarketplaceEntries([...recommendedEntries, ...marketEntries])

    return mergedEntries.map((entry) => {
      const installedScopes = Array.from(
        new Set((installedLookup.get(normalizeName(entry.name)) || []).map((row) => row.scope))
      ) as SkillScope[]

      return {
        ...entry,
        installedScopes,
        aiRecommendedReason: recommendationMap.get(normalizeName(entry.name))
      }
    })
  }, [aiRecommendations, installedLookup, marketEntries, recommendedEntries])

  const categorySelectOptions = useMemo(() => {
    const dynamic = Array.from(
      new Set(
        marketDisplayEntries.map((entry) => entry.category).filter((category): category is string => Boolean(category))
      )
    )
      .sort((left, right) => left.localeCompare(right, 'en-US'))
      .map((category) => ({
        value: category,
        label: t('projects.skills.filters.categoryPrefix', { category })
      }))
    return [...CATEGORY_OPTIONS.map((item) => ({ value: item.value, label: t(item.labelKey) })), ...dynamic]
  }, [marketDisplayEntries, t])

  const providerOptions = useMemo(
    () => [
      { value: 'all', label: t('projects.skills.filters.allProviders') },
      ...Array.from(new Set(marketDisplayEntries.map((entry) => entry.provider))).map((provider) => ({
        value: provider,
        label: provider
      }))
    ],
    [marketDisplayEntries, t]
  )

  const tagOptions = useMemo(
    () => [
      { value: 'all', label: t('projects.skills.filters.allTags') },
      ...Array.from(new Set(marketDisplayEntries.flatMap((entry) => entry.tags || []))).map((tag) => ({
        value: tag,
        label: tag
      }))
    ],
    [marketDisplayEntries, t]
  )

  const sortOptions = useMemo(() => SORT_OPTIONS.map((item) => ({ value: item.value, label: t(item.labelKey) })), [t])

  const filteredMarketEntries = useMemo(() => {
    return [...marketDisplayEntries]
      .filter((entry) => {
        if (selectedCategories.length === 0) {
          return true
        }

        return selectedCategories.some((selectedCategory) => {
          if (selectedCategory === 'recommended') {
            return Boolean(entry.aiRecommendedReason)
          }
          if (selectedCategory === 'installable') {
            return entry.scopeInstallable.length > 0
          }
          if (selectedCategory === 'discovery') {
            return entry.scopeInstallable.length === 0
          }
          if (selectedCategory === 'installed') {
            return entry.installedScopes.length > 0
          }
          return entry.category === selectedCategory
        })
      })
      .filter((entry) => (selectedProvider === 'all' ? true : entry.provider === selectedProvider))
      .filter((entry) => (selectedTag === 'all' ? true : entry.tags?.includes(selectedTag)))
      .sort((left, right) => {
        if (sortBy === 'name') {
          return left.name.localeCompare(right.name, 'zh-CN')
        }
        if (sortBy === 'provider') {
          return left.provider.localeCompare(right.provider, 'en-US') || left.name.localeCompare(right.name, 'zh-CN')
        }
        if (sortBy === 'popular') {
          return getPrimaryStat(right) - getPrimaryStat(left)
        }

        const recommendedDelta = Number(Boolean(right.aiRecommendedReason)) - Number(Boolean(left.aiRecommendedReason))
        if (recommendedDelta !== 0) {
          return recommendedDelta
        }
        const installableDelta = right.scopeInstallable.length - left.scopeInstallable.length
        if (installableDelta !== 0) {
          return installableDelta
        }
        return getPrimaryStat(right) - getPrimaryStat(left)
      })
  }, [marketDisplayEntries, selectedCategories, selectedProvider, selectedTag, sortBy])

  const visibleMarketEntries = useMemo(
    () => filteredMarketEntries.slice(0, visibleMarketCount),
    [filteredMarketEntries, visibleMarketCount]
  )

  const hasMoreMarketEntries = visibleMarketEntries.length < filteredMarketEntries.length

  const providerCount = useMemo(
    () => new Set(marketDisplayEntries.map((entry) => entry.provider)).size,
    [marketDisplayEntries]
  )

  const recommendationChips = useMemo(
    () => aiRecommendations.filter((item) => item.name.trim()).slice(0, 6),
    [aiRecommendations]
  )

  const recommendedDisplayEntries = useMemo(
    () =>
      marketDisplayEntries
        .filter((entry) => Boolean(entry.aiRecommendedReason))
        .sort((left, right) => getPrimaryStat(right) - getPrimaryStat(left)),
    [marketDisplayEntries]
  )

  const unresolvedRecommendationChips = useMemo(
    () =>
      recommendationChips.filter(
        (item) => !recommendedDisplayEntries.some((entry) => normalizeName(entry.name) === normalizeName(item.name))
      ),
    [recommendationChips, recommendedDisplayEntries]
  )

  const detailRows = useMemo(() => {
    if (!selectedDetail) {
      return []
    }
    if (selectedDetail.kind === 'installed') {
      return [selectedDetail.row]
    }
    return installedLookup.get(normalizeName(selectedDetail.entry.name)) || []
  }, [installedLookup, selectedDetail])

  const detailPrimaryRow = detailRows.find((row) => row.scope === 'project') || detailRows[0] || null

  const startInstallProgress = useCallback((installKey: string) => {
    const existingTimer = installProgressTimersRef.current[installKey]
    if (existingTimer) {
      window.clearInterval(existingTimer)
    }

    setInstallProgressMap((prev) => ({ ...prev, [installKey]: Math.max(prev[installKey] ?? 0, 8) }))
    installProgressTimersRef.current[installKey] = window.setInterval(() => {
      setInstallProgressMap((prev) => {
        const current = prev[installKey] ?? 8
        const next = current < 60 ? current + 7 : current < 82 ? current + 4 : current < 92 ? current + 1 : current
        if (next === current) {
          return prev
        }
        return { ...prev, [installKey]: next }
      })
    }, 420)
  }, [])

  const finishInstallProgress = useCallback((installKey: string, finalProgress?: number) => {
    const timerId = installProgressTimersRef.current[installKey]
    if (timerId) {
      window.clearInterval(timerId)
      delete installProgressTimersRef.current[installKey]
    }

    if (typeof finalProgress === 'number') {
      setInstallProgressMap((prev) => ({ ...prev, [installKey]: finalProgress }))
      window.setTimeout(() => {
        setInstallProgressMap((prev) => {
          if (!(installKey in prev)) {
            return prev
          }
          const next = { ...prev }
          delete next[installKey]
          return next
        })
      }, 600)
      return
    }

    setInstallProgressMap((prev) => {
      if (!(installKey in prev)) {
        return prev
      }
      const next = { ...prev }
      delete next[installKey]
      return next
    })
  }, [])

  const getInstallProgress = useCallback(
    (entry: SkillMarketplaceEntry, scope: SkillScope) => installProgressMap[buildInstallActionKey(entry, scope)] ?? 0,
    [installProgressMap]
  )

  const isInstallActionDisabled = useCallback(
    (entry: SkillMarketplaceEntry, scope: SkillScope) =>
      getInstallProgress(entry, scope) > 0 || isEntryInstalledInScope(entry, scope),
    [getInstallProgress]
  )

  const getInstallActionLabel = useCallback(
    (entry: SkillMarketplaceEntry, scope: SkillScope) => {
      const progress = getInstallProgress(entry, scope)
      if (progress > 0) {
        return `${Math.round(progress)}%`
      }
      if (isEntryInstalledInScope(entry, scope)) {
        return t(
          scope === 'project' ? 'projects.skills.market.installedProject' : 'projects.skills.market.installedGlobal'
        )
      }
      return t(scope === 'project' ? 'projects.skills.actions.installProject' : 'projects.skills.actions.installGlobal')
    },
    [getInstallProgress, t]
  )

  const detailKey = selectedDetail
    ? selectedDetail.kind === 'installed'
      ? buildInstalledRowKey(selectedDetail.row)
      : buildMarketEntryKey(selectedDetail.entry)
    : null

  const openSkillDetail = useCallback((detail: SkillDetailState) => {
    setSelectedDetail(detail)
  }, [])

  const closeSkillDetail = useCallback(() => {
    setSelectedDetail(null)
  }, [])

  useEffect(() => {
    if (!selectedDetail) {
      return
    }

    if (selectedDetail.kind === 'installed') {
      const matched = installedRows.find(
        (row) =>
          row.scope === selectedDetail.row.scope && row.installed.filename === selectedDetail.row.installed.filename
      )
      if (!matched) {
        setSelectedDetail(null)
        return
      }
      if (buildInstalledRowKey(matched) !== buildInstalledRowKey(selectedDetail.row)) {
        setSelectedDetail({ kind: 'installed', row: matched })
      }
      return
    }

    const matched = marketDisplayEntries.find(
      (entry) => buildMarketEntryKey(entry) === buildMarketEntryKey(selectedDetail.entry)
    )
    if (
      matched &&
      (matched.aiRecommendedReason !== selectedDetail.entry.aiRecommendedReason ||
        matched.installedScopes.join(',') !== selectedDetail.entry.installedScopes.join(','))
    ) {
      setSelectedDetail({ kind: 'market', entry: matched })
    }
  }, [installedRows, marketDisplayEntries, selectedDetail])

  useEffect(() => {
    const loadContent = async () => {
      if (!selectedDetail || !detailPrimaryRow || !id) {
        return
      }
      const targetKey = buildInstalledRowKey(detailPrimaryRow)
      if (skillContentMap[targetKey]) {
        return
      }
      try {
        const content = await ScopedSkillService.readContent({
          scope: detailPrimaryRow.scope,
          projectId: detailPrimaryRow.scope === 'project' ? id : undefined,
          filename: detailPrimaryRow.installed.filename
        })
        setSkillContentMap((prev) => ({ ...prev, [targetKey]: content }))
      } catch (error) {
        logger.warn('Failed to load skill content for detail drawer', {
          error: error instanceof Error ? error.message : String(error),
          filename: detailPrimaryRow.installed.filename,
          scope: detailPrimaryRow.scope
        })
      }
    }

    void loadContent()
  }, [detailPrimaryRow, id, selectedDetail, skillContentMap])

  const updateBinding = useCallback(
    async (row: InstalledSkillRow, patch: Partial<Pick<SkillBinding, 'enabled' | 'moduleKeys'>>) => {
      if (!id && row.scope === 'project') {
        return
      }

      try {
        await SkillBindingService.upsert({
          scope: row.scope,
          projectId: row.scope === 'project' ? id : undefined,
          filename: row.installed.filename,
          provider: row.binding?.provider ?? inferProvider(row.installed.metadata.sourcePath),
          enabled: patch.enabled ?? row.binding?.enabled ?? true,
          moduleKeys: patch.moduleKeys ?? row.binding?.moduleKeys ?? ['all']
        })
        messageApi.success(t('projects.skills.messages.bindingSaved'))
      } catch (error) {
        logger.error('Failed to update skill binding', error as Error)
        messageApi.error(t('projects.skills.messages.bindingSaveFailed'))
      }
    },
    [id, t]
  )

  const handleInstall = useCallback(
    async (entry: SkillMarketplaceEntry, scope: SkillScope) => {
      if (!id && scope === 'project') {
        return
      }
      if (!entry.sourcePath) {
        if (entry.externalUrl) {
          window.api.shell.openExternal(entry.externalUrl)
        }
        return
      }

      if (isEntryInstalledInScope(entry, scope)) {
        messageApi.info(
          t(scope === 'project' ? 'projects.skills.market.installedProject' : 'projects.skills.market.installedGlobal')
        )
        return
      }

      const installKey = buildInstallActionKey(entry, scope)
      if (installProgressTimersRef.current[installKey]) {
        return
      }

      startInstallProgress(installKey)

      try {
        const metadata = await ScopedSkillService.install({
          scope,
          projectId: scope === 'project' ? id : undefined,
          sourcePath: entry.sourcePath
        })
        setInstallProgressMap((prev) => ({ ...prev, [installKey]: Math.max(prev[installKey] ?? 0, 94) }))
        await SkillBindingService.ensureDefaultBinding({
          scope,
          projectId: scope === 'project' ? id : undefined,
          filename: metadata.filename,
          provider: entry.provider
        })
        setInstallProgressMap((prev) => ({ ...prev, [installKey]: Math.max(prev[installKey] ?? 0, 98) }))
        await refreshInstalled()
        finishInstallProgress(installKey, 100)
        messageApi.success(
          t(
            scope === 'project'
              ? 'projects.skills.messages.installProjectSuccess'
              : 'projects.skills.messages.installGlobalSuccess'
          )
        )
      } catch (error) {
        finishInstallProgress(installKey)
        logger.error('Failed to install scoped skill', error as Error)
        messageApi.error(t('projects.skills.messages.installFailed'))
      }
    },
    [finishInstallProgress, id, refreshInstalled, startInstallProgress, t]
  )

  const handleUninstall = useCallback(
    async (row: InstalledSkillRow) => {
      if (isBuiltInModuleSkill(row.installed.filename, row.installed.metadata.sourcePath)) {
        messageApi.info(t('projects.skills.messages.builtinManagedHint'))
        return
      }

      try {
        await ScopedSkillService.uninstall({
          scope: row.scope,
          projectId: row.scope === 'project' ? id : undefined,
          filename: row.installed.filename
        })
        await SkillBindingService.remove(row.scope, row.installed.filename, row.scope === 'project' ? id : undefined)
        await refreshInstalled()
        messageApi.success(t('projects.skills.messages.uninstallSuccess'))
        if (
          selectedDetail?.kind === 'installed' &&
          buildInstalledRowKey(selectedDetail.row) === buildInstalledRowKey(row)
        ) {
          closeSkillDetail()
        }
      } catch (error) {
        logger.error('Failed to uninstall scoped skill', error as Error)
        messageApi.error(t('projects.skills.messages.uninstallFailed'))
      }

      // 兜底：派发右侧 AI 助手把磁盘上的技能文件夹真正删干净。AI 安装的技能常带版本号/嵌套目录/_shared，
      // 确定性卸载可能因路径对不上（ENOENT）没删到，导致"卸载后刷新又出现"。
      const skillName = row.installed.metadata.name || row.installed.filename
      const visible = `请帮我把这个 Skill 从磁盘彻底删除：${skillName}`
      const internal = [
        '用户在 Skills 中心卸载了一个技能。确定性卸载可能因为目录结构（版本号/嵌套/_shared）没删干净，请你把它的文件夹从磁盘上彻底删除：',
        `- 技能名：${skillName}（文件夹名/标识通常含 "${row.installed.filename}"，作用域：${row.scope === 'project' ? '项目级' : '全局'}）`,
        row.scope === 'project'
          ? '- 在 `<当前工作目录>/.claude/skills/` 下递归找到包含该技能 SKILL.md 的文件夹，整目录删除；'
          : '- 在全局技能目录（用户主目录下的 .claude/skills，或 EasyIdea 的全局技能目录）下递归找到该技能文件夹，整目录删除；',
        '- 如果它依赖的 _shared 目录已无其它技能引用，可一并清理；务必不要误删其它技能；',
        '- 删完告诉我，并提示去 Skills 中心点刷新。',
        '遵守 OpenCode Only。'
      ].join('\n')
      queueInternalTask(visible, internal, { selectedSkills: [BUILTIN_SKILL_INSTALLER_SKILL] })
    },
    [closeSkillDetail, id, messageApi, queueInternalTask, refreshInstalled, selectedDetail, t]
  )

  const handleReinstall = useCallback(
    async (row: InstalledSkillRow) => {
      if (isBuiltInModuleSkill(row.installed.filename, row.installed.metadata.sourcePath)) {
        messageApi.info(t('projects.skills.messages.builtinManagedHint'))
        return
      }

      const sourcePath = row.installed.metadata.sourcePath
      if (!sourcePath?.startsWith('marketplace:skill:')) {
        messageApi.info(t('projects.skills.messages.localReinstallHint'))
        return
      }
      await handleInstall(
        {
          provider: inferProvider(sourcePath),
          scopeInstallable: [row.scope],
          sourcePath,
          name: row.installed.metadata.name || row.installed.filename,
          description: row.installed.metadata.description,
          version: row.installed.metadata.version,
          author: row.installed.metadata.author,
          tags: row.installed.metadata.tags,
          category: row.installed.metadata.category,
          externalUrl: undefined
        },
        row.scope
      )
    },
    [handleInstall, messageApi, t]
  )

  const handleRecommendationChipSearch = useCallback(
    async (recommendationName: string) => {
      setSelectedCategories([])
      setMarketQuery(recommendationName)
      await searchMarketplace(recommendationName)
    },
    [searchMarketplace]
  )

  // 市场安装改为派发右侧 AI 助手用"Skill 安装器"整目录安装：复杂技能（含 references/scripts/_shared）
  // 才能被正确安装，而不是只靠 ScopedSkillService 把单个 SKILL.md 拉下来。
  const handleInstallViaAssistant = useCallback(
    (entry: SkillMarketplaceEntry, scope: SkillScope) => {
      const sourceMatch = entry.sourcePath?.match(/^marketplace:skill:([^/]+)\/([^/]+)\/(.+)$/)
      const sourceUrl =
        entry.externalUrl || (sourceMatch ? `https://github.com/${sourceMatch[1]}/${sourceMatch[2]}` : '')
      const onlySkillName = sourceMatch?.[3]
      const visible = `请帮我安装这个 Skill：${entry.name}`
      const internal = [
        '用户在 Skills 市场点击了安装。请用已加载的内置"Skill 安装器"把它整目录安装好（连同 references/static/scripts/assets/manifest 与 _shared，不要只复制 SKILL.md）。',
        `- 技能名：${entry.name}`,
        sourceUrl ? `- 来源仓库：${sourceUrl}` : entry.sourcePath ? `- 来源标识：${entry.sourcePath}` : '',
        onlySkillName ? `- 只安装该仓库里的这个技能：${onlySkillName}（如它依赖 _shared 也一并安装）` : '',
        scope === 'global'
          ? '- 用户希望全局可用：若你能定位全局技能目录就装到全局，否则装到 `<当前工作目录>/.claude/skills/` 并说明。'
          : '- 安装到 `<当前工作目录>/.claude/skills/`（项目级）。',
        '- 找不到可访问的来源时，先把仓库地址确认清楚再装，不要臆造路径。',
        '安装完成后列出已安装的技能名，并提示用户在 Skills 中心点刷新。',
        '遵守 OpenCode Only。'
      ]
        .filter(Boolean)
        .join('\n')
      queueInternalTask(visible, internal, { selectedSkills: [BUILTIN_SKILL_INSTALLER_SKILL] })
    },
    [queueInternalTask]
  )

  // 智能推荐改为派发右侧通用 AI 助手处理（与"从 GitHub 安装/用 skill-creator 创建"一致），
  // 由 AI 用其 MCP/检索工具去找+推荐+按需安装，全过程在右侧会话里可见（工具回显）。
  const handleRecommend = useCallback(() => {
    const installedNames = [...projectInstalled, ...globalInstalled]
      .map((skill) => skill.metadata.name || skill.filename)
      .slice(0, 40)
    const visible = '请帮我推荐适合当前项目的 Skills。'
    const internal = [
      '用户在 Skills 中心点击了"智能推荐 Skills"。你的任务只有一个：为这个项目找并推荐合适的 Agent Skills。项目信息我已经在下面直接给你了。',
      '【重要·不要切换页面】严禁调用任何会打开项目、切换模块或跳转页面的工具（例如 project_open / idea_get_maps / *_get_items 这类 EasyIdea Domain 读取工具）——它们会把界面跳走，影响用户。本任务不需要读项目内部数据，仅基于下面给的信息即可。',
      '当前项目信息：',
      project?.name ? `- 项目：${project.name}` : '',
      project?.description
        ? `- 项目简介：${project.description}`
        : '- （项目暂无简介，按通用科研写作/编程场景推荐即可）',
      installedNames.length ? `- 已安装技能：${installedNames.join('、')}` : '- 当前几乎没有已安装技能。',
      '推荐要求：',
      '- 用联网检索工具（如 fetch / web / GitHub）去找**真实存在、可安装**的 Agent Skills（如各类 nature-skills、社区 skills 仓库），不要臆造不存在的技能，也不要只凭记忆编仓库地址——给出的 GitHub 链接要可访问；',
      '- 每条推荐给出：技能名、解决什么问题、适合哪个模块、可安装来源（可访问的 GitHub 链接）、是否建议现在安装；',
      '- 如果用户确认安装，用内置"Skill 安装器"从该 GitHub 仓库整目录安装到 `<当前工作目录>/.claude/skills/`（连同 references/static/scripts/_shared）；需要定制时用 skill-creator 现做一个；',
      '- 最后给一个简短的"建议先装哪几个"清单。',
      '遵守 OpenCode Only。'
    ]
      .filter(Boolean)
      .join('\n')
    queueInternalTask(visible, internal, { selectedSkills: [BUILTIN_SKILL_INSTALLER_SKILL] })
  }, [globalInstalled, project?.description, project?.name, projectInstalled, queueInternalTask])

  const handleTranslate = useCallback(async () => {
    if (!selectedDetail || !detailKey) {
      return
    }

    setTranslatingKey(detailKey)
    try {
      const title =
        selectedDetail.kind === 'installed'
          ? selectedDetail.row.installed.metadata.name || selectedDetail.row.installed.filename
          : selectedDetail.entry.name
      const description =
        selectedDetail.kind === 'installed'
          ? selectedDetail.row.installed.metadata.description
          : selectedDetail.entry.description
      const installedContent = detailPrimaryRow ? skillContentMap[buildInstalledRowKey(detailPrimaryRow)] : undefined
      const translated = await SkillAiService.translateSkill({
        projectId: id,
        projectName: project?.name,
        projectDescription: project?.description,
        userLanguage,
        title,
        description,
        content: installedContent
      })
      setTranslatedMap((prev) => ({ ...prev, [detailKey]: translated }))
      messageApi.success(t('projects.skills.messages.translateSuccess'))
    } catch (error) {
      logger.error('Failed to translate skill', error as Error)
      messageApi.error(t('projects.skills.messages.translateFailed'))
    } finally {
      setTranslatingKey(null)
    }
  }, [
    detailKey,
    detailPrimaryRow,
    id,
    project?.description,
    project?.name,
    selectedDetail,
    skillContentMap,
    t,
    userLanguage
  ])

  // 用 skill-creator 创建/改进 Skill：派发右侧 AI 助手，强制加载内置 skill-creator 技能。
  const handleUseSkillCreator = useCallback(() => {
    const visible = '我想用 skill-creator 创建/改进一个 Skill。'
    const internal = [
      '用户在 Skills 中心点击了"用 skill-creator 创建"。请使用已加载的内置 skill-creator 技能，按"澄清意图→起草→（可选）评测→迭代"的流程帮用户创建或改进一个 Skill。',
      '先用一两个简短问题澄清：这个 Skill 要让 AI 做什么、什么时候触发、期望输出格式；然后起草 SKILL.md。',
      '产出的 Skill 请安装到当前项目技能目录 `<当前工作目录>/.claude/skills/<技能名>/`（含 SKILL.md 与必要附属文件），完成后提示用户去 Skills 中心点刷新。',
      '遵守 OpenCode Only。'
    ].join('\n')
    setCreateOpen(false)
    queueInternalTask(visible, internal, { selectedSkills: [BUILTIN_SKILL_CREATOR_SKILL] })
  }, [queueInternalTask])

  // 从 GitHub 安装：派发右侧 AI 助手，强制加载内置"Skill 安装器"技能。
  const handleInstallFromGithub = useCallback(() => {
    const url = githubUrl.trim()
    if (!url || !/(^https?:\/\/)|(^git@)/i.test(url)) {
      messageApi.warning('请填写有效的 GitHub 仓库 URL')
      return
    }
    const visible = `请从这个 GitHub 仓库安装技能：${url}`
    const internal = [
      `用户要从 GitHub 安装技能，仓库地址：${url}`,
      '请使用已加载的内置"Skill 安装器"技能完成安装：clone 仓库 → 找出所有含 SKILL.md 的技能文件夹 → 把整个文件夹（连同 references/static/scripts/assets/manifest 与 _shared）复制到 `<当前工作目录>/.claude/skills/` → 校验并清理临时目录。',
      '不要只复制 SKILL.md。安装完成后列出已安装的技能名，并提示用户在 Skills 中心点刷新。',
      '遵守 OpenCode Only。'
    ].join('\n')
    setImportOpen(false)
    setGithubUrl('')
    queueInternalTask(visible, internal, { selectedSkills: [BUILTIN_SKILL_INSTALLER_SKILL] })
  }, [githubUrl, messageApi, queueInternalTask])

  // 上传 SKILL.md：确定性安装（不走 AI），解析 frontmatter 后落到技能目录。
  const handleUploadSkillFile = useCallback(
    async (file: File) => {
      if (!file) {
        return
      }
      setImportLoading(true)
      try {
        const content = await file.text()
        const hasFrontmatter = /^\s*---[\s\S]*?---/.test(content)
        if (!hasFrontmatter && !/^#\s/m.test(content)) {
          messageApi.warning('该文件看起来不是一个 SKILL.md（缺少 frontmatter 或标题）')
          return
        }
        const fmNameMatch = content.match(/^\s*---[\s\S]*?\bname\s*:\s*["']?([^"'\n]+)["']?[\s\S]*?---/)
        const fmDescMatch = content.match(/^\s*---[\s\S]*?\bdescription\s*:\s*["']?([^"'\n]+)["']?[\s\S]*?---/)
        const baseName = file.name.replace(/\.(md|markdown|txt)$/i, '').trim() || 'custom-skill'
        const filename =
          (fmNameMatch?.[1]?.trim() || baseName)
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'custom-skill'
        const name = fmNameMatch?.[1]?.trim() || baseName
        const description = fmDescMatch?.[1]?.trim() || ''
        const scope: SkillScope = id ? 'project' : 'global'
        const metadata = await ScopedSkillService.createLocal({
          scope,
          projectId: scope === 'project' ? id : undefined,
          filename,
          name,
          description,
          content,
          sourcePath: `local:skill:${filename}`
        })
        await SkillBindingService.upsert({
          scope,
          projectId: scope === 'project' ? id : undefined,
          filename: metadata.filename,
          provider: 'local',
          enabled: true,
          moduleKeys: ['all']
        })
        await refreshInstalled()
        setImportOpen(false)
        messageApi.success(`已安装技能：${name}`)
      } catch (error) {
        logger.error('Failed to install uploaded skill', error as Error)
        messageApi.error('安装上传的技能失败')
      } finally {
        setImportLoading(false)
      }
    },
    [id, messageApi, refreshInstalled]
  )

  const handleGenerateDraft = useCallback(async () => {
    if (!draftGoal.trim()) {
      messageApi.warning(t('projects.skills.messages.goalRequired'))
      return
    }

    setDraftResult(null)
    setDraftPreviewText('')
    setDraftPreviewStage('drafting')
    setDraftLoading(true)
    try {
      const draft = await SkillAiService.generateSkillDraft({
        projectId: id,
        projectName: project?.name,
        projectDescription: project?.description,
        userLanguage,
        name: draftName,
        goal: draftGoal,
        moduleKeys: draftModules,
        extraNotes: draftNotes,
        onStreamingPreview: setDraftPreviewText,
        onStageChange: setDraftPreviewStage
      })
      setDraftResult(draft)
      setDraftPreviewStage('idle')
      messageApi.success(t('projects.skills.messages.draftSuccess'))
    } catch (error) {
      logger.error('Failed to generate skill draft', error as Error)
      setDraftPreviewStage('idle')
      messageApi.error(t('projects.skills.messages.draftFailed'))
    } finally {
      setDraftLoading(false)
    }
  }, [draftGoal, draftModules, draftName, draftNotes, id, project?.description, project?.name, t, userLanguage])

  const handleCreateSkill = useCallback(async () => {
    if (!id || !draftResult) {
      return
    }

    setCreateLoading(true)
    try {
      const content = buildSkillMarkdown(draftResult)
      const metadata = await ScopedSkillService.createLocal({
        scope: 'project',
        projectId: id,
        filename: draftResult.filename,
        name: draftResult.name,
        description: draftResult.description,
        content,
        sourcePath: `local:skill:${draftResult.filename}`
      })
      await SkillBindingService.upsert({
        scope: 'project',
        projectId: id,
        filename: metadata.filename,
        provider: 'local',
        enabled: true,
        moduleKeys: draftModules.length > 0 ? draftModules : ['all']
      })
      setSkillContentMap((prev) => ({
        ...prev,
        [buildInstalledRowKey({
          scope: 'project',
          installed: { filename: metadata.filename, type: 'skill', metadata },
          binding: undefined
        })]: content
      }))
      await refreshInstalled()
      openSkillDetail({
        kind: 'installed',
        row: {
          scope: 'project',
          installed: { filename: metadata.filename, type: 'skill', metadata },
          binding: undefined
        }
      })
      setCreateOpen(false)
      setDraftName('')
      setDraftGoal('')
      setDraftNotes('')
      setDraftModules(['all'])
      setDraftResult(null)
      setDraftPreviewText('')
      setDraftPreviewStage('idle')
      messageApi.success(t('projects.skills.messages.createSuccess'))
    } catch (error) {
      logger.error('Failed to create local project skill', error as Error)
      messageApi.error(t('projects.skills.messages.createFailed'))
    } finally {
      setCreateLoading(false)
    }
  }, [draftModules, draftResult, id, openSkillDetail, refreshInstalled, t])

  const renderBindingEditor = (row: InstalledSkillRow) => {
    const isBuiltIn = isBuiltInModuleSkill(row.installed.filename, row.installed.metadata.sourcePath)
    return (
      <BindingEditor>
        <BindingTopRow>
          <Space size={8} wrap>
            <ScopePill $scope={row.scope}>
              {row.scope === 'project'
                ? t('projects.skills.detail.projectScope')
                : t('projects.skills.detail.globalScope')}
            </ScopePill>
            <Typography.Text strong>{row.installed.metadata.name || row.installed.filename}</Typography.Text>
          </Space>
          <Switch
            checked={row.binding?.enabled ?? true}
            checkedChildren={t('projects.skills.toggle.on')}
            unCheckedChildren={t('projects.skills.toggle.off')}
            onChange={(checked) => void updateBinding(row, { enabled: checked })}
          />
        </BindingTopRow>
        <Tooltip title={isBuiltIn ? t('projects.skills.messages.builtinManagedHint') : undefined}>
          <Checkbox.Group
            options={moduleOptions}
            disabled={isBuiltIn}
            value={row.binding?.moduleKeys ?? ['all']}
            onChange={(values) => {
              if (isBuiltIn) {
                return
              }
              const prev = row.binding?.moduleKeys ?? ['all']
              const next = values.filter(
                (value): value is ProjectModuleKey => typeof value === 'string' && isProjectModuleKey(value)
              )
              // "全部模块"(all) 与具体模块互斥：否则 ['all','idea'] 会被归一化回 ['all']，导致勾选无效。
              let resolved: ProjectModuleKey[]
              if (next.includes('all') && next.length > 1) {
                resolved = prev.includes('all') ? next.filter((key) => key !== 'all') : ['all']
              } else {
                resolved = next
              }
              void updateBinding(row, { moduleKeys: resolved.length ? resolved : ['all'] })
            }}
          />
        </Tooltip>
      </BindingEditor>
    )
  }

  const renderInstalledSkillActionButtons = (row: InstalledSkillRow, size?: 'large' | 'middle' | 'small') => {
    const isBuiltIn = isBuiltInModuleSkill(row.installed.filename, row.installed.metadata.sourcePath)
    const tooltipTitle = isBuiltIn ? t('projects.skills.messages.builtinManagedHint') : undefined
    const reinstallButton = (
      <Button size={size} disabled={isBuiltIn} onClick={() => void handleReinstall(row)}>
        {t('projects.skills.actions.reinstall')}
      </Button>
    )
    const uninstallButton = (
      <Popconfirm
        title="卸载这个 Skill？"
        description="将从磁盘删除该技能文件夹，并交给右侧 AI 助手彻底清理。"
        okText="卸载"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        disabled={isBuiltIn}
        onConfirm={() => void handleUninstall(row)}>
        <Button size={size} danger disabled={isBuiltIn}>
          {t('projects.skills.actions.uninstall')}
        </Button>
      </Popconfirm>
    )

    if (!isBuiltIn) {
      return (
        <>
          {reinstallButton}
          {uninstallButton}
        </>
      )
    }

    return (
      <>
        <Tooltip title={tooltipTitle}>
          <span>{reinstallButton}</span>
        </Tooltip>
        <Tooltip title={tooltipTitle}>
          <span>{uninstallButton}</span>
        </Tooltip>
      </>
    )
  }

  const renderMarketCard = (entry: MarketDisplayEntry, keySuffix = '') => {
    const metrics = getMarketMetrics(entry)
    const projectInstallProgress = getInstallProgress(entry, 'project')
    const globalInstallProgress = getInstallProgress(entry, 'global')
    const openDetail = () => openSkillDetail({ kind: 'market', entry })

    return (
      <MarketCard
        key={buildMarketEntryKey(entry) + keySuffix}
        role="button"
        tabIndex={0}
        onClick={openDetail}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openDetail()
          }
        }}>
        <CardSticker $recommended={Boolean(entry.aiRecommendedReason)}>
          {entry.aiRecommendedReason
            ? t('projects.skills.market.badges.aiPick')
            : entry.scopeInstallable.length > 0
              ? t('projects.skills.market.badges.install')
              : t('projects.skills.market.badges.discover')}
        </CardSticker>
        <CardTitle>{entry.name}</CardTitle>
        <CardDescription>{entry.description || t('projects.skills.descriptionFallback')}</CardDescription>
        <CardMetaRow>
          <Tag bordered={false}>{entry.provider}</Tag>
          {entry.category ? <Tag bordered={false}>{entry.category}</Tag> : null}
          {entry.installedScopes.includes('project') ? (
            <Tag color="green">{t('projects.skills.market.installedProject')}</Tag>
          ) : null}
          {entry.installedScopes.includes('global') ? (
            <Tag color="purple">{t('projects.skills.market.installedGlobal')}</Tag>
          ) : null}
        </CardMetaRow>
        {metrics.length > 0 ? (
          <CardStatsRow>
            {metrics.map((metric) => (
              <StatPill key={`${entry.name}:${metric.key}`}>
                {t(`projects.skills.stats.${metric.key}`)} {formatMarketMetric(metric.value)}
              </StatPill>
            ))}
          </CardStatsRow>
        ) : null}
        <TagWrap>
          {(entry.tags || []).slice(0, 5).map((tag) => (
            <Tag key={entry.name + ':' + tag}>{tag}</Tag>
          ))}
        </TagWrap>
        {entry.aiRecommendedReason ? (
          <RecommendationReason>
            {t('projects.skills.detail.aiReason')} {entry.aiRecommendedReason}
          </RecommendationReason>
        ) : null}
        <CardActionRow onClick={(event) => event.stopPropagation()}>
          {entry.scopeInstallable.includes('project') ? (
            <Button
              size="small"
              type="primary"
              loading={projectInstallProgress > 0 && projectInstallProgress < 100}
              disabled={isInstallActionDisabled(entry, 'project')}
              onClick={() => handleInstallViaAssistant(entry, 'project')}>
              {getInstallActionLabel(entry, 'project')}
            </Button>
          ) : null}
          {entry.scopeInstallable.includes('global') ? (
            <Button
              size="small"
              loading={globalInstallProgress > 0 && globalInstallProgress < 100}
              disabled={isInstallActionDisabled(entry, 'global')}
              onClick={() => handleInstallViaAssistant(entry, 'global')}>
              {getInstallActionLabel(entry, 'global')}
            </Button>
          ) : null}
          <Tooltip title={t('projects.skills.market.detailsTooltip')}>
            <Button size="small" onClick={() => openSkillDetail({ kind: 'market', entry })}>
              {t('projects.skills.actions.details')}
            </Button>
          </Tooltip>
        </CardActionRow>
      </MarketCard>
    )
  }

  const assistantHeaderExtra = chatLoading ? (
    <Space size={8}>
      <Tag color={assistantStatus === 'tooling' ? 'gold' : 'blue'}>
        {assistantStatus === 'tooling'
          ? t('projects.skills.assistant.status.tooling', 'Calling tools')
          : t('projects.skills.assistant.status.streaming', 'Streaming')}
      </Tag>
      <Tag color="processing">{formatElapsedTime(chatElapsedSeconds)}</Tag>
    </Space>
  ) : null

  const assistantPanel = (
    <AssistantColumn $collapsed={assistantCollapsed}>
      <AssistantPanel $collapsed={assistantCollapsed}>
        {!assistantCollapsed && (
          <>
            <PanelHeader>
              <PanelTitle>
                <RobotOutlined /> {t('projects.skills.assistant.title')}
              </PanelTitle>
              <Tag color="cyan">{t('projects.skills.assistant.mode')}</Tag>
            </PanelHeader>
            <AssistantTips>
              <span>{t('projects.skills.assistant.description')}</span>
            </AssistantTips>
          </>
        )}
        <AssistantBody $collapsed={assistantCollapsed}>
          {id ? (
            <ModuleChatPanel
              ref={chatPanelRef}
              projectId={id}
              moduleType="skills"
              collapsed={assistantCollapsed}
              onCollapsedChange={setAssistantCollapsed}
              extraHeaderRight={assistantHeaderExtra}
              onBusyChange={(busy) => {
                setChatLoading(busy)
                setAssistantStatus(busy ? 'streaming' : 'idle')
              }}
            />
          ) : null}
        </AssistantBody>
      </AssistantPanel>
    </AssistantColumn>
  )

  return (
    <PageContainer ref={pageContainerRef}>
      <SkillsModalTheme />
      {messageContextHolder}
      <HeroPanel>
        <HeroBadge>
          {isDetailRoute && selectedDetail ? t('projects.skills.detail.heroBadge') : t('projects.skills.hero.badge')}
        </HeroBadge>
        <HeroTitleRow>
          <div>
            <Typography.Title level={2} style={{ margin: 0 }}>
              {isDetailRoute && selectedDetail
                ? selectedDetail.kind === 'installed'
                  ? selectedDetail.row.installed.metadata.name || selectedDetail.row.installed.filename
                  : selectedDetail.entry.name
                : t('projects.skills.hero.title')}
            </Typography.Title>
            <Typography.Paragraph style={{ marginBottom: 0 }}>
              {isDetailRoute && selectedDetail
                ? selectedDetail.kind === 'installed'
                  ? selectedDetail.row.installed.metadata.description || t('projects.skills.descriptionFallback')
                  : selectedDetail.entry.description || t('projects.skills.descriptionFallback')
                : t('projects.skills.hero.description')}
            </Typography.Paragraph>
          </div>
          <HeroStats>
            {isDetailRoute && selectedDetail ? (
              <>
                <StatBubble>
                  <strong>
                    {selectedDetail.kind === 'installed'
                      ? inferProvider(selectedDetail.row.installed.metadata.sourcePath)
                      : selectedDetail.entry.provider}
                  </strong>
                  <span>{t('projects.skills.detail.heroStats.provider')}</span>
                </StatBubble>
                <StatBubble>
                  <strong>
                    {
                      (
                        (selectedDetail.kind === 'installed'
                          ? selectedDetail.row.installed.metadata.tags
                          : selectedDetail.entry.tags) || []
                      ).length
                    }
                  </strong>
                  <span>{t('projects.skills.detail.heroStats.tags')}</span>
                </StatBubble>
                <StatBubble>
                  <strong>{detailRows.length}</strong>
                  <span>{t('projects.skills.detail.heroStats.installed')}</span>
                </StatBubble>
              </>
            ) : (
              <>
                <StatBubble>
                  <strong>{installedRows.length}</strong>
                  <span>{t('projects.skills.hero.stats.installed')}</span>
                </StatBubble>
                <StatBubble>
                  <strong>{providerCount}</strong>
                  <span>{t('projects.skills.hero.stats.sources')}</span>
                </StatBubble>
                <StatBubble>
                  <strong>{recommendationChips.length}</strong>
                  <span>{t('projects.skills.hero.stats.recommended')}</span>
                </StatBubble>
              </>
            )}
          </HeroStats>
        </HeroTitleRow>
        <HeroActionRow>
          {isDetailRoute && selectedDetail ? (
            <Button icon={<ArrowLeftOutlined />} onClick={() => closeSkillDetail()}>
              {t('projects.skills.actions.back')}
            </Button>
          ) : (
            <>
              <Button icon={<ReloadOutlined />} onClick={() => void refreshInstalled()} loading={installedLoading}>
                {t('projects.skills.actions.refreshState')}
              </Button>
              <Button
                icon={<FireOutlined />}
                type="primary"
                loading={recommending}
                onClick={() => void handleRecommend()}>
                {t('projects.skills.actions.recommend')}
              </Button>
              <Button icon={<PlusOutlined />} onClick={() => setImportOpen(true)}>
                从 GitHub / 上传文件安装 Skills
              </Button>
              <Button icon={<RobotOutlined />} onClick={() => setCreateOpen(true)}>
                {t('projects.skills.actions.create')}
              </Button>
            </>
          )}
        </HeroActionRow>
      </HeroPanel>

      {isDetailRoute && selectedDetail ? (
        <WorkspaceGrid $assistantCollapsed={assistantCollapsed}>
          <MainColumn>
            <DetailWorkspace>
              <DetailMainColumn>
                <ComicPanel>
                  <PanelHeader>
                    <PanelTitle>
                      <CompassOutlined /> {t('projects.skills.detail.overviewTitle')}
                    </PanelTitle>
                    <Space wrap>
                      {selectedDetail.kind === 'installed' ? (
                        <ScopePill $scope={selectedDetail.row.scope}>
                          {selectedDetail.row.scope === 'project'
                            ? t('projects.skills.detail.projectScope')
                            : t('projects.skills.detail.globalScope')}
                        </ScopePill>
                      ) : null}
                      {selectedDetail.kind === 'market' && selectedDetail.entry.category ? (
                        <Tag>{selectedDetail.entry.category}</Tag>
                      ) : null}
                      {selectedDetail.kind === 'market' && selectedDetail.entry.aiRecommendedReason ? (
                        <Tag color="magenta">{t('projects.skills.market.badges.aiPick')}</Tag>
                      ) : null}
                      {detailRows.map((row) => (
                        <Tag
                          key={buildInstalledRowKey(row) + ':detail'}
                          color={row.scope === 'project' ? 'green' : 'purple'}>
                          {row.scope === 'project'
                            ? t('projects.skills.detail.installedProject')
                            : t('projects.skills.detail.installedGlobal')}
                        </Tag>
                      ))}
                    </Space>
                  </PanelHeader>
                  {selectedDetail.kind === 'market' && selectedDetail.entry.aiRecommendedReason ? (
                    <RecommendationReason>
                      {t('projects.skills.detail.aiReason')} {selectedDetail.entry.aiRecommendedReason}
                    </RecommendationReason>
                  ) : null}
                  <Typography.Paragraph style={{ marginBottom: 0 }}>
                    {selectedDetail.kind === 'installed'
                      ? selectedDetail.row.installed.metadata.description || t('projects.skills.descriptionFallback')
                      : selectedDetail.entry.description || t('projects.skills.descriptionFallback')}
                  </Typography.Paragraph>
                </ComicPanel>

                {detailRows.length > 0 ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.bindingsTitle')}</SectionHeading>
                    <BindingList>
                      {detailRows.map((row) => (
                        <BindingCard key={buildInstalledRowKey(row) + ':page-binding'}>
                          {renderBindingEditor(row)}
                        </BindingCard>
                      ))}
                    </BindingList>
                  </ComicPanel>
                ) : null}

                {detailKey && translatedMap[detailKey] ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.translationTitle')}</SectionHeading>
                    <TranslationBox>
                      <ReactMarkdown>{translatedMap[detailKey]}</ReactMarkdown>
                    </TranslationBox>
                  </ComicPanel>
                ) : null}

                {detailPrimaryRow ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.previewTitle')}</SectionHeading>
                    <PreviewBox>
                      {skillContentMap[buildInstalledRowKey(detailPrimaryRow)] ? (
                        <ReactMarkdown>{skillContentMap[buildInstalledRowKey(detailPrimaryRow)]}</ReactMarkdown>
                      ) : (
                        <Empty description={t('projects.skills.detail.emptyPreview')} />
                      )}
                    </PreviewBox>
                  </ComicPanel>
                ) : null}
              </DetailMainColumn>

              <DetailSidebarColumn>
                <ComicPanel>
                  <SectionHeading>{t('projects.skills.detail.actionsTitle')}</SectionHeading>
                  <DetailActionStack>
                    {selectedDetail.kind === 'market' && selectedDetail.entry.scopeInstallable.includes('project') ? (
                      <Button type="primary" onClick={() => handleInstallViaAssistant(selectedDetail.entry, 'project')}>
                        {t('projects.skills.actions.installProject')}
                      </Button>
                    ) : null}
                    {selectedDetail.kind === 'market' && selectedDetail.entry.scopeInstallable.includes('global') ? (
                      <Button onClick={() => handleInstallViaAssistant(selectedDetail.entry, 'global')}>
                        {t('projects.skills.actions.installGlobal')}
                      </Button>
                    ) : null}
                    {selectedDetail.kind === 'installed' ? renderInstalledSkillActionButtons(selectedDetail.row) : null}
                    <Button
                      icon={<TranslationOutlined />}
                      loading={translatingKey === detailKey}
                      onClick={() => void handleTranslate()}>
                      {t('projects.skills.actions.translate')}
                    </Button>
                    {(selectedDetail.kind === 'market' ? selectedDetail.entry.externalUrl : undefined) ? (
                      <Button
                        icon={<LinkOutlined />}
                        onClick={() =>
                          selectedDetail.kind === 'market' &&
                          window.api.shell.openExternal(selectedDetail.entry.externalUrl!)
                        }>
                        {t('projects.skills.actions.openExternal')}
                      </Button>
                    ) : null}
                  </DetailActionStack>
                </ComicPanel>

                <ComicPanel>
                  <SectionHeading>{t('projects.skills.detail.tagsTitle')}</SectionHeading>
                  <TagWrap>
                    {(
                      (selectedDetail.kind === 'installed'
                        ? selectedDetail.row.installed.metadata.tags
                        : selectedDetail.entry.tags) || []
                    )
                      .slice(0, 12)
                      .map((tag) => (
                        <Tag key={(detailKey || 'detail') + ':' + tag}>{tag}</Tag>
                      ))}
                    {selectedDetail.kind === 'market' && selectedDetail.entry.stats?.stars ? (
                      <Tag>
                        {t('projects.skills.stats.stars')} {selectedDetail.entry.stats.stars}
                      </Tag>
                    ) : null}
                    {selectedDetail.kind === 'market' && selectedDetail.entry.stats?.installs ? (
                      <Tag>
                        {t('projects.skills.stats.installs')} {selectedDetail.entry.stats.installs}
                      </Tag>
                    ) : null}
                    {selectedDetail.kind === 'market' && selectedDetail.entry.stats?.downloads ? (
                      <Tag>
                        {t('projects.skills.stats.downloads')} {selectedDetail.entry.stats.downloads}
                      </Tag>
                    ) : null}
                  </TagWrap>
                </ComicPanel>
              </DetailSidebarColumn>
            </DetailWorkspace>
          </MainColumn>
          {assistantPanel}
        </WorkspaceGrid>
      ) : (
        <WorkspaceGrid $assistantCollapsed={assistantCollapsed}>
          <MainColumn>
            <TopPanels>
              <ComicPanel data-tour="skills-installed">
                <PanelHeader>
                  <PanelTitle>
                    <CompassOutlined /> {t('projects.skills.panels.installed')}
                  </PanelTitle>
                  <Tag color="purple">{t('projects.skills.hints.projectFirstScope')}</Tag>
                </PanelHeader>
                <Spin spinning={installedLoading}>
                  {installedRows.length === 0 ? (
                    <Empty description={t('projects.skills.empty.installed')}>
                      <Button type="primary" icon={<PlusOutlined />} onClick={() => setImportOpen(true)}>
                        从 GitHub / 上传文件安装 Skills
                      </Button>
                    </Empty>
                  ) : (
                    <PanelScrollArea $maxHeight={TOP_PANEL_SCROLL_HEIGHT}>
                      <InstalledGrid>
                        {installedRows.map((row) => (
                          <InstalledCard
                            key={buildInstalledRowKey(row)}
                            role="button"
                            tabIndex={0}
                            onClick={() => openSkillDetail({ kind: 'installed', row })}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault()
                                openSkillDetail({ kind: 'installed', row })
                              }
                            }}>
                            <CardSticker>
                              {row.scope === 'project'
                                ? t('projects.skills.badges.project')
                                : t('projects.skills.badges.global')}
                            </CardSticker>
                            <CardTitle>{row.installed.metadata.name || row.installed.filename}</CardTitle>
                            <CardDescription>
                              {row.installed.metadata.description || t('projects.skills.descriptionFallback')}
                            </CardDescription>
                            <CardMetaRow>
                              {isBuiltInModuleSkill(row.installed.filename, row.installed.metadata.sourcePath) ? (
                                <Tag color="gold">{t('projects.skills.badges.builtin', '内置')}</Tag>
                              ) : null}
                              <Tag bordered={false}>{inferProvider(row.installed.metadata.sourcePath)}</Tag>
                              {row.installed.metadata.version ? (
                                <Tag bordered={false}>v{row.installed.metadata.version}</Tag>
                              ) : null}
                              {(row.binding?.enabled ?? true) ? (
                                <Tag color="green">{t('projects.skills.status.enabled')}</Tag>
                              ) : (
                                <Tag color="default">{t('projects.skills.status.disabled')}</Tag>
                              )}
                            </CardMetaRow>
                            <CardActionRow onClick={(event) => event.stopPropagation()}>
                              {renderInstalledSkillActionButtons(row, 'small')}
                            </CardActionRow>
                          </InstalledCard>
                        ))}
                      </InstalledGrid>
                    </PanelScrollArea>
                  )}
                </Spin>
              </ComicPanel>

              <ComicPanel>
                <PanelHeader>
                  <PanelTitle>
                    <GlobalOutlined /> {t('projects.skills.bindings')}
                  </PanelTitle>
                  <Tag color="gold">{t('projects.skills.hints.selectedSkillsWin')}</Tag>
                </PanelHeader>
                {installedRows.length === 0 ? (
                  <Empty description={t('projects.skills.empty.bindings')} />
                ) : (
                  <PanelScrollArea $maxHeight={TOP_PANEL_SCROLL_HEIGHT}>
                    <BindingList>
                      {installedRows.map((row) => (
                        <BindingCard key={buildInstalledRowKey(row) + ':binding'}>
                          {renderBindingEditor(row)}
                        </BindingCard>
                      ))}
                    </BindingList>
                  </PanelScrollArea>
                )}
              </ComicPanel>
            </TopPanels>

            <ComicPanel>
              <PanelHeader>
                <PanelTitle data-tour="skills-market">
                  <SearchOutlined /> {t('projects.skills.marketplace')}
                </PanelTitle>
                <Space wrap>
                  <Tag color="blue">{t('projects.skills.filters.badges.filters')}</Tag>
                </Space>
              </PanelHeader>

              <FilterBar>
                <Input.Search
                  allowClear
                  enterButton={t('projects.skills.actions.search')}
                  placeholder={t('projects.skills.filters.searchPlaceholder')}
                  prefix={<SearchOutlined />}
                  value={marketQuery}
                  onChange={(event) => setMarketQuery(event.target.value)}
                  onSearch={(value) => void searchMarketplace(value)}
                />
                <FilterSelects>
                  <Select
                    mode="multiple"
                    allowClear
                    maxTagCount="responsive"
                    placeholder={t('projects.skills.filters.categorySelectPlaceholder')}
                    value={selectedCategories}
                    options={categorySelectOptions}
                    onChange={(values) => setSelectedCategories(values)}
                  />
                  <Select value={selectedProvider} options={providerOptions} onChange={setSelectedProvider} />
                  <Select value={selectedTag} options={tagOptions} onChange={setSelectedTag} />
                  <Select value={sortBy} options={sortOptions} onChange={setSortBy} />
                </FilterSelects>
              </FilterBar>

              {recommendedDisplayEntries.length > 0 || unresolvedRecommendationChips.length > 0 ? (
                <RecommendationStrip>
                  <StripLabel>
                    <RobotOutlined /> {t('projects.skills.recommendations.title')}
                  </StripLabel>
                  {recommendedDisplayEntries.length > 0 ? (
                    <MarketGrid>
                      {recommendedDisplayEntries.map((entry) => renderMarketCard(entry, ':recommended'))}
                    </MarketGrid>
                  ) : null}
                  {unresolvedRecommendationChips.length > 0 ? (
                    <ChipWrap>
                      {unresolvedRecommendationChips.map((item) => (
                        <RecommendationChip
                          key={item.name + ':' + item.reason}
                          onClick={() => void handleRecommendationChipSearch(item.name)}>
                          <strong>{item.name}</strong>
                          <span>{item.reason}</span>
                        </RecommendationChip>
                      ))}
                    </ChipWrap>
                  ) : null}
                </RecommendationStrip>
              ) : null}

              <Spin spinning={marketLoading}>
                {filteredMarketEntries.length === 0 ? (
                  recommendedDisplayEntries.length > 0 || unresolvedRecommendationChips.length > 0 ? null : (
                    <Empty
                      description={
                        marketSearchFailed
                          ? t('projects.skills.messages.marketSearchFailed')
                          : t('projects.skills.empty.marketFiltered')
                      }>
                      <Button type="primary" icon={<PlusOutlined />} onClick={() => setImportOpen(true)}>
                        从 GitHub / 上传文件安装 Skills
                      </Button>
                    </Empty>
                  )
                ) : (
                  <>
                    <MarketGrid>{visibleMarketEntries.map((entry) => renderMarketCard(entry))}</MarketGrid>
                    {hasMoreMarketEntries ? (
                      <PaginationRow>
                        <Button onClick={() => setVisibleMarketCount((current) => current + PAGE_SIZE)}>
                          {t('projects.skills.actions.showMore')}
                        </Button>
                      </PaginationRow>
                    ) : null}
                  </>
                )}
              </Spin>
            </ComicPanel>
          </MainColumn>

          {assistantPanel}
        </WorkspaceGrid>
      )}

      <Modal
        open={Boolean(selectedDetail)}
        rootClassName="skills-theme-modal"
        width={1180}
        footer={null}
        onCancel={closeSkillDetail}
        styles={detailModalStyles}
        title={
          selectedDetail ? (
            <ModalThemeScope>
              <DetailModalHeader>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {selectedDetail.kind === 'installed'
                    ? selectedDetail.row.installed.metadata.name || selectedDetail.row.installed.filename
                    : selectedDetail.entry.name}
                </Typography.Title>
                <Typography.Paragraph style={{ marginBottom: 0 }}>
                  {selectedDetail.kind === 'installed'
                    ? selectedDetail.row.installed.metadata.description || t('projects.skills.descriptionFallback')
                    : selectedDetail.entry.description || t('projects.skills.descriptionFallback')}
                </Typography.Paragraph>
              </DetailModalHeader>
            </ModalThemeScope>
          ) : null
        }>
        {selectedDetail ? (
          <ModalThemeScope>
            <DetailWorkspace>
              <DetailMainColumn>
                <ComicPanel>
                  <PanelHeader>
                    <PanelTitle>
                      <CompassOutlined /> {t('projects.skills.detail.overviewTitle')}
                    </PanelTitle>
                    <Space wrap>
                      {selectedDetail.kind === 'installed' ? (
                        <ScopePill $scope={selectedDetail.row.scope}>
                          {selectedDetail.row.scope === 'project'
                            ? t('projects.skills.detail.projectScope')
                            : t('projects.skills.detail.globalScope')}
                        </ScopePill>
                      ) : null}
                      {selectedDetail.kind === 'installed' &&
                      isBuiltInModuleSkill(
                        selectedDetail.row.installed.filename,
                        selectedDetail.row.installed.metadata.sourcePath
                      ) ? (
                        <Tag color="gold">{t('projects.skills.badges.builtin', '内置')}</Tag>
                      ) : null}
                      {selectedDetail.kind === 'market' && selectedDetail.entry.category ? (
                        <Tag>{selectedDetail.entry.category}</Tag>
                      ) : null}
                      {selectedDetail.kind === 'market' && selectedDetail.entry.aiRecommendedReason ? (
                        <Tag color="magenta">{t('projects.skills.market.badges.aiPick')}</Tag>
                      ) : null}
                      {detailRows.map((row) => (
                        <Tag
                          key={buildInstalledRowKey(row) + ':detail'}
                          color={row.scope === 'project' ? 'green' : 'purple'}>
                          {row.scope === 'project'
                            ? t('projects.skills.detail.installedProject')
                            : t('projects.skills.detail.installedGlobal')}
                        </Tag>
                      ))}
                    </Space>
                  </PanelHeader>
                  {selectedDetail.kind === 'market' && selectedDetail.entry.aiRecommendedReason ? (
                    <RecommendationReason>
                      {t('projects.skills.detail.aiReason')} {selectedDetail.entry.aiRecommendedReason}
                    </RecommendationReason>
                  ) : null}
                  {selectedDetail.kind === 'market' ? (
                    <CardStatsRow>
                      {getMarketMetrics(selectedDetail.entry).map((metric) => (
                        <StatPill key={(detailKey || 'detail') + ':' + metric.key}>
                          {t(`projects.skills.stats.${metric.key}`)} {formatMarketMetric(metric.value)}
                        </StatPill>
                      ))}
                    </CardStatsRow>
                  ) : null}
                </ComicPanel>

                {detailRows.length > 0 ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.bindingsTitle')}</SectionHeading>
                    <BindingList>
                      {detailRows.map((row) => (
                        <BindingCard key={buildInstalledRowKey(row) + ':modal-binding'}>
                          {renderBindingEditor(row)}
                        </BindingCard>
                      ))}
                    </BindingList>
                  </ComicPanel>
                ) : null}

                {detailKey && translatedMap[detailKey] ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.translationTitle')}</SectionHeading>
                    <TranslationBox>
                      <ReactMarkdown>{translatedMap[detailKey]}</ReactMarkdown>
                    </TranslationBox>
                  </ComicPanel>
                ) : null}

                {detailPrimaryRow ? (
                  <ComicPanel>
                    <SectionHeading>{t('projects.skills.detail.previewTitle')}</SectionHeading>
                    <PreviewBox>
                      {skillContentMap[buildInstalledRowKey(detailPrimaryRow)] ? (
                        <ReactMarkdown>{skillContentMap[buildInstalledRowKey(detailPrimaryRow)]}</ReactMarkdown>
                      ) : (
                        <Empty description={t('projects.skills.detail.emptyPreview')} />
                      )}
                    </PreviewBox>
                  </ComicPanel>
                ) : null}
              </DetailMainColumn>

              <DetailSidebarColumn>
                <ComicPanel>
                  <SectionHeading>{t('projects.skills.detail.actionsTitle')}</SectionHeading>
                  <DetailActionStack>
                    {selectedDetail.kind === 'market' && selectedDetail.entry.scopeInstallable.includes('project') ? (
                      <Button
                        type="primary"
                        loading={
                          getInstallProgress(selectedDetail.entry, 'project') > 0 &&
                          getInstallProgress(selectedDetail.entry, 'project') < 100
                        }
                        disabled={isInstallActionDisabled(selectedDetail.entry, 'project')}
                        onClick={() => handleInstallViaAssistant(selectedDetail.entry, 'project')}>
                        {getInstallActionLabel(selectedDetail.entry, 'project')}
                      </Button>
                    ) : null}
                    {selectedDetail.kind === 'market' && selectedDetail.entry.scopeInstallable.includes('global') ? (
                      <Button
                        loading={
                          getInstallProgress(selectedDetail.entry, 'global') > 0 &&
                          getInstallProgress(selectedDetail.entry, 'global') < 100
                        }
                        disabled={isInstallActionDisabled(selectedDetail.entry, 'global')}
                        onClick={() => handleInstallViaAssistant(selectedDetail.entry, 'global')}>
                        {getInstallActionLabel(selectedDetail.entry, 'global')}
                      </Button>
                    ) : null}
                    {selectedDetail.kind === 'installed' ? renderInstalledSkillActionButtons(selectedDetail.row) : null}
                    <Button
                      icon={<TranslationOutlined />}
                      loading={translatingKey === detailKey}
                      onClick={() => void handleTranslate()}>
                      {t('projects.skills.actions.translate')}
                    </Button>
                    {(selectedDetail.kind === 'market' ? selectedDetail.entry.externalUrl : undefined) ? (
                      <Button
                        icon={<LinkOutlined />}
                        onClick={() =>
                          selectedDetail.kind === 'market' &&
                          window.api.shell.openExternal(selectedDetail.entry.externalUrl!)
                        }>
                        {t('projects.skills.actions.openExternal')}
                      </Button>
                    ) : null}
                  </DetailActionStack>
                </ComicPanel>

                <ComicPanel>
                  <SectionHeading>{t('projects.skills.detail.tagsTitle')}</SectionHeading>
                  <TagWrap>
                    {(
                      (selectedDetail.kind === 'installed'
                        ? selectedDetail.row.installed.metadata.tags
                        : selectedDetail.entry.tags) || []
                    )
                      .slice(0, 12)
                      .map((tag) => (
                        <Tag key={(detailKey || 'detail') + ':' + tag}>{tag}</Tag>
                      ))}
                  </TagWrap>
                </ComicPanel>
              </DetailSidebarColumn>
            </DetailWorkspace>
          </ModalThemeScope>
        ) : null}
      </Modal>
      <input
        ref={uploadInputRef}
        type="file"
        accept=".md,.markdown,.txt"
        style={{ display: 'none' }}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void handleUploadSkillFile(file)
          }
        }}
      />
      <Modal
        open={importOpen}
        rootClassName="skills-theme-modal"
        width={560}
        styles={detailModalStyles}
        title="添加自定义 Skill"
        onCancel={() => setImportOpen(false)}
        footer={[
          <Button key="cancel" onClick={() => setImportOpen(false)}>
            取消
          </Button>,
          importMode === 'github' ? (
            <Button key="github" type="primary" onClick={() => handleInstallFromGithub()}>
              确定（发给 AI 助手安装）
            </Button>
          ) : (
            <Button key="upload" type="primary" loading={importLoading} onClick={() => uploadInputRef.current?.click()}>
              选择 SKILL.md 文件
            </Button>
          )
        ]}>
        <ModalThemeScope>
          <Radio.Group
            value={importMode}
            onChange={(event) => setImportMode(event.target.value)}
            optionType="button"
            buttonStyle="solid"
            style={{ marginBottom: 16 }}
            options={[
              { label: '从 GitHub 安装', value: 'github' },
              { label: '上传文件', value: 'upload' }
            ]}
          />
          {importMode === 'github' ? (
            <div>
              <FieldLabel>GitHub 仓库 URL</FieldLabel>
              <Input
                value={githubUrl}
                onChange={(event) => setGithubUrl(event.target.value)}
                placeholder="https://github.com/owner/repo"
                onPressEnter={() => handleInstallFromGithub()}
              />
              <DraftHint>
                确定后会把仓库地址发给右侧通用 AI 助手，由它使用内置「Skill 安装器」把仓库里所有含 SKILL.md
                的技能文件夹（连同 references/_shared 等）整目录安装到当前项目，再点刷新即可看到。
              </DraftHint>
            </div>
          ) : (
            <div>
              <DraftHint>
                选择一个 SKILL.md 文件（含 frontmatter 的技能定义），EasyIdea 会确定性地解析并安装到
                {id ? '当前项目' : '全局'}技能目录，安装后点刷新即可看到。需要安装带 references/scripts
                等附属文件的整套技能时，请改用「从 GitHub 安装」。
              </DraftHint>
            </div>
          )}
        </ModalThemeScope>
      </Modal>

      <Modal
        open={createOpen}
        rootClassName="skills-theme-modal"
        width={1100}
        style={{ top: 24 }}
        styles={createModalStyles}
        title={t('projects.skills.create.title')}
        onCancel={() => {
          setCreateOpen(false)
          setDraftResult(null)
          setDraftPreviewText('')
          setDraftPreviewStage('idle')
        }}
        footer={[
          <Button
            key="cancel"
            onClick={() => {
              setCreateOpen(false)
              setDraftResult(null)
              setDraftPreviewText('')
              setDraftPreviewStage('idle')
            }}>
            {t('projects.skills.create.cancel')}
          </Button>,
          <Button key="skill-creator" type="primary" icon={<RobotOutlined />} onClick={() => handleUseSkillCreator()}>
            用 skill-creator 创建（推荐）
          </Button>,
          <Button
            key="draft"
            icon={<RobotOutlined />}
            loading={draftLoading}
            onClick={() => void handleGenerateDraft()}>
            {t('projects.skills.create.generate')}（旧·快速草稿）
          </Button>,
          <Button
            key="create"
            icon={<PlusOutlined />}
            loading={createLoading}
            disabled={!draftResult}
            onClick={() => void handleCreateSkill()}>
            {t('projects.skills.create.submit')}
          </Button>
        ]}>
        <ModalThemeScope>
          <CreateLayout>
            <CreateFormCard>
              <SectionHeading>{t('projects.skills.create.formTitle')}</SectionHeading>
              <FieldLabel>{t('projects.skills.create.nameLabel')}</FieldLabel>
              <Input
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                placeholder={t('projects.skills.create.namePlaceholder')}
              />
              <FieldLabel>{t('projects.skills.create.goalLabel')}</FieldLabel>
              <Input.TextArea
                value={draftGoal}
                onChange={(event) => setDraftGoal(event.target.value)}
                rows={5}
                placeholder={t('projects.skills.create.goalPlaceholder')}
              />
              <FieldLabel>{t('projects.skills.create.modulesLabel')}</FieldLabel>
              <Checkbox.Group
                options={moduleOptions}
                value={draftModules}
                onChange={(values) =>
                  setDraftModules(
                    values.filter(
                      (value): value is ProjectModuleKey => typeof value === 'string' && isProjectModuleKey(value)
                    )
                  )
                }
              />
              <FieldLabel>{t('projects.skills.create.notesLabel')}</FieldLabel>
              <Input.TextArea
                value={draftNotes}
                onChange={(event) => setDraftNotes(event.target.value)}
                rows={5}
                placeholder={t('projects.skills.create.notesPlaceholder')}
              />
              <DraftHint>{t('projects.skills.create.hint')}</DraftHint>
            </CreateFormCard>

            <CreatePreviewCard>
              <SectionHeading>{t('projects.skills.create.previewTitle')}</SectionHeading>
              {draftPreviewStage !== 'idle' ? (
                <DraftStreamStatus>
                  {draftPreviewStage === 'structuring'
                    ? t('projects.skills.create.structuringStatus', 'Draft complete, structuring final fields...')
                    : t('projects.skills.create.streamingStatus', 'Generating live draft preview...')}
                </DraftStreamStatus>
              ) : null}
              {draftResult ? (
                <>
                  <Space wrap size={[8, 8]}>
                    <Tag color="purple">
                      {t('projects.skills.create.filenameTag')} {draftResult.filename}
                    </Tag>
                    <Tag color="blue">
                      {t('projects.skills.create.nameTag')} {draftResult.name}
                    </Tag>
                  </Space>
                  <Typography.Paragraph>{draftResult.description}</Typography.Paragraph>
                  <DraftPreviewBox ref={draftPreviewRef}>
                    <ReactMarkdown>{buildSkillMarkdown(draftResult)}</ReactMarkdown>
                  </DraftPreviewBox>
                </>
              ) : draftPreviewText ? (
                <DraftPreviewBox ref={draftPreviewRef}>
                  <ReactMarkdown>{draftPreviewText}</ReactMarkdown>
                </DraftPreviewBox>
              ) : (
                <Empty description={t('projects.skills.create.emptyPreview')} />
              )}
            </CreatePreviewCard>
          </CreateLayout>
        </ModalThemeScope>
      </Modal>
    </PageContainer>
  )
}

const skillsThemeScope = css`
  --skills-page-background:
    radial-gradient(circle at top left, rgba(255, 230, 132, 0.6), transparent 26%),
    radial-gradient(circle at top right, rgba(126, 225, 255, 0.5), transparent 22%),
    linear-gradient(180deg, #fff8d8 0%, #fff2df 42%, #f8f3ff 100%);
  --skills-outline: #2d2012;
  --skills-outline-strong: #2d2012;
  --skills-hero-background: linear-gradient(135deg, #fff5a9 0%, #ffd8a9 48%, #ffc9ea 100%);
  --skills-hero-badge-background: #ffffff;
  --skills-hero-shadow: 10px 10px 0 #2d2012;
  --skills-surface-background: rgba(255, 255, 255, 0.92);
  --skills-surface-shadow: 10px 10px 0 #2d2012;
  --skills-card-background: linear-gradient(180deg, #ffffff 0%, #fff8e6 100%);
  --skills-card-hover-background: linear-gradient(180deg, #fffef7 0%, #fff5de 100%);
  --skills-card-highlight-background: linear-gradient(180deg, #ffffff 0%, #f4fbff 100%);
  --skills-card-highlight-hover-background: linear-gradient(180deg, #ffffff 0%, #ebf8ff 100%);
  --skills-card-shadow: 6px 6px 0 #2d2012;
  --skills-stat-background: rgba(255, 255, 255, 0.78);
  --skills-binding-background: linear-gradient(180deg, #fdf6ff 0%, #ffffff 100%);
  --skills-sticker-background: #d7f6ff;
  --skills-sticker-recommended-background: #ffddff;
  --skills-text-primary: #231912;
  --skills-text-secondary: rgba(35, 25, 18, 0.82);
  --skills-text-muted: rgba(35, 25, 18, 0.72);
  --skills-text-soft: rgba(35, 25, 18, 0.6);
  --skills-pill-background: rgba(215, 246, 255, 0.78);
  --skills-scope-project-background: #d2ffde;
  --skills-scope-global-background: #d9dcff;
  --skills-recommendation-background: linear-gradient(135deg, rgba(255, 226, 170, 0.7), rgba(255, 216, 246, 0.72));
  --skills-chip-background: #ffffff;
  --skills-chip-shadow: 4px 4px 0 #2d2012;
  --skills-hint-background: rgba(255, 238, 164, 0.72);
  --skills-assistant-tips-background: linear-gradient(
    135deg,
    rgba(220, 247, 255, 0.76),
    rgba(255, 224, 200, 0.76)
  );
  --skills-assistant-body-background: rgba(255, 255, 255, 0.82);
  --skills-assistant-body-border: rgba(45, 32, 18, 0.18);
  --skills-preview-background: #ffffff;
  --skills-translation-background: linear-gradient(180deg, #f9fbff 0%, #fff6fb 100%);
  --skills-form-background: linear-gradient(180deg, #fffaf0 0%, #ffffff 100%);
  --skills-preview-card-background: linear-gradient(180deg, #f4fbff 0%, #ffffff 100%);
  --skills-stream-background: linear-gradient(135deg, rgba(255, 246, 200, 0.9), rgba(223, 244, 255, 0.9));
  --skills-stream-border: rgba(45, 32, 18, 0.5);
  --skills-control-background: rgba(255, 255, 255, 0.96);
  --skills-control-border: rgba(45, 32, 18, 0.16);
  --skills-control-placeholder: rgba(95, 74, 55, 0.5);
  --skills-control-addon-background: rgba(255, 248, 230, 0.96);
  --skills-control-addon-button-background: rgba(255, 255, 255, 0.9);
  --skills-control-addon-button-border: rgba(45, 32, 18, 0.12);
  --skills-tag-background: rgba(255, 255, 255, 0.9);
  --skills-tag-border: rgba(45, 32, 18, 0.16);
  --skills-tag-text: rgba(35, 25, 18, 0.76);
  --skills-empty-color: rgba(35, 25, 18, 0.6);
  --skills-code-block-background: rgba(255, 248, 230, 0.92);
  --skills-inline-code-background: rgba(45, 32, 18, 0.08);
  --skills-link-color: #1668dc;
  color: var(--skills-text-primary);

  [theme-mode='dark'] & {
    --skills-page-background:
      radial-gradient(circle at 8% 4%, rgba(249, 115, 22, 0.12), transparent 24%),
      radial-gradient(circle at 92% 0%, rgba(236, 72, 153, 0.12), transparent 26%),
      radial-gradient(circle at 52% 100%, rgba(14, 165, 233, 0.1), transparent 30%),
      linear-gradient(180deg, #071018 0%, #0b1220 48%, #0f1727 100%);
    --skills-outline: rgba(148, 163, 184, 0.22);
    --skills-outline-strong: rgba(226, 232, 240, 0.24);
    --skills-hero-background:
      radial-gradient(circle at 0% 0%, rgba(245, 158, 11, 0.16) 0%, transparent 28%),
      radial-gradient(circle at 100% 0%, rgba(244, 114, 182, 0.16) 0%, transparent 28%),
      linear-gradient(135deg, rgba(17, 24, 39, 0.98) 0%, rgba(28, 25, 23, 0.96) 50%, rgba(36, 21, 38, 0.96) 100%);
    --skills-hero-badge-background: linear-gradient(180deg, rgba(18, 27, 40, 0.96) 0%, rgba(12, 18, 27, 0.96) 100%);
    --skills-hero-shadow: 0 28px 58px rgba(2, 6, 23, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --skills-surface-background: linear-gradient(180deg, rgba(10, 17, 27, 0.96) 0%, rgba(14, 22, 34, 0.98) 100%);
    --skills-surface-shadow: 0 22px 44px rgba(2, 6, 23, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --skills-card-background: linear-gradient(180deg, rgba(14, 22, 34, 0.98) 0%, rgba(18, 27, 40, 0.98) 100%);
    --skills-card-hover-background: linear-gradient(180deg, rgba(18, 27, 40, 0.99) 0%, rgba(22, 34, 50, 0.98) 100%);
    --skills-card-highlight-background: linear-gradient(180deg, rgba(12, 24, 37, 0.98) 0%, rgba(15, 33, 46, 0.98) 100%);
    --skills-card-highlight-hover-background: linear-gradient(
      180deg,
      rgba(14, 30, 44, 0.99) 0%,
      rgba(18, 38, 53, 0.98) 100%
    );
    --skills-card-shadow: 0 16px 30px rgba(2, 6, 23, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --skills-stat-background: linear-gradient(180deg, rgba(12, 18, 27, 0.94) 0%, rgba(16, 23, 34, 0.96) 100%);
    --skills-binding-background: linear-gradient(180deg, rgba(18, 23, 37, 0.96) 0%, rgba(14, 22, 33, 0.98) 100%);
    --skills-sticker-background: rgba(17, 56, 72, 0.92);
    --skills-sticker-recommended-background: rgba(86, 34, 73, 0.9);
    --skills-text-primary: rgba(248, 250, 252, 0.95);
    --skills-text-secondary: rgba(226, 232, 240, 0.88);
    --skills-text-muted: rgba(203, 213, 225, 0.78);
    --skills-text-soft: rgba(148, 163, 184, 0.78);
    --skills-pill-background: rgba(26, 78, 96, 0.56);
    --skills-scope-project-background: rgba(20, 83, 45, 0.56);
    --skills-scope-global-background: rgba(49, 46, 129, 0.56);
    --skills-recommendation-background: linear-gradient(135deg, rgba(49, 33, 16, 0.92), rgba(61, 27, 52, 0.9));
    --skills-chip-background: linear-gradient(180deg, rgba(17, 24, 39, 0.98) 0%, rgba(21, 31, 46, 0.98) 100%);
    --skills-chip-shadow: 0 12px 24px rgba(2, 6, 23, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --skills-hint-background: rgba(92, 63, 13, 0.56);
    --skills-assistant-tips-background: linear-gradient(135deg, rgba(14, 41, 56, 0.9), rgba(63, 37, 16, 0.88));
    --skills-assistant-body-background: rgba(9, 13, 20, 0.92);
    --skills-assistant-body-border: rgba(148, 163, 184, 0.18);
    --skills-preview-background: rgba(8, 13, 20, 0.96);
    --skills-translation-background: linear-gradient(180deg, rgba(11, 20, 34, 0.98) 0%, rgba(27, 21, 36, 0.98) 100%);
    --skills-form-background: linear-gradient(180deg, rgba(18, 24, 35, 0.98) 0%, rgba(12, 19, 29, 0.98) 100%);
    --skills-preview-card-background: linear-gradient(180deg, rgba(13, 28, 39, 0.98) 0%, rgba(11, 18, 29, 0.98) 100%);
    --skills-stream-background: linear-gradient(135deg, rgba(68, 49, 11, 0.86), rgba(11, 43, 56, 0.88));
    --skills-stream-border: rgba(148, 163, 184, 0.24);
    --skills-control-background: rgba(15, 23, 42, 0.84);
    --skills-control-border: rgba(148, 163, 184, 0.22);
    --skills-control-placeholder: rgba(148, 163, 184, 0.68);
    --skills-control-addon-background: rgba(17, 24, 39, 0.92);
    --skills-control-addon-button-background: rgba(15, 23, 42, 0.76);
    --skills-control-addon-button-border: rgba(96, 165, 250, 0.18);
    --skills-tag-background: rgba(17, 24, 39, 0.82);
    --skills-tag-border: rgba(148, 163, 184, 0.2);
    --skills-tag-text: rgba(226, 232, 240, 0.88);
    --skills-empty-color: rgba(203, 213, 225, 0.72);
    --skills-code-block-background: rgba(15, 23, 42, 0.86);
    --skills-inline-code-background: rgba(148, 163, 184, 0.12);
    --skills-link-color: #93c5fd;
  }

  .ant-empty-description {
    color: var(--skills-empty-color);
  }

  .ant-tag {
    border-radius: 999px;
  }

  .ant-tag:not(.ant-tag-has-color) {
    color: var(--skills-tag-text);
    border-color: var(--skills-tag-border);
    background: var(--skills-tag-background);
  }

  a {
    color: var(--skills-link-color);
  }
`

const skillsControlTone = css`
  .ant-input,
  .ant-input-affix-wrapper,
  .ant-input-outlined,
  .ant-input-textarea-affix-wrapper,
  .ant-select .ant-select-selector {
    border-color: var(--skills-control-border) !important;
    background: var(--skills-control-background) !important;
    color: var(--skills-text-primary) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-input::placeholder,
  .ant-input-affix-wrapper input::placeholder,
  textarea.ant-input::placeholder,
  .ant-select-selection-placeholder {
    color: var(--skills-control-placeholder) !important;
  }

  .ant-input-group-addon {
    border-color: var(--skills-control-border);
    background: var(--skills-control-addon-background);
  }

  .ant-input-group-addon .ant-btn.ant-btn-default,
  .ant-input-group-addon .ant-btn.ant-btn-text,
  .ant-input-group-addon .ant-btn.ant-btn-link {
    color: var(--skills-text-primary);
    border-color: var(--skills-control-addon-button-border);
    background: var(--skills-control-addon-button-background);
  }

  .ant-select-arrow,
  .ant-input-suffix,
  .ant-select-multiple .ant-select-selection-item-remove {
    color: var(--skills-text-soft);
  }

  .ant-select-selection-item {
    color: var(--skills-text-primary);
  }

  .ant-select-multiple .ant-select-selection-item {
    border: 1px solid var(--skills-tag-border);
    background: var(--skills-tag-background);
    color: var(--skills-tag-text);
  }
`

const SkillsModalTheme = createGlobalStyle`
  .skills-theme-modal {
    --skills-modal-close-color: rgba(71, 85, 105, 0.86);
    --skills-modal-close-background: rgba(248, 250, 252, 0.92);
    --skills-modal-close-border: rgba(226, 232, 240, 0.92);
    --skills-modal-close-hover-color: rgba(15, 23, 42, 0.92);
    --skills-modal-close-hover-background: rgba(241, 245, 249, 0.98);
    --skills-modal-close-hover-border: rgba(203, 213, 225, 0.96);
    --skills-modal-title-color: #0f172a;
    --skills-modal-secondary-button-color: #334155;
    --skills-modal-secondary-button-border: rgba(203, 213, 225, 0.9);
    --skills-modal-secondary-button-background: rgba(248, 250, 252, 0.98);
    --skills-modal-secondary-button-hover-color: #0f172a;
    --skills-modal-secondary-button-hover-border: rgba(148, 163, 184, 0.32);
    --skills-modal-secondary-button-hover-background: rgba(241, 245, 249, 0.98);
    --skills-modal-primary-shadow: 0 12px 24px rgba(35, 163, 109, 0.2);
  }

  body[theme-mode='dark'] .skills-theme-modal {
    --skills-modal-close-color: rgba(203, 213, 225, 0.76);
    --skills-modal-close-background: rgba(15, 23, 42, 0.84);
    --skills-modal-close-border: rgba(148, 163, 184, 0.2);
    --skills-modal-close-hover-color: rgba(241, 245, 249, 0.94);
    --skills-modal-close-hover-background: rgba(20, 29, 45, 0.96);
    --skills-modal-close-hover-border: rgba(148, 163, 184, 0.26);
    --skills-modal-title-color: #f8fafc;
    --skills-modal-secondary-button-color: rgba(226, 232, 240, 0.88);
    --skills-modal-secondary-button-border: rgba(148, 163, 184, 0.22);
    --skills-modal-secondary-button-background: rgba(15, 23, 42, 0.84);
    --skills-modal-secondary-button-hover-color: #f8fafc;
    --skills-modal-secondary-button-hover-border: rgba(148, 163, 184, 0.3);
    --skills-modal-secondary-button-hover-background: rgba(20, 29, 45, 0.96);
    --skills-modal-primary-shadow: 0 14px 28px rgba(35, 163, 109, 0.24);
  }

  .skills-theme-modal .ant-modal {
    padding-bottom: 0;
  }

  .skills-theme-modal .ant-modal-close {
    top: 18px;
    right: 18px;
    width: 34px;
    height: 34px;
    border-radius: 12px;
    color: var(--skills-modal-close-color);
    background: var(--skills-modal-close-background);
    border: 1px solid var(--skills-modal-close-border);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  }

  .skills-theme-modal .ant-modal-close:hover {
    color: var(--skills-modal-close-hover-color);
    background: var(--skills-modal-close-hover-background);
    border-color: var(--skills-modal-close-hover-border);
  }

  .skills-theme-modal .ant-modal-title {
    font-size: 28px;
    font-weight: 800;
    line-height: 1.2;
    color: var(--skills-modal-title-color);
    letter-spacing: -0.02em;
  }

  .skills-theme-modal .ant-modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }

  .skills-theme-modal .ant-modal-footer .ant-btn {
    min-width: 86px;
    height: 42px;
    border-radius: 14px;
    font-size: 15px;
    font-weight: 700;
    box-shadow: none;
  }

  .skills-theme-modal .ant-modal-footer .ant-btn:not(.ant-btn-primary) {
    color: var(--skills-modal-secondary-button-color);
    border-color: var(--skills-modal-secondary-button-border);
    background: var(--skills-modal-secondary-button-background);
  }

  .skills-theme-modal .ant-modal-footer .ant-btn:not(.ant-btn-primary):hover {
    color: var(--skills-modal-secondary-button-hover-color);
    border-color: var(--skills-modal-secondary-button-hover-border);
    background: var(--skills-modal-secondary-button-hover-background);
  }

  .skills-theme-modal .ant-modal-footer .ant-btn-primary {
    box-shadow: var(--skills-modal-primary-shadow);
  }
`

const PageContainer = styled.div`
  ${skillsThemeScope}
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 20px;
  padding: 20px;
  overflow: auto;
  background: var(--skills-page-background);
`

const ModalThemeScope = styled.div`
  ${skillsThemeScope}
`

const HeroPanel = styled.section`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 24px;
  border: 3px solid var(--skills-outline);
  border-radius: 24px;
  background: var(--skills-hero-background);
  box-shadow: var(--skills-hero-shadow);
  color: var(--skills-text-primary);

  .ant-typography {
    color: var(--skills-text-primary);
  }

  p.ant-typography {
    color: var(--skills-text-secondary);
  }
`

const HeroBadge = styled.div`
  position: absolute;
  top: -14px;
  left: 20px;
  padding: 6px 14px;
  border: 3px solid var(--skills-outline);
  border-radius: 999px;
  background: var(--skills-hero-badge-background);
  box-shadow: var(--skills-card-shadow);
  color: var(--skills-text-primary);
  font-weight: 700;
  letter-spacing: 0.08em;
`

const HeroTitleRow = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 20px;

  @media (max-width: 1200px) {
    flex-direction: column;
  }
`

const HeroStats = styled.div`
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
`

const StatBubble = styled.div`
  min-width: 104px;
  padding: 14px 16px;
  border: 3px solid var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-stat-background);
  box-shadow: var(--skills-card-shadow);
  text-align: center;
  color: var(--skills-text-primary);

  strong {
    display: block;
    font-size: 24px;
    line-height: 1;
  }

  span {
    font-size: 12px;
    color: var(--skills-text-soft);
  }
`

const HeroActionRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
`

const WorkspaceGrid = styled.div<{ $assistantCollapsed?: boolean }>`
  display: grid;
  grid-template-columns: ${({ $assistantCollapsed }) =>
    $assistantCollapsed ? `minmax(0, 1fr) ${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'minmax(0, 1fr) minmax(360px, 440px)'};
  gap: 20px;
  align-items: stretch;

  @media (max-width: 1400px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const MainColumn = styled.div`
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  gap: 20px;
`

const AssistantColumn = styled.div<{ $collapsed?: boolean }>`
  position: sticky;
  top: 12px;
  display: flex;
  width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'auto')};
  min-height: 0;
  align-self: start;

  @media (max-width: 1400px) {
    position: static;
  }
`

const TopPanels = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  align-items: start;

  @media (max-width: 1280px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const ComicPanel = styled.section`
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
  padding: 22px;
  border: 3px solid var(--skills-outline);
  border-radius: 24px;
  background: var(--skills-surface-background);
  box-shadow: var(--skills-surface-shadow);
  color: var(--skills-text-primary);
  backdrop-filter: blur(14px);

  .ant-typography {
    color: var(--skills-text-primary);
  }

  p.ant-typography {
    color: var(--skills-text-secondary);
  }
`

const PanelHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
`

const PanelTitle = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--skills-text-primary);
`

const PanelScrollArea = styled.div<{ $maxHeight: number }>`
  min-height: 0;
  max-height: ${({ $maxHeight }) => `${$maxHeight}px`};
  overflow-y: auto;
  padding-right: 6px;
`

const InstalledGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-content: start;

  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const InstalledCard = styled.div`
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 10px;
  padding: 18px;
  border: 3px solid var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-card-background);
  box-shadow: var(--skills-card-shadow);
  cursor: pointer;
  text-align: left;
  color: var(--skills-text-primary);
  transition:
    transform 0.16s ease,
    border-color 0.16s ease,
    background 0.16s ease;

  &:hover {
    transform: translate(-2px, -2px) rotate(-0.6deg);
    border-color: var(--skills-outline-strong);
    background: var(--skills-card-hover-background);
  }

  &:focus-visible {
    outline: 3px solid rgba(59, 130, 246, 0.65);
    outline-offset: 4px;
  }
`

const CardSticker = styled.div<{ $recommended?: boolean }>`
  align-self: flex-start;
  padding: 3px 10px;
  border: 2px solid var(--skills-outline);
  border-radius: 999px;
  background: ${({ $recommended }) =>
    $recommended ? 'var(--skills-sticker-recommended-background)' : 'var(--skills-sticker-background)'};
  color: var(--skills-text-primary);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
`

const CardTitle = styled.div`
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  word-break: break-word;
`

const CardDescription = styled.div`
  color: var(--skills-text-muted);
  line-height: 1.55;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
`

const CardMetaRow = styled.div`
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
`

const CardStatsRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
`

const StatPill = styled.span`
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border: 2px solid var(--skills-outline);
  border-radius: 999px;
  background: var(--skills-pill-background);
  color: var(--skills-text-primary);
  font-size: 12px;
  font-weight: 700;
`

const CardActionRow = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: auto;
`

const BindingList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`

const BindingCard = styled.div`
  padding: 14px;
  border: 2px solid var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-binding-background);
`

const BindingEditor = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--skills-text-primary);

  .ant-checkbox-group {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
  }

  .ant-checkbox-wrapper {
    color: var(--skills-text-secondary);
    transition: color 0.18s ease;
  }

  .ant-checkbox-wrapper:hover {
    color: var(--skills-text-primary);
  }
`

const BindingTopRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
`

const ScopePill = styled.span<{ $scope: SkillScope }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 10px;
  border: 2px solid var(--skills-outline);
  border-radius: 999px;
  background: ${({ $scope }) =>
    $scope === 'project' ? 'var(--skills-scope-project-background)' : 'var(--skills-scope-global-background)'};
  color: var(--skills-text-primary);
  font-size: 12px;
  font-weight: 700;
`

const FilterBar = styled.div`
  ${skillsControlTone}
  display: flex;
  flex-direction: column;
  gap: 14px;
`

const FilterSelects = styled.div`
  display: grid;
  grid-template-columns: minmax(220px, 1.5fr) repeat(3, minmax(160px, 1fr));
  gap: 12px;

  @media (max-width: 1200px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 900px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const RecommendationStrip = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 2px dashed var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-recommendation-background);
`

const StripLabel = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
`

const ChipWrap = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
`

const RecommendationChip = styled.button`
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 2px solid var(--skills-outline);
  border-radius: 16px;
  background: var(--skills-chip-background);
  box-shadow: var(--skills-chip-shadow);
  cursor: pointer;
  text-align: left;
  color: var(--skills-text-primary);
  transition:
    transform 0.16s ease,
    border-color 0.16s ease,
    background 0.16s ease;

  &:hover {
    transform: translate(-1px, -1px);
    border-color: var(--skills-outline-strong);
  }

  strong {
    font-size: 13px;
  }

  span {
    font-size: 12px;
    color: var(--skills-text-muted);
  }
`

const MarketGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;

  @media (max-width: 1280px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 800px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const MarketCard = styled(InstalledCard)`
  background: var(--skills-card-highlight-background);

  &:hover {
    background: var(--skills-card-highlight-hover-background);
  }
`

const TagWrap = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
`

const RecommendationReason = styled.div`
  padding: 8px 10px;
  border: 1px solid var(--skills-outline);
  border-radius: 12px;
  background: var(--skills-hint-background);
  color: var(--skills-text-secondary);
  font-size: 12px;
  line-height: 1.5;
`

const PaginationRow = styled.div`
  display: flex;
  justify-content: center;
`

const AssistantPanel = styled(ComicPanel)<{ $collapsed?: boolean }>`
  padding: ${({ $collapsed }) => ($collapsed ? '0' : '18px')};
  flex: 1;
  min-height: 0;
  height: calc(100vh - 36px);
  max-height: calc(100vh - 36px);
  overflow: hidden;
`

const AssistantTips = styled.div`
  padding: 12px 14px;
  border: 2px dashed var(--skills-outline);
  border-radius: 16px;
  background: var(--skills-assistant-tips-background);
  color: var(--skills-text-secondary);
  line-height: 1.6;
`

const DetailModalHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 880px;

  .ant-typography {
    color: var(--skills-text-primary);
  }

  p.ant-typography {
    color: var(--skills-text-secondary);
  }
`

const AssistantBody = styled.div<{ $collapsed?: boolean }>`
  display: flex;
  flex: 1;
  min-height: 0;
  border: ${({ $collapsed }) => ($collapsed ? '0' : '2px solid var(--skills-assistant-body-border)')};
  border-radius: ${({ $collapsed }) => ($collapsed ? '0' : '20px')};
  overflow: hidden;
  background: var(--skills-assistant-body-background);
`

const DetailWorkspace = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 360px);
  gap: 20px;
  align-items: start;

  @media (max-width: 1280px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const DetailMainColumn = styled.div`
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 20px;
`

const DetailSidebarColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 20px;
`

const DetailActionStack = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const SectionHeading = styled.div`
  font-size: 15px;
  font-weight: 700;
  color: var(--skills-text-primary);
`

const PreviewBox = styled.div`
  padding: 16px;
  border: 2px solid var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-preview-background);
  color: var(--skills-text-secondary);

  .markdown,
  p,
  li,
  blockquote,
  h1,
  h2,
  h3,
  h4,
  h5,
  h6,
  pre,
  code {
    word-break: break-word;
  }

  p,
  li,
  blockquote,
  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    color: inherit;
  }

  pre {
    padding: 14px;
    border: 1px solid var(--skills-control-border);
    border-radius: 14px;
    background: var(--skills-code-block-background);
    overflow: auto;
  }

  code {
    padding: 0.12em 0.36em;
    border-radius: 6px;
    background: var(--skills-inline-code-background);
  }

  pre code {
    padding: 0;
    background: transparent;
  }
`

const TranslationBox = styled(PreviewBox)`
  background: var(--skills-translation-background);
`

const CreateLayout = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr);
  gap: 18px;

  @media (max-width: 960px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const CreateFormCard = styled.div`
  ${skillsControlTone}
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  border: 2px solid var(--skills-outline);
  border-radius: 18px;
  background: var(--skills-form-background);

  .ant-checkbox-wrapper {
    color: var(--skills-text-secondary);
    transition: color 0.18s ease;
  }

  .ant-checkbox-wrapper:hover {
    color: var(--skills-text-primary);
  }
`

const CreatePreviewCard = styled(CreateFormCard)`
  background: var(--skills-preview-card-background);
  min-height: 0;
`

const DraftStreamStatus = styled.div`
  padding: 10px 12px;
  border: 2px dashed var(--skills-stream-border);
  border-radius: 14px;
  background: var(--skills-stream-background);
  color: var(--skills-text-primary);
  font-weight: 600;
  line-height: 1.5;
`

const DraftPreviewBox = styled(PreviewBox)`
  max-height: calc(100vh - 420px);
  overflow: auto;
`

const FieldLabel = styled.div`
  font-size: 13px;
  font-weight: 700;
  color: var(--skills-text-primary);
`

const DraftHint = styled.div`
  padding: 12px;
  border: 1px solid var(--skills-outline);
  border-radius: 14px;
  background: var(--skills-hint-background);
  color: var(--skills-text-secondary);
  line-height: 1.6;
`

export default SkillsPage
