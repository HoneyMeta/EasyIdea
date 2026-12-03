import { File, FolderSimple, MinusCircle, PencilSimple, PlusCircle } from '@phosphor-icons/react'
import { Button, Tag, Tooltip, Tree } from 'antd'
import type { DataNode } from 'antd/es/tree'
import type { FC, Key, ReactNode } from 'react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface GitFileTreeEntry {
  path: string
  status?: string
  summary?: string
  additions?: number
  deletions?: number
  binary?: boolean
  sizeFrom?: number | null
  sizeTo?: number | null
  staged?: boolean
  unstaged?: boolean
  untracked?: boolean
  renamedFrom?: string
}

export interface GitFileTreeAction {
  key: string
  label: ReactNode
  tooltip: ReactNode
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean | ((entry: GitFileTreeEntry) => boolean)
  onClick: (entry: GitFileTreeEntry) => void
}

interface GitFileTreeProps {
  files: GitFileTreeEntry[]
  selectedPath?: string | null
  showStats?: boolean
  showStageState?: boolean
  actions?: GitFileTreeAction[]
  onSelectFile?: (entry: GitFileTreeEntry) => void
  emptyText?: ReactNode
}

interface TreeBuildNode {
  key: string
  name: string
  children: Map<string, TreeBuildNode>
  file?: GitFileTreeEntry
  isLeaf?: boolean
}

interface GitTreeDataNode extends DataNode {
  key: string
  title: string
  name: string
  file?: GitFileTreeEntry
  children?: GitTreeDataNode[]
  isLeaf?: boolean
}

const HIDDEN_FILE_PREFIXES = ['.agents/', '.claude/', '.codex/']

const HIDDEN_FILE_EXACT = new Set(['.agents', '.claude', '.codex', '.easyidea'])
const VISIBLE_EASYIDEA_PROJECT_DATA_FILES = new Set(['.easyidea/db_backup.json'])

function normalizeGitTreePath(value?: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
}

export function shouldHideEasyIdeaSystemGitFile(filePath?: string): boolean {
  const normalized = normalizeGitTreePath(filePath)
  if (!normalized) {
    return false
  }
  const lowerPath = normalized.toLowerCase()
  if (VISIBLE_EASYIDEA_PROJECT_DATA_FILES.has(lowerPath)) {
    return false
  }
  return (
    HIDDEN_FILE_EXACT.has(lowerPath) ||
    HIDDEN_FILE_PREFIXES.some((prefix) => lowerPath.startsWith(prefix)) ||
    lowerPath.startsWith('.easyidea/')
  )
}

export function filterVisibleGitFiles<T extends { path?: string; renamedFrom?: string }>(files: T[]): T[] {
  return files.filter(
    (file) =>
      !shouldHideEasyIdeaSystemGitFile(file.path) &&
      (!file.renamedFrom || !shouldHideEasyIdeaSystemGitFile(file.renamedFrom))
  )
}

export function summarizeEasyIdeaSystemGitFiles<T extends { path?: string; renamedFrom?: string }>(files: T[]): number {
  return files.length - filterVisibleGitFiles(files).length
}

function getFileName(filePath: string): string {
  const parts = normalizeGitTreePath(filePath).split('/')
  return parts[parts.length - 1] || filePath
}

function toDataNodes(nodes: Iterable<TreeBuildNode>): GitTreeDataNode[] {
  return Array.from(nodes)
    .sort((left, right) => {
      if (left.isLeaf !== right.isLeaf) {
        return left.isLeaf ? 1 : -1
      }
      return left.key.localeCompare(right.key)
    })
    .map((node) => ({
      key: node.key,
      title: node.name,
      name: node.name,
      file: node.file,
      isLeaf: node.isLeaf,
      children: node.children.size > 0 ? toDataNodes(node.children.values()) : undefined
    }))
}

function formatFileStats(file: GitFileTreeEntry): string {
  if (file.binary) {
    return 'binary'
  }
  if (typeof file.additions === 'number' || typeof file.deletions === 'number') {
    return `+${file.additions ?? 0} / -${file.deletions ?? 0}`
  }
  return ''
}

function getStatusTone(status: string): 'added' | 'deleted' | 'modified' {
  if (status === 'added' || status === 'untracked') return 'added'
  if (status === 'deleted') return 'deleted'
  return 'modified'
}

function getStatusIcon(status: string): ReactNode {
  const tone = getStatusTone(status)
  if (tone === 'added') return <PlusCircle size={14} />
  if (tone === 'deleted') return <MinusCircle size={14} />
  return <PencilSimple size={14} />
}

function getEntryStatus(file: GitFileTreeEntry): string {
  return file.status || file.summary || (file.untracked ? 'untracked' : 'modified')
}

function buildTreeNodes(files: GitFileTreeEntry[]): GitTreeDataNode[] {
  const root = new Map<string, TreeBuildNode>()
  const sortedFiles = [...files].sort((left, right) => left.path.localeCompare(right.path))

  for (const file of sortedFiles) {
    const normalizedPath = normalizeGitTreePath(file.path)
    const segments = normalizedPath.split('/').filter(Boolean)
    let currentLevel = root
    let currentKey = ''

    segments.forEach((segment, index) => {
      currentKey = currentKey ? `${currentKey}/${segment}` : segment
      const isLeaf = index === segments.length - 1
      let node = currentLevel.get(segment)
      if (!node) {
        node = {
          key: currentKey,
          name: segment,
          children: new Map<string, TreeBuildNode>(),
          file: isLeaf ? file : undefined,
          isLeaf
        }
        currentLevel.set(segment, node)
      }
      if (isLeaf) {
        node.file = file
        node.name = segment
      } else {
        currentLevel = node.children
      }
    })
  }

  return toDataNodes(root.values())
}

function collectFolderKeys(nodes: GitTreeDataNode[], keys = new Set<string>()): Set<string> {
  for (const node of nodes) {
    if (!node.isLeaf) {
      keys.add(String(node.key))
    }
    if (node.children?.length) {
      collectFolderKeys(node.children, keys)
    }
  }
  return keys
}

const FolderNode: FC<{ name: string }> = memo(({ name }) => (
  <FolderTitle>
    <FolderSimple size={15} weight="fill" />
    <span>{name}</span>
  </FolderTitle>
))
FolderNode.displayName = 'FolderNode'

const FileNode: FC<{
  file: GitFileTreeEntry
  selected: boolean
  showStats: boolean
  showStageState: boolean
  actions?: GitFileTreeAction[]
  onSelectFile?: (entry: GitFileTreeEntry) => void
  t: ReturnType<typeof useTranslation>['t']
}> = memo(({ file, selected, showStats, showStageState, actions, onSelectFile, t }) => {
  const status = getEntryStatus(file)
  const tone = getStatusTone(status)
  return (
    <FileTitle $selected={selected} onClick={() => onSelectFile?.(file)}>
      <FileMeta>
        <FileStatusIcon $tone={tone}>{getStatusIcon(status)}</FileStatusIcon>
        <FileName $tone={tone} title={file.path}>
          <File size={13} />
          {getFileName(file.path)}
        </FileName>
      </FileMeta>
      <FileTail>
        {showStageState && file.staged ? <Tag color="green">{t('git.kept', '已保留')}</Tag> : null}
        {showStats ? <StatsText>{formatFileStats(file)}</StatsText> : null}
        {actions?.map((action) => (
          <Tooltip key={action.key} title={action.tooltip}>
            <Button
              size="small"
              type="text"
              danger={action.danger}
              disabled={typeof action.disabled === 'function' ? action.disabled(file) : action.disabled}
              icon={action.icon}
              onClick={(event) => {
                event.stopPropagation()
                action.onClick(file)
              }}>
              {action.label}
            </Button>
          </Tooltip>
        ))}
      </FileTail>
    </FileTitle>
  )
})
FileNode.displayName = 'FileNode'

const GitFileTree: FC<GitFileTreeProps> = ({
  files,
  selectedPath,
  showStats = true,
  showStageState = false,
  actions,
  onSelectFile,
  emptyText
}) => {
  const { t } = useTranslation()
  const treeHostRef = useRef<HTMLDivElement | null>(null)
  const expansionTouchedRef = useRef(false)
  const [expandedKeys, setExpandedKeys] = useState<Key[]>([])
  const [treeHeight, setTreeHeight] = useState(360)
  const visibleFiles = useMemo(() => filterVisibleGitFiles(files), [files])
  const hiddenCount = files.length - visibleFiles.length
  const treeData = useMemo(() => buildTreeNodes(visibleFiles), [visibleFiles])
  const initialExpandedKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const file of visibleFiles) {
      const parts = normalizeGitTreePath(file.path).split('/')
      if (parts.length > 1) {
        keys.add(parts[0])
      }
    }
    return Array.from(keys)
  }, [visibleFiles])
  const validFolderKeys = useMemo(() => collectFolderKeys(treeData), [treeData])

  useEffect(() => {
    setExpandedKeys((currentKeys) => {
      if (!expansionTouchedRef.current) {
        return initialExpandedKeys
      }
      return currentKeys.filter((key) => validFolderKeys.has(String(key)))
    })
  }, [initialExpandedKeys, validFolderKeys])

  useLayoutEffect(() => {
    const host = treeHostRef.current
    if (!host) {
      return
    }

    const updateHeight = () => {
      const nextHeight = Math.floor(host.getBoundingClientRect().height)
      if (nextHeight > 0) {
        setTreeHeight(Math.max(160, nextHeight))
      }
    }

    updateHeight()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateHeight)
      return () => window.removeEventListener('resize', updateHeight)
    }

    const observer = new ResizeObserver(updateHeight)
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const handleExpand = useCallback((nextExpandedKeys: Key[]) => {
    expansionTouchedRef.current = true
    setExpandedKeys(nextExpandedKeys)
  }, [])

  const renderTitle = useCallback(
    (node: DataNode) => {
      const treeNode = node as GitTreeDataNode
      if (!treeNode.isLeaf) {
        return <FolderNode name={treeNode.name} />
      }
      if (!treeNode.file) {
        return null
      }
      return (
        <FileNode
          file={treeNode.file}
          selected={selectedPath === treeNode.file.path}
          showStats={showStats}
          showStageState={showStageState}
          actions={actions}
          onSelectFile={onSelectFile}
          t={t}
        />
      )
    },
    [actions, onSelectFile, selectedPath, showStageState, showStats, t]
  )

  if (visibleFiles.length === 0) {
    return (
      <EmptyTree>
        {emptyText ?? t('git.no_changes', '没有变更')}
        {hiddenCount > 0 ? (
          <SystemHidden>{t('git.systemFilesHidden', 'EasyIdea 系统技能文件已隐藏')}</SystemHidden>
        ) : null}
      </EmptyTree>
    )
  }

  return (
    <TreeWrap>
      {hiddenCount > 0 ? (
        <SystemHidden>{t('git.systemFilesHidden', 'EasyIdea 系统技能文件已隐藏')}</SystemHidden>
      ) : null}
      <VirtualTreeHost ref={treeHostRef}>
        <Tree
          treeData={treeData}
          titleRender={renderTitle}
          expandedKeys={expandedKeys}
          onExpand={handleExpand}
          autoExpandParent={false}
          height={treeHeight}
          virtual
          blockNode
          selectable={false}
          showIcon={false}
        />
      </VirtualTreeHost>
    </TreeWrap>
  )
}

const TreeWrap = styled.div`
  height: 100%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: 6px 8px;

  .ant-tree { background: transparent; }

  .ant-tree-treenode { align-items: center; width: 100%; }

  .ant-tree-node-content-wrapper { min-width: 0; flex: 1; padding: 0; }

  .ant-tree-title { display: block; min-width: 0; }
`

const VirtualTreeHost = styled.div`
  flex: 1; min-height: 0; overflow: hidden;
`

const FolderTitle = styled.span`
  display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--color-text-2);
  font-size: 12px; font-weight: 600;
`

const FileTitle = styled.div<{ $selected: boolean }>`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; width: 100%;
  padding: 4px 6px; border-radius: 6px;
  background: ${({ $selected }) => ($selected ? 'var(--color-primary-bg)' : 'transparent')};

  &:hover { background: color-mix(in srgb, var(--color-primary) 7%, transparent); }
`

const FileMeta = styled.span`
  min-width: 0; display: inline-flex; align-items: center; gap: 6px;
`

const FileStatusIcon = styled.span<{ $tone: 'added' | 'deleted' | 'modified' }>`
  display: inline-flex;
  color: ${({ $tone }) => ($tone === 'added' ? '#1a9c6b' : $tone === 'deleted' ? '#c0392b' : '#2f6fed')};
`

const FileName = styled.span<{ $tone: 'added' | 'deleted' | 'modified' }>`
  min-width: 0; display: inline-flex; align-items: center; gap: 4px;
  font-family: var(--code-font-family, monospace); font-size: 12px; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis;
  color: ${({ $tone }) => ($tone === 'added' ? '#1a7d4f' : $tone === 'deleted' ? '#b3261e' : 'var(--color-text)')};
  text-decoration: ${({ $tone }) => ($tone === 'deleted' ? 'line-through' : 'none')};
`

const FileTail = styled.span`
  flex-shrink: 0; display: inline-flex; align-items: center; gap: 4px;
`

const StatsText = styled.span`
  min-width: 62px; text-align: right; color: var(--color-text-3);
  font-family: var(--code-font-family, monospace); font-size: 11px;
`

const EmptyTree = styled.div`
  padding: 18px 12px; color: var(--color-text-3); font-size: 12px;
`

const SystemHidden = styled.div`
  margin: 4px 6px 8px; padding: 5px 8px; border-radius: 6px; color: var(--color-text-3);
  background: var(--color-list-item); font-size: 12px;
`

export default GitFileTree
