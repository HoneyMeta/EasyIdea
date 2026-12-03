import './index.css'

import { ArrowsClockwise, Graph as GraphIcon, Sparkle } from '@phosphor-icons/react'
import { useTheme as useEasyIdeaAppTheme } from '@renderer/context/ThemeProvider'
import { ThemeMode } from '@renderer/types'
import type { CodeGraphImpactResult, CodeGraphStatus, CodeGraphViewModel } from '@shared/codeGraph'
import type { GraphIssue } from '@understand-anything/core/schema'
import { validateGraph } from '@understand-anything/core/schema'
import type { GraphNode } from '@understand-anything/core/types'
import { type CSSProperties, lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { toUnderstandAnythingDiffOverlay, toUnderstandAnythingGraph } from './codeMapAdapter'
import { type CodeMapBridge, CodeMapBridgeProvider } from './CodeMapBridgeContext'
import DiffToggle from './components/DiffToggle'
import ExportMenu from './components/ExportMenu'
import FilterPanel from './components/FilterPanel'
import GraphView from './components/GraphView'
import NodeInfo from './components/NodeInfo'
import PersonaSelector from './components/PersonaSelector'
import ProjectOverview from './components/ProjectOverview'
import SearchBar from './components/SearchBar'
import WarningBanner from './components/WarningBanner'
import { I18nProvider, useI18n } from './contexts/I18nContext'
import type { KeyboardShortcut } from './hooks/useKeyboardShortcuts'
import type { Locale } from './locales'
import { useDashboardStore } from './store'
import { ThemeProvider } from './themes/index'
import { getThemeCssVariables, getThemeMode } from './themes/theme-engine'
import type { ThemeConfig } from './themes/types'

const CodeViewer = lazy(() => import('./components/CodeViewer'))
const LearnPanel = lazy(() => import('./components/LearnPanel'))
const PathFinderModal = lazy(() => import('./components/PathFinderModal'))
const KeyboardShortcutsHelp = lazy(() => import('./components/KeyboardShortcutsHelp'))

const LIGHT_EASYIDEA_THEME: ThemeConfig = { presetId: 'light-minimal', accentId: 'emerald' }
const DARK_EASYIDEA_THEME: ThemeConfig = { presetId: 'dark-gold', accentId: 'gold' }

type CodeMapThemeStyle = CSSProperties & Record<`--${string}`, string>

function getCodeMapThemeStyle(theme: ThemeConfig): CodeMapThemeStyle {
  return getThemeCssVariables(theme) as CodeMapThemeStyle
}

function CodeMapTooltip({
  content,
  children,
  placement = 'top',
  hidden = false
}: {
  content: string
  children: ReactNode
  placement?: 'top' | 'bottom' | 'right'
  hidden?: boolean
}) {
  const [dismissed, setDismissed] = useState(false)
  const tooltipHidden = hidden || dismissed

  return (
    <span
      className={`code-map-tooltip code-map-tooltip--${placement}`}
      data-tooltip-hidden={tooltipHidden ? 'true' : undefined}
      onClickCapture={() => setDismissed(true)}
      onBlur={() => setDismissed(false)}
      onMouseLeave={() => setDismissed(false)}>
      {children}
      <span className="code-map-tooltip-bubble" role="tooltip">
        {content}
      </span>
    </span>
  )
}

function CodeMapDropdown({
  label,
  content,
  disabled = false,
  variant = 'default',
  icon,
  children
}: {
  label: string
  content: string
  disabled?: boolean
  variant?: 'default' | 'primary'
  icon?: ReactNode
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [tooltipSuppressed, setTooltipSuppressed] = useState(false)
  const containerRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current?.contains(event.target as Node)) {
        return
      }
      setOpen(false)
    }

    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [open])

  const close = () => {
    setOpen(false)
    setTooltipSuppressed(true)
  }

  return (
    <span
      ref={containerRef}
      className="relative inline-flex"
      onMouseEnter={() => setTooltipSuppressed(false)}
      onBlur={() => setTooltipSuppressed(false)}>
      <CodeMapTooltip content={content} placement="bottom" hidden={open || tooltipSuppressed}>
        <button
          type="button"
          onClick={() => {
            setTooltipSuppressed(true)
            if (!disabled) {
              setOpen((value) => !value)
            }
          }}
          disabled={disabled}
          aria-expanded={open}
          className={
            variant === 'primary'
              ? 'inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3.5 py-2 font-semibold text-root text-xs shadow-[0_8px_24px_var(--glow-accent)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45'
              : 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border-medium bg-elevated px-3.5 py-2 font-semibold text-text-primary text-xs shadow-sm transition hover:border-accent/50 hover:bg-accent/10 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45'
          }>
          {icon && <span className="inline-flex h-4 w-4 items-center justify-center">{icon}</span>}
          <span>{label}</span>
          <span aria-hidden="true" className="text-[10px] opacity-70">
            ▾
          </span>
        </button>
      </CodeMapTooltip>
      {open && (
        <div className="absolute top-full right-0 z-50 mt-2 w-72 animate-fade-slide-in rounded-xl border border-accent/20 bg-elevated p-2 shadow-[0_22px_70px_rgba(0,0,0,0.28)]">
          {children(close)}
        </div>
      )}
    </span>
  )
}

function CodeMapMenuButton({
  children,
  description,
  disabled = false,
  danger = false,
  onClick
}: {
  children: ReactNode
  description?: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
        danger ? 'text-red-500 hover:bg-red-500/10' : 'text-text-primary hover:bg-accent/10 hover:text-accent'
      }`}>
      <span className="block font-semibold text-sm">{children}</span>
      {description && <span className="mt-1 block text-[11px] text-text-secondary leading-4">{description}</span>}
    </button>
  )
}

function getCodeMapGraphSignature(graphView?: CodeGraphViewModel | null): string {
  const graph = graphView?.graph
  if (!graph) return ''
  const semanticSignature = JSON.stringify({
    layers: graph.layers.map((layer) => ({
      description: layer.description || '',
      id: layer.id,
      nodeIds: layer.nodeIds,
      title: layer.title
    })),
    nodes: graph.nodes.map((node) => ({
      description: node.description || '',
      id: node.id,
      importance: node.importance ?? null,
      layer: node.layer || '',
      summary: node.summary || '',
      tags: node.tags || []
    })),
    tour: graph.tour.map((step) => ({
      id: step.id,
      nodeIds: step.nodeIds,
      order: step.order,
      reason: step.reason || '',
      title: step.title
    }))
  })
  return [
    graph.meta.updatedAt,
    graph.meta.hash || '',
    graph.summary.generatedAt,
    graph.summary.entryNodeIds.join(','),
    graph.summary.keyNodeIds.join(','),
    graph.summary.nodeCount,
    graph.summary.edgeCount,
    graph.nodes.length,
    graph.edges.length,
    semanticSignature
  ].join('|')
}

export interface EasyIdeaCodeMapDashboardProps {
  graphView?: CodeGraphViewModel | null
  status?: CodeGraphStatus | null
  impact?: CodeGraphImpactResult | null
  loading?: boolean
  analyzing?: boolean
  impactLoading?: boolean
  workspaceRoot?: string
  workspaceKind?: 'local' | 'remote'
  onAnalyze: (mode?: CodeMapAnalyzeMode) => void
  onRefresh: () => void
  onDelete: () => void
  onLoadImpact: () => void
  onClearImpact: () => void
  onExplainImpact: () => void
  onAskRoute: () => void
  onSemanticEnhance: () => void
  onDeepRead: (scope: 'graph' | 'impact' | 'node', node?: GraphNode | null) => void
  assistantBusy?: boolean
  bridge: CodeMapBridge
}

export type CodeMapAnalyzeMode = 'generate' | 'update' | 'update-with-ai' | 'regenerate'

function useEasyIdeaCodeMapTheme(): ThemeConfig {
  const { theme } = useEasyIdeaAppTheme()
  return theme === ThemeMode.dark ? DARK_EASYIDEA_THEME : LIGHT_EASYIDEA_THEME
}

function statusLabel(status: CodeGraphStatus | null | undefined, t: Locale): string {
  const s = t.easyidea.status
  if (!status) return s.notGenerated
  if (status.status === 'ready') return status.stale ? s.needsUpdate : s.generated
  if (status.status === 'stale') return s.needsUpdate
  if (status.status === 'analyzing') return s.generating
  if (status.status === 'unsupported') return s.unsupported
  if (status.status === 'failed') return s.generationFailed
  return s.notGenerated
}

function EmptyCodeMap({
  status,
  loading,
  analyzing,
  workspaceRoot,
  workspaceKind,
  onAnalyze,
  theme
}: Pick<
  EasyIdeaCodeMapDashboardProps,
  'status' | 'loading' | 'analyzing' | 'workspaceRoot' | 'workspaceKind' | 'onAnalyze'
> & {
  theme: ThemeConfig
}) {
  const { t } = useI18n()
  const unsupported = workspaceKind === 'remote' || status?.status === 'unsupported'

  return (
    <div
      className="easyidea-code-map-dashboard noise-overlay h-full w-full bg-root text-text-primary"
      data-theme={getThemeMode(theme)}
      style={getCodeMapThemeStyle(theme)}>
      <div className="flex h-full w-full items-center justify-center p-8">
        <div className="w-full max-w-[720px] overflow-hidden rounded-xl border border-border-subtle bg-surface/95 shadow-[0_24px_80px_rgba(0,0,0,0.45)]">
          <div className="border-border-subtle border-b px-8 py-7">
            <div className="mb-3 font-semibold text-[11px] text-accent uppercase tracking-[0.3em]">
              {t.easyidea.empty.eyebrow}
            </div>
            <h2 className="mb-3 font-heading text-3xl text-text-primary">{t.easyidea.empty.title}</h2>
            <p className="text-sm text-text-secondary leading-6">{t.easyidea.empty.subtitle}</p>
          </div>
          <div className="space-y-5 px-8 py-6">
            {unsupported ? (
              <div className="rounded-lg border border-border-subtle bg-elevated p-4 text-sm text-text-secondary leading-6">
                {t.easyidea.empty.unsupportedNote}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onAnalyze('generate')}
                  disabled={!workspaceRoot || loading || analyzing}
                  className="inline-flex items-center justify-center rounded-lg bg-accent px-5 py-2.5 font-semibold text-root text-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50">
                  {analyzing ? t.easyidea.empty.generating : t.easyidea.empty.generate}
                </button>
                <div className="text-text-muted text-xs leading-6">{t.easyidea.empty.localOnlyNote}</div>
              </>
            )}
            <div className="rounded-lg border border-accent/20 bg-accent/5 p-4 text-text-secondary text-xs leading-6">
              {t.easyidea.empty.aiNote}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ImpactSummary({
  impact,
  loading,
  onClearImpact,
  onExplainImpact
}: {
  impact?: CodeGraphImpactResult | null
  loading?: boolean
  onClearImpact: () => void
  onExplainImpact: () => void
}) {
  const { t } = useI18n()
  if (loading) {
    return (
      <div className="m-4 rounded-lg border border-border-subtle bg-elevated p-4 text-sm text-text-muted">
        <div className="flex items-center justify-between gap-3">
          <span>{t.easyidea.impact.calculating}</span>
          <button
            type="button"
            onClick={onClearImpact}
            className="shrink-0 rounded border border-border-subtle px-2 py-1 font-semibold text-[10px] text-text-secondary hover:border-accent/50 hover:text-accent">
            {t.easyidea.impact.close}
          </button>
        </div>
      </div>
    )
  }
  if (!impact) return null
  if (!impact.success) {
    return (
      <div className="m-4 rounded-lg border border-accent/20 bg-accent/5 p-4 text-sm text-text-secondary leading-6">
        <div className="mb-2 flex items-start justify-between gap-3">
          <span>{impact.error || impact.summary || t.easyidea.impact.noMapYet}</span>
          <button
            type="button"
            onClick={onClearImpact}
            className="shrink-0 rounded border border-accent/20 px-2 py-1 font-semibold text-[10px] text-accent hover:border-accent/50 hover:text-accent-bright">
            {t.easyidea.impact.close}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="m-4 rounded-lg border border-border-subtle bg-elevated/80 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <div className="font-semibold text-[11px] text-accent uppercase tracking-wider">
            {t.easyidea.impact.title}
          </div>
          <div className="mt-1 text-text-muted text-xs">
            {impact.changedFiles.length} {t.easyidea.impact.changedFiles} · {impact.impactedNodes.length}{' '}
            {t.easyidea.impact.impactedNodes}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onExplainImpact}
            className="rounded border border-accent/30 px-2.5 py-1 font-semibold text-[10px] text-accent uppercase tracking-wider hover:border-accent/60 hover:text-accent-bright">
            {t.easyidea.impact.aiExplain}
          </button>
          <button
            type="button"
            onClick={onClearImpact}
            className="rounded border border-border-subtle px-2.5 py-1 font-semibold text-[10px] text-text-secondary hover:border-accent/50 hover:text-accent">
            {t.easyidea.impact.close}
          </button>
        </div>
      </div>
      <div className="mb-3">
        <DiffToggle />
      </div>
      <p className="mb-3 text-text-secondary text-xs leading-5">{impact.summary}</p>
      {impact.suggestedFiles.length > 0 && (
        <div>
          <div className="mb-2 font-semibold text-[10px] text-text-muted uppercase tracking-wider">
            {t.easyidea.impact.suggestedFiles}
          </div>
          <div className="space-y-1">
            {impact.suggestedFiles.slice(0, 6).map((node) => (
              <div key={node.id} className="truncate rounded bg-surface px-2 py-1 text-[11px] text-text-secondary">
                {node.path || node.name}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function DashboardSurface({
  graphView,
  status,
  impact,
  analyzing,
  impactLoading,
  workspaceKind,
  onAnalyze,
  onRefresh,
  onDelete,
  onLoadImpact,
  onClearImpact,
  onExplainImpact,
  onAskRoute,
  onSemanticEnhance,
  onDeepRead,
  assistantBusy = false,
  theme
}: EasyIdeaCodeMapDashboardProps & { theme: ThemeConfig }) {
  const { t } = useI18n()
  const graph = useDashboardStore((s) => s.graph)
  const selectedNodeId = useDashboardStore((s) => s.selectedNodeId)
  const tourActive = useDashboardStore((s) => s.tourActive)
  const persona = useDashboardStore((s) => s.persona)
  const codeViewerOpen = useDashboardStore((s) => s.codeViewerOpen)
  const codeViewerExpanded = useDashboardStore((s) => s.codeViewerExpanded)
  const expandCodeViewer = useDashboardStore((s) => s.expandCodeViewer)
  const collapseCodeViewer = useDashboardStore((s) => s.collapseCodeViewer)
  const pathFinderOpen = useDashboardStore((s) => s.pathFinderOpen)
  const togglePathFinder = useDashboardStore((s) => s.togglePathFinder)
  const detailLevel = useDashboardStore((s) => s.detailLevel)
  const setDetailLevel = useDashboardStore((s) => s.setDetailLevel)
  const showFunctionsInClassView = useDashboardStore((s) => s.showFunctionsInClassView)
  const toggleShowFunctionsInClassView = useDashboardStore((s) => s.toggleShowFunctionsInClassView)
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [graphIssues, setGraphIssues] = useState<GraphIssue[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const appliedGraphSignatureRef = useRef('')
  const pendingFocusNodeId = useDashboardStore((s) => s.pendingFocusNodeId)
  const pendingFocusFilePath = useDashboardStore((s) => s.pendingFocusFilePath)

  // 消费外部请求的节点聚焦（CodingPage"代码地图"按钮/右键"在代码地图中查看"）：
  // 必须在 setGraph 之后执行，否则 setGraph 会把 selectedNodeId 重置为 null 而丢失跳转。
  // 支持按节点 id 或按文件路径（后缀匹配 file 节点）两种寻址。
  useEffect(() => {
    if ((!pendingFocusNodeId && !pendingFocusFilePath) || !graph) return

    const resolveTargetId = (): string | null => {
      const state = useDashboardStore.getState()
      if (pendingFocusNodeId) {
        return state.nodesById.has(pendingFocusNodeId) ? pendingFocusNodeId : null
      }
      if (pendingFocusFilePath) {
        const wanted = pendingFocusFilePath.replace(/\\/g, '/').toLowerCase()
        const fileNode = state.graph?.nodes.find((node) => {
          if (node.type !== 'file' || !node.filePath) return false
          const candidate = node.filePath.replace(/\\/g, '/').toLowerCase()
          return wanted === candidate || wanted.endsWith(`/${candidate}`) || candidate.endsWith(`/${wanted}`)
        })
        return fileNode?.id || null
      }
      return null
    }

    // 图里暂时没有目标节点：等下一次 setGraph（可能是带 ensureFilePaths 的补载），不要提前清除
    if (!resolveTargetId()) return

    // 延迟一拍让 setGraph 的重置先落地，再导航居中
    const timer = window.setTimeout(() => {
      const current = useDashboardStore.getState()
      if (current.pendingFocusNodeId !== pendingFocusNodeId || current.pendingFocusFilePath !== pendingFocusFilePath) {
        return
      }
      const targetId = resolveTargetId()
      if (targetId) {
        const targetNode = current.nodesById.get(targetId)
        current.navigateToNodeInLayer(targetId)
        // 布局(ELK)是异步的，SelectedNodeFitView 的 100ms 定时常常赶在节点渲染前而落空；
        // 外部定位需要在布局稳定前反复居中，并在目标节点出现后 fitView 缩放到它。
        // 符号节点嵌套在文件容器内（position 是相对坐标），改为居中其所属文件节点。
        let centerTargetId = targetId
        if (targetNode && targetNode.type !== 'file' && targetNode.filePath) {
          const fileNode = current.graph?.nodes.find(
            (node) => node.type === 'file' && node.filePath === targetNode.filePath
          )
          if (fileNode) centerTargetId = fileNode.id
        }
        current.setPendingFocusContainer(centerTargetId)
        current.setPendingFocusFitNode(centerTargetId)
      }
      current.clearPendingFocusNode()
    }, 120)
    return () => window.clearTimeout(timer)
  }, [pendingFocusNodeId, pendingFocusFilePath, graph])

  // 关闭代码地图时清掉未消费的聚焦请求，避免下次打开时意外跳转
  useEffect(() => {
    return () => {
      useDashboardStore.getState().clearPendingFocusNode()
    }
  }, [])

  useEffect(() => {
    if (!graphView) return
    const signature = getCodeMapGraphSignature(graphView)
    if (signature && appliedGraphSignatureRef.current === signature) {
      return
    }
    const converted = toUnderstandAnythingGraph(graphView)
    const result = validateGraph(converted)
    if (result.success && result.data) {
      appliedGraphSignatureRef.current = signature
      useDashboardStore.getState().setGraph(result.data)
      useDashboardStore.getState().setIsKnowledgeGraph(false)
      useDashboardStore.getState().setViewMode('structural')
      setGraphIssues(result.issues)
      setLoadError(null)
    } else {
      setGraphIssues(result.issues)
      setLoadError(result.fatal || t.easyidea.validationFailed)
    }
  }, [graphView, t])

  useEffect(() => {
    const overlay = toUnderstandAnythingDiffOverlay(impact)
    if (impact?.success && overlay.changedNodeIds.length > 0) {
      useDashboardStore.getState().setDiffOverlay(overlay.changedNodeIds, overlay.affectedNodeIds)
    } else {
      useDashboardStore.getState().clearDiffOverlay()
    }
  }, [impact])

  useEffect(() => {
    return () => {
      useDashboardStore.getState().clearDiffOverlay()
    }
  }, [])

  const selectedNode = useMemo(
    () => graph?.nodes.find((node) => node.id === selectedNodeId) || null,
    [graph?.nodes, selectedNodeId]
  )

  const isLearnMode = tourActive || persona === 'junior'
  const sidebarLabel = selectedNodeId
    ? t.easyidea.sidebar.nodeDetail
    : isLearnMode
      ? t.easyidea.sidebar.projectTour
      : t.easyidea.sidebar.projectOverview
  const assistantBusyHint = t.easyidea.hints.assistantBusy
  const impactHint = t.easyidea.hints.impact
  const analyzeHint = status?.exists ? t.easyidea.hints.analyzeUpdate : t.easyidea.hints.analyzeGenerate
  const refreshHint = t.easyidea.hints.refresh
  const semanticHint = assistantBusy ? assistantBusyHint : t.easyidea.hints.semantic
  const deleteHint = t.easyidea.hints.delete
  const pathHint = t.easyidea.hints.path
  const helpHint = t.easyidea.hints.help
  const filterHint = t.easyidea.hints.filter
  const exportHint = t.easyidea.hints.export
  const aiReadHint = assistantBusy ? assistantBusyHint : t.easyidea.hints.aiRead
  const moreHint = t.easyidea.hints.more
  const activeKeyboardShortcuts = useMemo<KeyboardShortcut[]>(
    () => [
      {
        key: 'Escape',
        description: t.easyidea.escapeDesc,
        action: () => undefined,
        category: 'Navigation'
      }
    ],
    [t]
  )

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest('.ant-modal-root')) return
      const tagName = target?.tagName?.toLowerCase()
      if (tagName === 'input' || tagName === 'textarea' || target?.isContentEditable) return

      const state = useDashboardStore.getState()
      if (showKeyboardHelp) {
        setShowKeyboardHelp(false)
      } else if (state.pathFinderOpen) {
        state.togglePathFinder()
      } else if (state.filterPanelOpen) {
        state.toggleFilterPanel()
      } else if (state.exportMenuOpen) {
        state.toggleExportMenu()
      } else if (state.codeViewerExpanded) {
        state.collapseCodeViewer()
      } else if (state.codeViewerOpen) {
        state.closeCodeViewer()
      } else if (state.navigationLevel === 'layer-detail') {
        state.navigateToOverview()
      } else if (state.selectedNodeId) {
        state.selectNode(null)
      } else if (state.tourActive) {
        state.stopTour()
      } else {
        return
      }

      event.preventDefault()
      event.stopPropagation()
    }

    document.addEventListener('keydown', handleEscape, true)
    return () => document.removeEventListener('keydown', handleEscape, true)
  }, [showKeyboardHelp])

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <ImpactSummary
          impact={impact}
          loading={impactLoading}
          onClearImpact={onClearImpact}
          onExplainImpact={onExplainImpact}
        />
        {selectedNodeId && <NodeInfo />}
        {isLearnMode && (
          <Suspense fallback={null}>
            <LearnPanel />
          </Suspense>
        )}
        {!selectedNodeId && !isLearnMode && <ProjectOverview />}
      </div>
    </div>
  )

  return (
    <div
      className="easyidea-code-map-dashboard noise-overlay flex h-full w-full flex-col overflow-hidden bg-root text-text-primary"
      data-theme={getThemeMode(theme)}
      style={getCodeMapThemeStyle(theme)}>
      <header className="relative z-40 flex flex-wrap items-center gap-3 border-border-subtle border-b bg-surface px-3 py-3 sm:px-5">
        <div className="shrink-0">
          <PersonaSelector />
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          <CodeMapTooltip content={impactHint} placement="bottom">
            <button
              type="button"
              onClick={onLoadImpact}
              disabled={!status?.exists || impactLoading}
              className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-accent/40 bg-accent/15 px-3.5 py-2 font-semibold text-accent text-xs shadow-sm transition hover:border-accent/70 hover:bg-accent/20 hover:text-accent-bright disabled:cursor-not-allowed disabled:opacity-45">
              <GraphIcon size={14} weight="bold" />
              {impactLoading ? t.easyidea.header.calculating : t.easyidea.header.impact}
            </button>
          </CodeMapTooltip>
          <CodeMapDropdown
            label={t.easyidea.header.aiRead}
            content={aiReadHint}
            disabled={!status?.exists || assistantBusy}
            variant="primary"
            icon={<Sparkle size={14} weight="fill" />}>
            {(close) => (
              <div className="space-y-1">
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    onAskRoute()
                  }}
                  description={t.easyidea.aiReadMenu.askRouteDesc}>
                  {t.easyidea.aiReadMenu.askRoute}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  disabled={!selectedNode}
                  onClick={() => {
                    close()
                    if (selectedNode) onDeepRead('node', selectedNode)
                  }}
                  description={
                    selectedNode ? t.easyidea.aiReadMenu.explainNodeDesc : t.easyidea.aiReadMenu.selectNodeFirst
                  }>
                  {t.easyidea.aiReadMenu.explainNode}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  disabled={!impact?.success}
                  onClick={() => {
                    close()
                    onExplainImpact()
                  }}
                  description={t.easyidea.aiReadMenu.analyzeImpactDesc}>
                  {t.easyidea.aiReadMenu.analyzeImpact}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    onSemanticEnhance()
                  }}
                  description={semanticHint}>
                  {t.easyidea.aiReadMenu.semanticEnhance}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    onDeepRead('graph', null)
                  }}
                  description={t.easyidea.aiReadMenu.deepReadDesc}>
                  {t.easyidea.aiReadMenu.deepRead}
                </CodeMapMenuButton>
              </div>
            )}
          </CodeMapDropdown>
          {status?.exists ? (
            <CodeMapDropdown
              label={analyzing ? t.easyidea.header.updating : t.easyidea.header.updateMap}
              content={analyzeHint}
              disabled={analyzing || workspaceKind === 'remote'}
              icon={<ArrowsClockwise size={14} weight="bold" />}>
              {(close) => (
                <div className="space-y-1">
                  <CodeMapMenuButton
                    onClick={() => {
                      close()
                      onAnalyze('update')
                    }}
                    description={t.easyidea.updateMenu.updateOnlyDesc}>
                    {t.easyidea.updateMenu.updateOnly}
                  </CodeMapMenuButton>
                  <CodeMapMenuButton
                    disabled={assistantBusy}
                    onClick={() => {
                      close()
                      onAnalyze('update-with-ai')
                    }}
                    description={assistantBusy ? assistantBusyHint : t.easyidea.updateMenu.updateWithAiDesc}>
                    {t.easyidea.updateMenu.updateWithAi}
                  </CodeMapMenuButton>
                  <CodeMapMenuButton
                    danger
                    onClick={() => {
                      close()
                      onAnalyze('regenerate')
                    }}
                    description={t.easyidea.updateMenu.regenerateDesc}>
                    {t.easyidea.updateMenu.regenerate}
                  </CodeMapMenuButton>
                </div>
              )}
            </CodeMapDropdown>
          ) : (
            <CodeMapTooltip content={analyzeHint} placement="bottom">
              <button
                type="button"
                onClick={() => onAnalyze('generate')}
                disabled={analyzing || workspaceKind === 'remote'}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-medium bg-elevated px-3.5 py-2 font-semibold text-text-primary text-xs shadow-sm transition hover:border-accent/50 hover:bg-accent/10 hover:text-accent disabled:opacity-50">
                <GraphIcon size={14} weight="bold" />
                {analyzing ? t.easyidea.header.generating : t.easyidea.header.generateMap}
              </button>
            </CodeMapTooltip>
          )}
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border-subtle" />
          <CodeMapTooltip content={filterHint} placement="bottom">
            <FilterPanel />
          </CodeMapTooltip>
          <CodeMapTooltip content={exportHint} placement="bottom">
            <ExportMenu />
          </CodeMapTooltip>
          <CodeMapDropdown label={t.easyidea.header.more} content={moreHint}>
            {(close) => (
              <div className="space-y-1">
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    onRefresh()
                  }}
                  description={refreshHint}>
                  {t.easyidea.moreMenu.refresh}
                </CodeMapMenuButton>
                <div className="my-1 border-border-subtle border-t" />
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    setDetailLevel('file')
                  }}
                  description={t.easyidea.moreMenu.filesOnlyDesc}>
                  {detailLevel === 'file' ? '✓ ' : ''}
                  {t.easyidea.moreMenu.filesOnly}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    setDetailLevel('class')
                  }}
                  description={t.easyidea.moreMenu.classRelationsDesc}>
                  {detailLevel === 'class' ? '✓ ' : ''}
                  {t.easyidea.moreMenu.classRelations}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  disabled={detailLevel !== 'class'}
                  onClick={() => {
                    close()
                    toggleShowFunctionsInClassView()
                  }}
                  description={t.easyidea.moreMenu.functionsDesc}>
                  {showFunctionsInClassView ? t.easyidea.moreMenu.hideFunctions : t.easyidea.moreMenu.showFunctions}
                </CodeMapMenuButton>
                <div className="my-1 border-border-subtle border-t" />
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    togglePathFinder()
                  }}
                  description={pathHint}>
                  {t.easyidea.moreMenu.findPath}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  onClick={() => {
                    close()
                    setShowKeyboardHelp(true)
                  }}
                  description={helpHint}>
                  {t.easyidea.moreMenu.help}
                </CodeMapMenuButton>
                <CodeMapMenuButton
                  danger
                  disabled={!status?.exists}
                  onClick={() => {
                    close()
                    onDelete()
                  }}
                  description={deleteHint}>
                  {t.easyidea.moreMenu.deleteMap}
                </CodeMapMenuButton>
              </div>
            )}
          </CodeMapDropdown>
        </div>
      </header>

      <SearchBar />

      {graphIssues.length > 0 && !loadError && <WarningBanner issues={graphIssues} />}
      {loadError && (
        <div className="border-red-700 border-b bg-red-900/30 px-5 py-3 text-red-200 text-sm">{loadError}</div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-h-0 min-w-0 flex-1">
          <GraphView />
          <div className="pointer-events-none absolute top-3 right-3 select-none text-sm text-text-muted/60">
            {statusLabel(status, t)}
          </div>
        </div>
        {sidebarCollapsed ? (
          <aside className="flex w-10 shrink-0 flex-col items-center border-border-subtle border-l bg-surface py-3">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              aria-label={t.easyidea.sidebar.expandPanel}
              className="mb-3 flex h-7 w-7 items-center justify-center rounded-lg border border-border-subtle bg-elevated text-text-muted transition-colors hover:border-accent/40 hover:text-accent">
              ‹
            </button>
            <span
              className="select-none font-semibold text-[11px] text-text-muted tracking-wider"
              style={{ writingMode: 'vertical-rl' }}>
              {sidebarLabel}
            </span>
          </aside>
        ) : (
          <aside className="flex min-h-0 w-[260px] shrink-0 flex-col border-border-subtle border-l bg-surface md:w-[300px] lg:w-[360px]">
            <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-border-subtle border-b bg-surface/95 px-3">
              <span className="min-w-0 truncate font-semibold text-[11px] text-text-muted tracking-wider">
                {sidebarLabel}
              </span>
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                aria-label={t.easyidea.sidebar.collapsePanel}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-subtle bg-elevated px-2 font-semibold text-[11px] text-text-muted transition-colors hover:border-accent/40 hover:text-accent">
                {t.easyidea.sidebar.collapse}
                <span aria-hidden="true">›</span>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">{sidebarContent}</div>
          </aside>
        )}
        {codeViewerOpen && !codeViewerExpanded && (
          <div className="absolute right-0 bottom-0 left-0 z-20 h-[40vh] animate-slide-up overflow-hidden border-border-subtle border-t bg-surface">
            <Suspense fallback={null}>
              <CodeViewer onExpand={expandCodeViewer} />
            </Suspense>
          </div>
        )}
      </div>

      {codeViewerOpen && codeViewerExpanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm sm:p-6"
          onMouseDown={collapseCodeViewer}>
          <div
            className="h-[calc(100vh-32px)] max-h-[820px] w-[calc(100vw-32px)] max-w-[1120px] overflow-hidden rounded-lg border border-border-medium bg-surface shadow-2xl sm:h-[calc(100vh-48px)]"
            onMouseDown={(event) => event.stopPropagation()}>
            <Suspense fallback={null}>
              <CodeViewer presentation="modal" onClose={collapseCodeViewer} />
            </Suspense>
          </div>
        </div>
      )}

      {showKeyboardHelp && (
        <Suspense fallback={null}>
          <KeyboardShortcutsHelp
            shortcuts={activeKeyboardShortcuts}
            hint={t.easyidea.keyboardHelpHint}
            onClose={() => setShowKeyboardHelp(false)}
          />
        </Suspense>
      )}

      {pathFinderOpen && (
        <Suspense fallback={null}>
          <PathFinderModal isOpen={pathFinderOpen} onClose={togglePathFinder} />
        </Suspense>
      )}
    </div>
  )
}

export default function EasyIdeaCodeMapDashboard(props: EasyIdeaCodeMapDashboardProps) {
  const theme = useEasyIdeaCodeMapTheme()
  const { i18n } = useTranslation()

  if (!props.graphView?.graph || !props.status?.exists) {
    return (
      <ThemeProvider controlledTheme={theme} persist={false}>
        <I18nProvider language={i18n.language}>
          <EmptyCodeMap
            status={props.status}
            loading={props.loading}
            analyzing={props.analyzing}
            workspaceRoot={props.workspaceRoot}
            workspaceKind={props.workspaceKind}
            onAnalyze={props.onAnalyze}
            theme={theme}
          />
        </I18nProvider>
      </ThemeProvider>
    )
  }

  return (
    <CodeMapBridgeProvider bridge={props.bridge}>
      <ThemeProvider controlledTheme={theme} persist={false}>
        <I18nProvider language={i18n.language}>
          <DashboardSurface {...props} theme={theme} />
        </I18nProvider>
      </ThemeProvider>
    </CodeMapBridgeProvider>
  )
}
