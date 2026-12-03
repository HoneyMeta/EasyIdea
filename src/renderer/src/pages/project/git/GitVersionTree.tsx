import '@xyflow/react/dist/style.css'

import {
  ArrowsLeftRight,
  ClockCounterClockwise,
  FileArrowDown,
  GitBranch,
  MinusCircle,
  PencilSimple,
  PlusCircle,
  Tag as TagIcon
} from '@phosphor-icons/react'
import SideBySideDiffView from '@renderer/components/Git/SideBySideDiffView'
import type { Edge, Node, NodeProps, ReactFlowInstance } from '@xyflow/react'
import { Background, Controls, Handle, MiniMap, Position, ReactFlow } from '@xyflow/react'
import { Button, Empty, Modal, Segmented, Space, Spin, Splitter, Tooltip, Typography } from 'antd'
import dagre from 'dagre'
import dayjs from 'dayjs'
import type { FC } from 'react'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import GitFileTree, { filterVisibleGitFiles, type GitFileTreeAction } from './gitFileTree'

export interface GitGraphEntry {
  oid: string
  parents: string[]
  timestamp: number
  author: string
  message: string
  refs: string[]
  isHead: boolean
}

interface GitDiffFileEntry {
  path: string
  status: string
  additions: number
  deletions: number
  binary: boolean
  sizeFrom: number | null
  sizeTo: number | null
}

interface GitVersionTreeProps {
  repoPath: string
  entries: GitGraphEntry[]
  busy?: boolean
  currentBranch?: string | null
  /** 工作区未提交的变更数（用于"立即存档"引导） */
  dirtyCount?: number
  onReset: (oid: string, isHead: boolean) => void
  /** 一键存档：把当前全部改动提交为一个新版本 */
  onQuickArchive?: () => void
  onFilesRestored?: (paths: string[]) => void | Promise<void>
}

type ViewMode = 'graph' | 'timeline'

const CARD_WIDTH = 190
const CARD_HEIGHT = 76

function formatBytes(size: number | null): string {
  if (size == null) return '/'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(2)} KB`
  return `${(size / 1024 / 1024).toFixed(2)} MB`
}

function cleanRefLabel(ref: string): { label: string; kind: 'head' | 'branch' | 'remote' | 'tag' } | null {
  if (ref.startsWith('HEAD ->')) return { label: ref.replace('HEAD ->', '').trim(), kind: 'head' }
  if (ref === 'HEAD') return { label: 'HEAD', kind: 'head' }
  if (ref.startsWith('tag:')) return { label: ref.replace('tag:', '').trim(), kind: 'tag' }
  if (ref.includes('/')) return { label: ref, kind: 'remote' }
  return { label: ref, kind: 'branch' }
}

function normalizeBranchName(value?: string | null): string {
  return String(value || '')
    .replace(/^refs\/heads\//, '')
    .trim()
}

function refMatchesCurrentBranch(ref: string, currentBranch?: string | null): boolean {
  const branchName = normalizeBranchName(currentBranch)
  if (!branchName) {
    return false
  }
  const refInfo = cleanRefLabel(ref)
  if (!refInfo || refInfo.kind === 'remote') {
    return false
  }
  return normalizeBranchName(refInfo.label) === branchName
}

function collectCurrentBranchOids(entries: GitGraphEntry[], currentBranch?: string | null): Set<string> {
  const entryByOid = new Map(entries.map((entry) => [entry.oid, entry]))
  const branchTip =
    (currentBranch
      ? entries.find((entry) => entry.refs.some((ref) => refMatchesCurrentBranch(ref, currentBranch)))
      : null) || entries.find((entry) => entry.isHead)

  if (!branchTip) {
    return new Set()
  }

  if (!currentBranch) {
    return new Set([branchTip.oid])
  }

  const visited = new Set<string>()
  const stack = [branchTip.oid]
  while (stack.length > 0) {
    const oid = stack.pop()
    if (!oid || visited.has(oid)) {
      continue
    }
    visited.add(oid)
    const entry = entryByOid.get(oid)
    for (const parent of entry?.parents ?? []) {
      stack.push(parent)
    }
  }
  return visited
}

interface CommitCardData extends Record<string, unknown> {
  entry: GitGraphEntry
  selected: boolean
  compareTag: 'A' | 'B' | null
  currentBranch: boolean
  currentLabel: string
}

/** 追光风格提交卡片：时间 + 提交语 + 状态点 + 分支/标签徽章 */
const CommitCardNode = memo(({ data }: NodeProps) => {
  const { entry, selected, compareTag, currentBranch, currentLabel } = data as CommitCardData
  const refInfos = entry.refs.map(cleanRefLabel).filter(Boolean) as Array<{
    label: string
    kind: 'head' | 'branch' | 'remote' | 'tag'
  }>
  return (
    <CardShell $selected={selected} $head={entry.isHead} $currentBranch={currentBranch}>
      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <CardHeader>
        <CardTime>{entry.timestamp ? dayjs(entry.timestamp * 1000).format('YYYY-MM-DD HH:mm') : ''}</CardTime>
        <CardStatus>
          {entry.isHead ? <CurrentVersionChip>{currentLabel}</CurrentVersionChip> : null}
          <CardDot
            $kind={entry.isHead ? 'head' : currentBranch ? 'currentBranch' : entry.refs.length > 0 ? 'ref' : 'plain'}
          />
        </CardStatus>
      </CardHeader>
      <CardMessage title={entry.message}>{entry.message || '(无提交信息)'}</CardMessage>
      {(refInfos.length > 0 || compareTag) && (
        <CardChips>
          {compareTag ? <CompareTagChip>{compareTag}</CompareTagChip> : null}
          {refInfos.slice(0, 3).map((info) => (
            <RefChip key={info.label} $kind={info.kind}>
              {info.kind === 'tag' ? <TagIcon size={9} /> : <GitBranch size={9} />}
              {info.label}
            </RefChip>
          ))}
        </CardChips>
      )}
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </CardShell>
  )
})

CommitCardNode.displayName = 'CommitCardNode'

const nodeTypes = { commitCard: CommitCardNode }

/** dagre 横向布局：老提交在左，新提交在右（父 → 子） */
function layoutGraph(entries: GitGraphEntry[]): { positions: Map<string, { x: number; y: number }> } {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 64, marginx: 24, marginy: 24 })
  graph.setDefaultEdgeLabel(() => ({}))
  const known = new Set(entries.map((entry) => entry.oid))
  entries.forEach((entry) => {
    graph.setNode(entry.oid, { width: CARD_WIDTH, height: CARD_HEIGHT })
  })
  entries.forEach((entry) => {
    entry.parents.forEach((parent) => {
      if (known.has(parent)) {
        graph.setEdge(parent, entry.oid)
      }
    })
  })
  dagre.layout(graph)
  const positions = new Map<string, { x: number; y: number }>()
  entries.forEach((entry) => {
    const node = graph.node(entry.oid)
    if (node) {
      positions.set(entry.oid, { x: node.x - CARD_WIDTH / 2, y: node.y - CARD_HEIGHT / 2 })
    }
  })
  return { positions }
}

const GitVersionTree: FC<GitVersionTreeProps> = ({
  repoPath,
  entries,
  busy,
  currentBranch,
  dirtyCount = 0,
  onReset,
  onQuickArchive,
  onFilesRestored
}) => {
  const { t } = useTranslation()
  const [viewMode, setViewMode] = useState<ViewMode>('graph')
  const [selectedOid, setSelectedOid] = useState<string | null>(null)
  const [compareMode, setCompareMode] = useState(false)
  const [compareSelection, setCompareSelection] = useState<string[]>([])
  const [compareResult, setCompareResult] = useState<{
    from: GitGraphEntry
    to: GitGraphEntry
    files: GitDiffFileEntry[]
  } | null>(null)
  const [compareLoading, setCompareLoading] = useState(false)
  const [detailFiles, setDetailFiles] = useState<GitDiffFileEntry[]>([])
  const [detailLoading, setDetailLoading] = useState(false)
  // IntelliJ 式：文件行右键/双击 → 左右分栏大差异对比窗（左=上一版，右=该版本）
  const [diffModal, setDiffModal] = useState<{
    file: GitDiffFileEntry
    left: string
    right: string
    loading: boolean
  } | null>(null)

  const entryByOid = useMemo(() => new Map(entries.map((entry) => [entry.oid, entry])), [entries])
  const selectedEntry = selectedOid ? entryByOid.get(selectedOid) : undefined
  const currentBranchOids = useMemo(() => collectCurrentBranchOids(entries, currentBranch), [currentBranch, entries])
  const visibleDetailFiles = useMemo(() => filterVisibleGitFiles(detailFiles), [detailFiles])
  const visibleCompareFiles = useMemo(() => filterVisibleGitFiles(compareResult?.files ?? []), [compareResult?.files])

  useEffect(() => {
    if (selectedOid && !entryByOid.has(selectedOid)) {
      setSelectedOid(null)
    }
  }, [entryByOid, selectedOid])

  // 选中版本 → 加载相对上一版的文件变更
  useEffect(() => {
    setDiffModal(null)
    if (!repoPath || !selectedEntry) {
      setDetailFiles([])
      return
    }
    let cancelled = false
    setDetailLoading(true)
    window.api.git
      .diffRange(repoPath, selectedEntry.parents[0] || '', selectedEntry.oid)
      .then((files) => {
        if (!cancelled) setDetailFiles(files)
      })
      .catch(() => {
        if (!cancelled) setDetailFiles([])
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [repoPath, selectedEntry])

  const handleSelectCommit = useCallback(
    (oid: string) => {
      if (compareMode) {
        setCompareSelection((prev) => {
          if (prev.includes(oid)) return prev.filter((item) => item !== oid)
          return [...prev.slice(-1), oid]
        })
        return
      }
      setSelectedOid(oid)
    },
    [compareMode]
  )

  // 对比模式下选满两个 → 拉取对比结果
  useEffect(() => {
    if (!compareMode || compareSelection.length !== 2 || !repoPath) return
    const [a, b] = compareSelection
    const entryA = entryByOid.get(a)
    const entryB = entryByOid.get(b)
    if (!entryA || !entryB) return
    // 老的作为 from，新的作为 to
    const [from, to] = entryA.timestamp <= entryB.timestamp ? [entryA, entryB] : [entryB, entryA]
    let cancelled = false
    setCompareLoading(true)
    window.api.git
      .diffRange(repoPath, from.oid, to.oid)
      .then((files) => {
        if (!cancelled) setCompareResult({ from, to, files })
      })
      .catch((error) => {
        if (!cancelled) window.toast?.error?.(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (!cancelled) setCompareLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [compareMode, compareSelection, entryByOid, repoPath])

  const handleRestoreFile = useCallback(
    (file: GitDiffFileEntry) => {
      if (!repoPath || !selectedEntry) return
      Modal.confirm({
        title: t('git.restoreFile.title', '恢复单个文件'),
        okText: t('git.restoreFile.ok', '恢复'),
        cancelText: t('common.cancel', '取消'),
        content: t('git.restoreFile.content', {
          defaultValue: '将把「{{path}}」恢复到该版本的内容；若当前有未提交改动会先自动备份一份副本。继续？',
          path: file.path
        }),
        onOk: async () => {
          try {
            const result = await window.api.git.restoreFile(repoPath, selectedEntry.oid, file.path)
            window.toast?.success?.(
              result?.backupPath
                ? t('git.restoreFile.doneBackup', {
                    defaultValue: '已恢复，原内容备份为 {{path}}',
                    path: result.backupPath.split(/[\\/]/).pop()
                  })
                : t('git.restoreFile.done', '已恢复该文件')
            )
            await onFilesRestored?.([file.path])
          } catch (error) {
            window.toast?.error?.(error instanceof Error ? error.message : String(error))
          }
        }
      })
    },
    [onFilesRestored, repoPath, selectedEntry, t]
  )

  // 打开 IntelliJ 式左右分栏差异窗（点击/右键"显示差异"/双击文件行）
  const handleShowFileDiff = useCallback(
    (file: GitDiffFileEntry) => {
      if (!repoPath || !selectedEntry) return
      if (file.binary) {
        setDiffModal({ file, left: t('git.binaryFile', '（二进制文件，无文本差异）'), right: '', loading: false })
        return
      }
      setDiffModal({ file, left: '', right: '', loading: true })
      const parentRef = selectedEntry.parents[0] || ''
      Promise.all([
        parentRef ? window.api.git.getFileAtRef(repoPath, parentRef, file.path) : Promise.resolve(null),
        window.api.git.getFileAtRef(repoPath, selectedEntry.oid, file.path)
      ])
        .then(([left, right]) =>
          setDiffModal((prev) =>
            prev?.file.path === file.path ? { file, left: left ?? '', right: right ?? '', loading: false } : prev
          )
        )
        .catch((error) => {
          window.toast?.error?.(error instanceof Error ? error.message : String(error))
          setDiffModal((prev) => (prev?.file.path === file.path ? null : prev))
        })
    },
    [repoPath, selectedEntry, t]
  )

  const detailFileActions = useMemo<GitFileTreeAction[]>(
    () => [
      {
        key: 'showDiff',
        label: null,
        tooltip: t('git.viewDiffTooltip', '查看这个文件的差异'),
        icon: <ArrowsLeftRight size={13} />,
        onClick: (file) => handleShowFileDiff(file as GitDiffFileEntry)
      },
      {
        key: 'restore',
        label: null,
        tooltip: t('git.restoreFile.tip', '把这个文件恢复到该版本'),
        icon: <FileArrowDown size={13} />,
        onClick: (file) => handleRestoreFile(file as GitDiffFileEntry)
      }
    ],
    [handleRestoreFile, handleShowFileDiff, t]
  )

  const layout = useMemo(() => layoutGraph(entries), [entries])

  // 初始视口直接定位到 HEAD（最近提交），不再 fitView 全图让用户自己找
  const handleFlowInit = useCallback(
    (instance: ReactFlowInstance) => {
      const head = entries.find((entry) => entry.isHead) || entries[0]
      const position = head ? layout.positions.get(head.oid) : undefined
      if (position) {
        instance.setCenter(position.x + CARD_WIDTH / 2, position.y + CARD_HEIGHT / 2, { zoom: 0.95, duration: 0 })
      }
    },
    [entries, layout]
  )

  const { nodes, edges } = useMemo(() => {
    const { positions } = layout
    const flowNodes: Node[] = entries.map((entry) => ({
      id: entry.oid,
      type: 'commitCard',
      position: positions.get(entry.oid) || { x: 0, y: 0 },
      data: {
        entry,
        selected: !compareMode && entry.oid === selectedOid,
        currentBranch: currentBranchOids.has(entry.oid),
        currentLabel: t('git.currentVersion', '当前'),
        compareTag: compareMode
          ? ((compareSelection.indexOf(entry.oid) === 0
              ? 'A'
              : compareSelection.indexOf(entry.oid) === 1
                ? 'B'
                : null) as 'A' | 'B' | null)
          : null
      } satisfies CommitCardData,
      draggable: false
    }))
    const known = new Set(entries.map((entry) => entry.oid))
    const flowEdges: Edge[] = []
    entries.forEach((entry) => {
      entry.parents.forEach((parent) => {
        if (!known.has(parent)) return
        const isCurrentBranchEdge = currentBranchOids.has(parent) && currentBranchOids.has(entry.oid)
        flowEdges.push({
          id: `${parent}-${entry.oid}`,
          source: parent,
          target: entry.oid,
          type: 'bezier',
          style: {
            stroke: isCurrentBranchEdge ? '#1a9c6b' : 'var(--color-border)',
            strokeWidth: isCurrentBranchEdge ? 2.2 : 1.6
          }
        })
      })
    })
    return { nodes: flowNodes, edges: flowEdges }
  }, [entries, layout, selectedOid, compareMode, compareSelection, currentBranchOids, t])

  const timelineGroups = useMemo(() => {
    const groups = new Map<string, GitGraphEntry[]>()
    entries.forEach((entry) => {
      const day = entry.timestamp ? dayjs(entry.timestamp * 1000).format('YYYY-MM-DD') : '未知时间'
      const list = groups.get(day) || []
      list.push(entry)
      groups.set(day, list)
    })
    return Array.from(groups.entries())
  }, [entries])

  const addedCount = visibleDetailFiles.filter((file) => file.status === 'added').length
  const modifiedCount = visibleDetailFiles.filter((file) => file.status !== 'added' && file.status !== 'deleted').length
  const deletedCount = visibleDetailFiles.filter((file) => file.status === 'deleted').length
  const versionCanvas = (
    <CanvasWrap>
      {viewMode === 'graph' ? (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={handleFlowInit}
          minZoom={0.2}
          maxZoom={1.8}
          nodesConnectable={false}
          elementsSelectable
          onNodeClick={(_, node) => handleSelectCommit(node.id)}
          onPaneClick={() => {
            if (!compareMode) {
              setSelectedOid(null)
            }
          }}
          proOptions={{ hideAttribution: true }}>
          <Background gap={20} size={1} />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              const entry = entryByOid.get(node.id)
              if (entry?.isHead) return '#1a7d4f'
              if (currentBranchOids.has(node.id)) return '#1a9c6b'
              return '#c2c9d1'
            }}
            nodeStrokeWidth={2}
            style={{ width: 140, height: 90 }}
          />
        </ReactFlow>
      ) : (
        <TimelineWrap
          onClick={() => {
            if (!compareMode) {
              setSelectedOid(null)
            }
          }}>
          {timelineGroups.map(([day, dayEntries]) => (
            <TimelineDay key={day}>
              <TimelineDayLabel>{day}</TimelineDayLabel>
              {dayEntries.map((entry) => {
                const isCurrentBranch = currentBranchOids.has(entry.oid)
                return (
                  <TimelineCard
                    key={entry.oid}
                    $selected={!compareMode && entry.oid === selectedOid}
                    $head={entry.isHead}
                    $currentBranch={isCurrentBranch}
                    onClick={(event) => {
                      event.stopPropagation()
                      handleSelectCommit(entry.oid)
                    }}>
                    <CardHeader>
                      <CardTime>{dayjs(entry.timestamp * 1000).format('HH:mm')}</CardTime>
                      <Space size={4}>
                        {entry.isHead ? (
                          <CurrentVersionChip>{t('git.currentVersion', '当前')}</CurrentVersionChip>
                        ) : null}
                        {compareMode && compareSelection.includes(entry.oid) ? (
                          <CompareTagChip>{compareSelection.indexOf(entry.oid) === 0 ? 'A' : 'B'}</CompareTagChip>
                        ) : null}
                        <CardDot
                          $kind={
                            entry.isHead
                              ? 'head'
                              : isCurrentBranch
                                ? 'currentBranch'
                                : entry.refs.length > 0
                                  ? 'ref'
                                  : 'plain'
                          }
                        />
                      </Space>
                    </CardHeader>
                    <CardMessage title={entry.message}>{entry.message || '(无提交信息)'}</CardMessage>
                    <TimelineMeta>
                      {entry.author} · {entry.oid.slice(0, 7)}
                    </TimelineMeta>
                  </TimelineCard>
                )
              })}
            </TimelineDay>
          ))}
        </TimelineWrap>
      )}
    </CanvasWrap>
  )
  const detailSidebar =
    !compareMode && selectedEntry ? (
      <DetailSidebar>
        <DetailHeader>
          <Typography.Text strong style={{ fontSize: 14, lineHeight: 1.45 }}>
            {selectedEntry.message || '(无提交信息)'}
          </Typography.Text>
          <DetailMeta>
            {selectedEntry.author} · {dayjs(selectedEntry.timestamp * 1000).format('YYYY-MM-DD HH:mm')} ·{' '}
            {selectedEntry.oid.slice(0, 7)}
          </DetailMeta>
        </DetailHeader>
        <DetailCounts>
          <CountChip $tone="added">
            <PlusCircle size={13} /> {t('git.diff.added', '新增')} {addedCount}
          </CountChip>
          <CountChip $tone="modified">
            <PencilSimple size={13} /> {t('git.diff.modified', '修改')} {modifiedCount}
          </CountChip>
          <CountChip $tone="deleted">
            <MinusCircle size={13} /> {t('git.diff.deleted', '删除')} {deletedCount}
          </CountChip>
        </DetailCounts>
        <DetailFiles>
          {detailLoading ? (
            <Spin size="small" style={{ margin: '16px auto', display: 'block' }} />
          ) : (
            <GitFileTree
              files={detailFiles}
              showStats
              actions={detailFileActions}
              onSelectFile={(file) => handleShowFileDiff(file as GitDiffFileEntry)}
              emptyText={t('git.no_diff', '无差异输出')}
            />
          )}
        </DetailFiles>
        <DetailActions>
          <Tooltip
            title={
              selectedEntry.isHead
                ? t('git.resetHead.tip', '放弃当前工作区里尚未提交的所有更改')
                : t('git.reset.tip', '强制回退到此版本，丢弃之后提交（自动建备份分支）')
            }>
            <Button
              size="small"
              block
              danger
              icon={<ClockCounterClockwise size={13} />}
              disabled={busy}
              onClick={() => onReset(selectedEntry.oid, selectedEntry.isHead)}>
              {selectedEntry.isHead ? t('git.resetHead.btn', '放弃当前所有更改') : t('git.reset.btn', '回到此版本')}
            </Button>
          </Tooltip>
        </DetailActions>
      </DetailSidebar>
    ) : null

  if (entries.length === 0) {
    return (
      <EmptyWrap>
        <Empty
          description={
            dirtyCount > 0
              ? t('git.emptyWithDirty', {
                  defaultValue: '还没有任何存档版本；当前有 {{count}} 项更改，点击下方立即创建第一个存档',
                  count: dirtyCount
                })
              : t('git.no_history', '还没有任何存档版本')
          }
          image={Empty.PRESENTED_IMAGE_SIMPLE}>
          {dirtyCount > 0 && onQuickArchive ? (
            <Button type="primary" loading={busy} onClick={onQuickArchive}>
              {t('git.quickArchive', '立即存档')}
            </Button>
          ) : null}
        </Empty>
      </EmptyWrap>
    )
  }

  return (
    <TreeRoot>
      <TreeToolbar>
        <Segmented
          size="small"
          value={viewMode}
          onChange={(value) => setViewMode(value as ViewMode)}
          options={[
            { label: t('git.view.graph', '关系图'), value: 'graph' },
            { label: t('git.view.timeline', '时间轴'), value: 'timeline' }
          ]}
        />
        <Button
          size="small"
          type={compareMode ? 'primary' : 'default'}
          onClick={() => {
            setCompareMode((value) => !value)
            setCompareSelection([])
          }}>
          {compareMode ? t('git.compare.exit', '退出对比') : t('git.compare.enter', '对比')}
        </Button>
        {compareMode ? (
          <CompareHint>
            {t('git.compare.hint', {
              defaultValue: '点选两个版本进行对比（已选 {{count}}/2）',
              count: compareSelection.length
            })}
          </CompareHint>
        ) : null}
        <ToolbarSpacer />
        {dirtyCount > 0 ? (
          <>
            <DirtyBadge>
              {t('git.dirtyCount', { defaultValue: '{{count}} 项更改未存档', count: dirtyCount })}
            </DirtyBadge>
            {onQuickArchive ? (
              <Button size="small" type="primary" loading={busy} onClick={onQuickArchive}>
                {t('git.quickArchive', '立即存档')}
              </Button>
            ) : null}
          </>
        ) : (
          <CleanBadge>{t('git.allArchived', '所有更改已存档')}</CleanBadge>
        )}
      </TreeToolbar>

      <MainArea>
        {detailSidebar ? (
          <Splitter style={{ width: '100%', height: '100%' }}>
            <Splitter.Panel defaultSize="64%" min="42%" max="76%">
              {versionCanvas}
            </Splitter.Panel>
            <Splitter.Panel defaultSize="36%" min={420} max="58%">
              {detailSidebar}
            </Splitter.Panel>
          </Splitter>
        ) : (
          versionCanvas
        )}
      </MainArea>

      <Modal
        title={
          diffModal ? (
            <DiffModalTitle>
              <FileStatusIcon $status={diffModal.file.status}>
                {diffModal.file.status === 'added' ? (
                  <PlusCircle size={15} />
                ) : diffModal.file.status === 'deleted' ? (
                  <MinusCircle size={15} />
                ) : (
                  <PencilSimple size={15} />
                )}
              </FileStatusIcon>
              <span>{diffModal.file.path}</span>
              <DiffModalStat>
                {diffModal.file.binary
                  ? `${formatBytes(diffModal.file.sizeFrom)} → ${formatBytes(diffModal.file.sizeTo)}`
                  : `+${diffModal.file.additions} / -${diffModal.file.deletions}`}
              </DiffModalStat>
            </DiffModalTitle>
          ) : (
            ''
          )
        }
        open={Boolean(diffModal)}
        footer={null}
        width="min(1200px, 92vw)"
        style={{ top: 32 }}
        onCancel={() => setDiffModal(null)}>
        {diffModal?.loading ? (
          <Spin style={{ margin: '48px auto', display: 'block' }} />
        ) : diffModal?.file.binary ? (
          <DiffModalBody style={{ padding: 16, textAlign: 'center', color: 'var(--color-text-3)' }}>
            {diffModal.left}
          </DiffModalBody>
        ) : diffModal ? (
          <SideBySideDiffView
            leftTitle={
              selectedEntry?.parents[0]
                ? `${t('git.diffLeft', '上一版')} (${selectedEntry.parents[0].slice(0, 7)})`
                : t('git.diffLeftNone', '（首个版本，无上一版）')
            }
            rightTitle={`${t('git.diffRight', '该版本')} (${selectedEntry?.oid.slice(0, 7) || ''})`}
            leftContent={diffModal.left}
            rightContent={diffModal.right}
          />
        ) : null}
      </Modal>

      <Modal
        title={t('git.compare.title', '存档对比')}
        open={compareMode && compareSelection.length === 2}
        footer={null}
        width={720}
        onCancel={() => {
          setCompareSelection([])
          setCompareResult(null)
        }}>
        {compareLoading ? (
          <Spin style={{ margin: '32px auto', display: 'block' }} />
        ) : compareResult ? (
          <>
            <CompareHeader>
              <CompareSide>
                <strong>A</strong> {dayjs(compareResult.from.timestamp * 1000).format('YYYY-MM-DD HH:mm')} ·{' '}
                {compareResult.from.message}
              </CompareSide>
              <CompareSide>
                <strong>B</strong> {dayjs(compareResult.to.timestamp * 1000).format('YYYY-MM-DD HH:mm')} ·{' '}
                {compareResult.to.message}
              </CompareSide>
              <DetailCounts style={{ marginTop: 8 }}>
                <CountChip $tone="added">
                  <PlusCircle size={13} /> {t('git.diff.added', '新增')}{' '}
                  {visibleCompareFiles.filter((file) => file.status === 'added').length}
                </CountChip>
                <CountChip $tone="modified">
                  <PencilSimple size={13} /> {t('git.diff.modified', '修改')}{' '}
                  {visibleCompareFiles.filter((file) => file.status !== 'added' && file.status !== 'deleted').length}
                </CountChip>
                <CountChip $tone="deleted">
                  <MinusCircle size={13} /> {t('git.diff.deleted', '删除')}{' '}
                  {visibleCompareFiles.filter((file) => file.status === 'deleted').length}
                </CountChip>
              </DetailCounts>
            </CompareHeader>
            <CompareFiles>
              <GitFileTree files={compareResult.files} showStats emptyText={t('git.no_diff', '无差异输出')} />
            </CompareFiles>
          </>
        ) : null}
      </Modal>
    </TreeRoot>
  )
}

const TreeRoot = styled.div`
  flex: 1; min-height: 0; display: flex; flex-direction: column;
`

const TreeToolbar = styled.div`
  display: flex; align-items: center; gap: 10px; padding: 10px 14px;
  border-bottom: 1px solid var(--color-border);
`

const CompareHint = styled.span`
  font-size: 12px; color: var(--color-text-3); padding: 2px 10px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 8%, transparent);
`

const ToolbarSpacer = styled.span`
  flex: 1;
`

const DirtyBadge = styled.span`
  display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #b96a16; padding: 3px 10px;
  border-radius: 999px; background: rgba(217, 130, 43, 0.12);

  &::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #d9822b; }
`

const CleanBadge = styled.span`
  display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: #157a53; padding: 3px 10px;
  border-radius: 999px; background: rgba(26, 156, 107, 0.1);

  &::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: #1a9c6b; }
`

const MainArea = styled.div`
  flex: 1; min-height: 0; display: flex;

  .ant-splitter { min-width: 0; min-height: 0; }

  .ant-splitter-panel { min-width: 0; min-height: 0; overflow: hidden; }
`

const CanvasWrap = styled.div`
  flex: 1; min-width: 0; min-height: 0; position: relative;
`

const CardShell = styled.div<{ $selected: boolean; $head: boolean; $currentBranch: boolean }>`
  width: ${CARD_WIDTH}px;
  min-height: ${CARD_HEIGHT}px;
  padding: 9px 11px; border-radius: 8px;
  background: ${(props) =>
    props.$head
      ? 'color-mix(in srgb, #1a9c6b 8%, var(--color-background))'
      : props.$currentBranch
        ? 'color-mix(in srgb, #1a9c6b 5%, var(--color-background))'
        : 'var(--color-background, #fff)'};
  border: ${(props) => (props.$head ? '2px' : '1.5px')} solid
    ${(props) =>
      props.$selected
        ? '#2f6fed'
        : props.$head
          ? '#1a7d4f'
          : props.$currentBranch
            ? 'color-mix(in srgb, #1a9c6b 68%, var(--color-border))'
            : 'var(--color-border)'};
  box-shadow: ${(props) =>
    props.$selected
      ? '0 0 0 3px rgba(47, 111, 237, 0.16), 0 8px 22px rgba(47, 111, 237, 0.16)'
      : props.$head
        ? '0 0 0 3px rgba(26, 156, 107, 0.16), 0 8px 22px rgba(26, 156, 107, 0.16)'
        : props.$currentBranch
          ? '0 4px 12px rgba(26, 156, 107, 0.12)'
          : '0 1px 3px rgba(0, 0, 0, 0.05)'};
  cursor: pointer; display: flex; flex-direction: column; gap: 4px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;

  &:hover {
    border-color: ${(props) =>
      props.$selected ? '#2f6fed' : 'color-mix(in srgb, var(--color-primary) 55%, var(--color-border))'};
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.1); transform: translateY(-1px);
  }
`

const CardHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between;
`

const CardStatus = styled.span`
  display: inline-flex; align-items: center; gap: 5px; flex-shrink: 0;
`

const CurrentVersionChip = styled.span`
  display: inline-flex; align-items: center; height: 16px; padding: 0 6px; border-radius: 999px;
  color: #0f6b3e; background: rgba(26, 156, 107, 0.14); font-size: 10px; font-weight: 700;
`

const CardTime = styled.span`
  font-size: 11px; color: var(--color-text-3);
`

const CardDot = styled.span<{ $kind: 'head' | 'currentBranch' | 'ref' | 'plain' }>`
  width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0;
  background: ${(props) =>
    props.$kind === 'head'
      ? '#1a7d4f'
      : props.$kind === 'currentBranch' || props.$kind === 'ref'
        ? '#1a9c6b'
        : '#c2c9d1'};
  ${(props) =>
    props.$kind === 'head'
      ? 'box-shadow: 0 0 0 3px rgba(26, 156, 107, 0.18);'
      : props.$kind === 'currentBranch'
        ? 'box-shadow: 0 0 0 3px rgba(26, 156, 107, 0.16);'
        : ''}
`

const CardMessage = styled.div`
  font-size: 12px; line-height: 1.45; color: var(--color-text); display: -webkit-box; -webkit-line-clamp: 2;
  -webkit-box-orient: vertical; overflow: hidden; word-break: break-all;
`

const CardChips = styled.div`
  display: flex; gap: 4px; flex-wrap: wrap;
`

const RefChip = styled.span<{ $kind: 'head' | 'branch' | 'remote' | 'tag' }>`
  display: inline-flex; align-items: center; gap: 2px; font-size: 10px; line-height: 15px; padding: 0 5px;
  border-radius: 7px; color: #fff; max-width: 150px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap;
  background: ${(props) =>
    props.$kind === 'head'
      ? 'var(--color-primary)'
      : props.$kind === 'tag'
        ? '#d9822b'
        : props.$kind === 'remote'
          ? '#6b7b8c'
          : '#1a9c6b'};
`

const CompareTagChip = styled.span`
  font-size: 10px; font-weight: 700; line-height: 15px; padding: 0 6px; border-radius: 7px; color: #fff;
  background: var(--color-primary);
`

const TimelineWrap = styled.div`
  position: absolute; inset: 0; overflow: auto; padding: 12px 16px;
`

// 时间轴：左侧竖向轨道 + 悬浮日期标签，卡片限宽提升可读性
const TimelineDay = styled.div`
  position: relative; margin-bottom: 18px; max-width: 720px; padding-left: 22px;

  &::before {
    content: ''; position: absolute; left: 5px; top: 30px; bottom: 0; width: 2px; border-radius: 1px;
    background: color-mix(in srgb, var(--color-primary) 14%, var(--color-border));
  }
`

const TimelineDayLabel = styled.div`
  position: sticky; top: -16px; z-index: 2; display: flex; align-items: center; gap: 8px;
  margin: 0 0 8px -22px; padding: 6px 0; font-size: 12px; font-weight: 600; letter-spacing: 0;
  color: var(--color-text-2); background: var(--color-background);

  &::before {
    content: ''; width: 12px; height: 12px; border-radius: 50%;
    border: 3px solid color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
    background: var(--color-background); box-sizing: border-box;
  }
`

const TimelineCard = styled.div<{ $selected: boolean; $head: boolean; $currentBranch: boolean }>`
  padding: 10px 12px; margin-bottom: 8px; border-radius: 8px;
  border: 1.5px solid
    ${(props) =>
      props.$selected
        ? '#2f6fed'
        : props.$head
          ? '#1a7d4f'
          : props.$currentBranch
            ? 'color-mix(in srgb, #1a9c6b 68%, var(--color-border))'
            : 'var(--color-border)'};
  cursor: pointer;
  background: ${(props) =>
    props.$head
      ? 'color-mix(in srgb, #1a9c6b 8%, var(--color-background))'
      : props.$currentBranch
        ? 'color-mix(in srgb, #1a9c6b 5%, var(--color-background))'
        : 'var(--color-background)'};
  box-shadow: ${(props) =>
    props.$selected
      ? '0 0 0 3px rgba(47, 111, 237, 0.14), 0 8px 18px rgba(47, 111, 237, 0.14)'
      : props.$head
        ? '0 0 0 3px rgba(26, 156, 107, 0.14), 0 8px 18px rgba(26, 156, 107, 0.12)'
        : props.$currentBranch
          ? '0 4px 12px rgba(26, 156, 107, 0.1)'
          : 'none'};
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;

  &:hover {
    border-color: ${(props) =>
      props.$selected ? '#2f6fed' : 'color-mix(in srgb, var(--color-primary) 55%, var(--color-border))'};
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08); transform: translateY(-1px);
  }
`

const TimelineMeta = styled.div`
  margin-top: 4px; font-size: 11px; color: var(--color-text-3);
  font-family: var(--code-font-family, monospace);
`

// 追光式右侧详情栏：选中版本后在画布右侧展开
const DetailSidebar = styled.div`
  width: 100%; height: 100%; border-left: 1px solid var(--color-border); display: flex;
  flex-direction: column; min-height: 0; min-width: 0;
  background: color-mix(in srgb, var(--color-list-item) 26%, var(--color-background));
`

const DetailHeader = styled.div`
  display: flex; flex-direction: column; gap: 3px; padding: 14px 16px 6px;
`

const DetailActions = styled.div`
  display: flex; gap: 8px; padding: 8px 12px; border-top: 1px solid var(--color-border);
`

const DiffModalTitle = styled.div`
  display: flex; align-items: center; gap: 6px; min-width: 0;

  > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`

const DiffModalStat = styled.span`
  flex-shrink: 0; font-size: 12px; font-weight: 400; color: var(--color-text-3);
  font-family: var(--code-font-family, monospace);
`

const DiffModalBody = styled.div`
  max-height: calc(100vh - 220px); overflow: auto; border: 1px solid var(--color-border); border-radius: 8px;
  font-family: var(--code-font-family, monospace); font-size: 12px; line-height: 1.55;
`

const DetailMeta = styled.span`
  font-size: 11px; color: var(--color-text-3);
`

const DetailCounts = styled.div`
  display: flex; gap: 8px; padding: 4px 12px;
`

const CountChip = styled.span<{ $tone: 'added' | 'modified' | 'deleted' }>`
  display: inline-flex; align-items: center; gap: 3px; font-size: 12px; padding: 2px 9px;
  border-radius: 999px;
  color: ${(props) => (props.$tone === 'added' ? '#157a53' : props.$tone === 'deleted' ? '#a83226' : '#1f5cc9')};
  background: ${(props) =>
    props.$tone === 'added'
      ? 'rgba(26, 156, 107, 0.1)'
      : props.$tone === 'deleted'
        ? 'rgba(192, 57, 43, 0.1)'
        : 'rgba(47, 111, 237, 0.1)'};
`

const DetailFiles = styled.div`
  flex: 1; min-height: 60px; overflow: hidden; padding: 4px 10px 10px;
`

const FileStatusIcon = styled.span<{ $status: string }>`
  display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px;
  border-radius: 6px; flex-shrink: 0;
  color: ${(props) => (props.$status === 'added' ? '#1a9c6b' : props.$status === 'deleted' ? '#c0392b' : '#2f6fed')};
  background: ${(props) =>
    props.$status === 'added'
      ? 'rgba(26, 156, 107, 0.1)'
      : props.$status === 'deleted'
        ? 'rgba(192, 57, 43, 0.1)'
        : 'rgba(47, 111, 237, 0.1)'};
`

const EmptyWrap = styled.div`
  flex: 1; display: flex; align-items: center; justify-content: center;
`

const CompareHeader = styled.div`
  margin-bottom: 12px;
`

const CompareSide = styled.div`
  font-size: 12px; color: var(--color-text-2); margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap;

  strong { display: inline-block; width: 18px; color: var(--color-primary); }
`

const CompareFiles = styled.div`
  border: 1px solid var(--color-border); border-radius: 8px; max-height: min(420px, 54vh); overflow: hidden;
`

export default GitVersionTree
