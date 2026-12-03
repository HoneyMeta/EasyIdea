import { ArrowsClockwise, CaretRight, Download, FilePlus, FolderPlus, Pencil, Trash } from '@phosphor-icons/react'
import type { CodingWorkspaceKind } from '@renderer/types/easyidea'
import type { NotesTreeNode } from '@renderer/types/note'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { MenuProps } from 'antd'
import { App, Dropdown, Input } from 'antd'
import type {
  DragEvent as ReactDragEvent,
  FC,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode
} from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  collapseNestedSelectionPaths,
  flattenVisibleTreeNodes,
  getFileNameFromPath,
  normalizeTreePath,
  type TreeSelectionOptions
} from './treeUtils'

interface ProjectExplorerTreeProps {
  selectionMode: 'single' | 'multiple'
  fileTree: NotesTreeNode[]
  expandedKeys: string[]
  selectedPaths: string[]
  primarySelectedPath?: string | null
  loadingPath?: string | null
  workspaceRoot?: string | null
  workspaceKind?: CodingWorkspaceKind | 'local'
  autoRevealPath?: string | null
  onExpand: (keys: string[]) => void
  onSelect: (path: string, options?: TreeSelectionOptions) => void
  onClearSelection?: () => void
  onDelete: (paths: string[]) => void
  onRename?: (path: string, newName: string) => void
  onNewFile?: (parentPath: string) => void
  onNewFolder?: (parentPath: string) => void
  onPaste?: (path?: string) => void
  onCopy?: (paths: string[]) => void
  onCopyPath?: (paths: string[]) => void
  onOpenInExplorer?: (path: string) => void
  onOpenInIde?: (path: string) => void
  onOpen?: (path: string, options?: TreeSelectionOptions) => void
  onDownload?: (paths: string[]) => void
  onMove?: (sourcePaths: string[], targetFolderPath: string) => void | Promise<void>
  getExtraNodeMenuItems?: (context: {
    node: NotesTreeNode
    selectionPaths: string[]
    workspaceKind: CodingWorkspaceKind | 'local'
  }) => MenuProps['items']
  getExtraBlankMenuItems?: (context: {
    workspaceRoot?: string | null
    workspaceKind: CodingWorkspaceKind | 'local'
  }) => MenuProps['items']
  renderFileIcon: (fileName: string, isFolder: boolean, expanded?: boolean) => ReactNode
  /** IntelliJ 式 git 状态着色：untracked=红、added=绿、modified=蓝，返回 undefined 用默认色 */
  getGitStatus?: (path: string) => 'untracked' | 'added' | 'modified' | 'deleted' | undefined
}

type MenuItems = NonNullable<MenuProps['items']>
type MenuItem = MenuItems[number]

interface VisibleTreeRow {
  node: NotesTreeNode
  level: number
}

function compactMenuItems(items: Array<MenuItem | null | false | undefined>): MenuItems {
  return items.filter(Boolean) as MenuItems
}

function flattenVisibleTreeRows(nodes: NotesTreeNode[], expandedPaths: string[], level: number = 0): VisibleTreeRow[] {
  const expandedSet = new Set(expandedPaths.map((entryPath) => normalizeTreePath(entryPath)))
  return nodes.flatMap((node) => {
    const normalizedPath = normalizeTreePath(node.externalPath)
    const children =
      node.children && expandedSet.has(normalizedPath)
        ? flattenVisibleTreeRows(node.children, expandedPaths, level + 1)
        : []
    return [{ node, level }, ...children]
  })
}

const ProjectExplorerTree: FC<ProjectExplorerTreeProps> = ({
  selectionMode,
  fileTree,
  expandedKeys,
  selectedPaths,
  primarySelectedPath,
  loadingPath,
  workspaceRoot,
  workspaceKind = 'local',
  autoRevealPath,
  onExpand,
  onSelect,
  onClearSelection,
  onDelete,
  onRename,
  onNewFile,
  onNewFolder,
  onPaste,
  onCopy,
  onCopyPath,
  onOpenInExplorer,
  onOpenInIde,
  onOpen,
  onDownload,
  onMove,
  getExtraNodeMenuItems,
  getExtraBlankMenuItems,
  renderFileIcon,
  getGitStatus
}) => {
  const { t } = useTranslation()
  const { message: messageApi } = App.useApp()
  const treeRootRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const [renamingPath, setRenamingPath] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [focusedPath, setFocusedPath] = useState<string | null>(primarySelectedPath || null)
  const normalizedExpandedKeys = useMemo(
    () => expandedKeys.map((entryPath) => normalizeTreePath(entryPath)),
    [expandedKeys]
  )
  const normalizedSelectedPathSet = useMemo(
    () => new Set(selectedPaths.map((entryPath) => normalizeTreePath(entryPath))),
    [selectedPaths]
  )
  const normalizedPrimarySelectedPath = normalizeTreePath(primarySelectedPath)
  const visibleNodes = useMemo(
    () => flattenVisibleTreeNodes(fileTree, normalizedExpandedKeys),
    [fileTree, normalizedExpandedKeys]
  )
  const visibleRows = useMemo(
    () => flattenVisibleTreeRows(fileTree, normalizedExpandedKeys),
    [fileTree, normalizedExpandedKeys]
  )
  const normalizedVisiblePaths = useMemo(
    () => visibleNodes.map((node) => normalizeTreePath(node.externalPath)),
    [visibleNodes]
  )
  const visibleRowIndexByPath = useMemo(
    () => new Map(visibleRows.map((row, index) => [normalizeTreePath(row.node.externalPath), index] as const)),
    [visibleRows]
  )
  const rowVirtualizer = useVirtualizer({
    count: visibleRows.length,
    getScrollElement: () => treeRootRef.current,
    estimateSize: () => 30,
    overscan: 8
  })

  useEffect(() => {
    if (!visibleNodes.length) {
      setFocusedPath(null)
      return
    }
    const preferredPath = normalizeTreePath(primarySelectedPath) || normalizeTreePath(focusedPath)
    if (preferredPath && normalizedVisiblePaths.includes(preferredPath)) {
      setFocusedPath(preferredPath)
      return
    }
    setFocusedPath(normalizedVisiblePaths[0])
  }, [focusedPath, normalizedVisiblePaths, primarySelectedPath, visibleNodes.length])

  useEffect(() => {
    const targetPath = normalizeTreePath(autoRevealPath)
    if (!targetPath) {
      return
    }
    const rowIndex = visibleRowIndexByPath.get(targetPath)
    if (rowIndex !== undefined) {
      rowVirtualizer.scrollToIndex(rowIndex, { align: 'auto' })
    }
    const element = itemRefs.current.get(targetPath)
    element?.scrollIntoView({ block: 'nearest' })
  }, [autoRevealPath, rowVirtualizer, visibleNodes, visibleRowIndexByPath])

  useEffect(() => {
    if (!renamingPath) {
      return
    }
    const exists = visibleNodes.some((node) => normalizeTreePath(node.externalPath) === normalizeTreePath(renamingPath))
    if (!exists) {
      setRenamingPath(null)
      setRenameValue('')
    }
  }, [renamingPath, visibleNodes])

  const setItemRef = useCallback((path: string, element: HTMLDivElement | null) => {
    const normalizedPath = normalizeTreePath(path)
    if (!element) {
      itemRefs.current.delete(normalizedPath)
      return
    }
    itemRefs.current.set(normalizedPath, element)
  }, [])

  const updateExpandedKeys = useCallback(
    (nextExpandedKeys: string[]) => {
      onExpand(Array.from(new Set(nextExpandedKeys.map((entryPath) => normalizeTreePath(entryPath)))))
    },
    [onExpand]
  )

  const collapseFolder = useCallback(
    (path: string) => {
      const normalizedPath = normalizeTreePath(path)
      updateExpandedKeys(
        normalizedExpandedKeys.filter((key) => key !== normalizedPath && !key.startsWith(`${normalizedPath}/`))
      )
    },
    [normalizedExpandedKeys, updateExpandedKeys]
  )

  const expandFolder = useCallback(
    (path: string) => {
      updateExpandedKeys([...normalizedExpandedKeys, normalizeTreePath(path)])
    },
    [normalizedExpandedKeys, updateExpandedKeys]
  )

  const startRename = useCallback(
    (path: string) => {
      setRenamingPath(path)
      setRenameValue(getFileNameFromPath(path))
    },
    [setRenamingPath]
  )

  const cancelRename = useCallback(() => {
    setRenamingPath(null)
    setRenameValue('')
  }, [])

  const handleRenameSubmit = useCallback(
    (path: string) => {
      const trimmed = renameValue.trim()
      if (trimmed && trimmed !== getFileNameFromPath(path)) {
        onRename?.(path, trimmed)
      }
      cancelRename()
    },
    [cancelRename, onRename, renameValue]
  )

  const getContextSelectionPaths = useCallback(
    (node: NotesTreeNode): string[] => {
      const normalizedNodePath = normalizeTreePath(node.externalPath)
      const includesNode = selectedPaths.some((entryPath) => normalizeTreePath(entryPath) === normalizedNodePath)
      if (selectionMode === 'multiple' && includesNode) {
        return collapseNestedSelectionPaths(selectedPaths)
      }
      return [node.externalPath]
    },
    [selectedPaths, selectionMode]
  )

  const buildNodeMenuItems = useCallback(
    (node: NotesTreeNode): MenuProps['items'] => {
      const isFolder = node.type === 'folder'
      const contextSelectionPaths = getContextSelectionPaths(node)
      const contextSelectionCount = contextSelectionPaths.length
      const isMultiSelectionContext = contextSelectionCount > 1
      const extraItems =
        getExtraNodeMenuItems?.({
          node,
          selectionPaths: contextSelectionPaths,
          workspaceKind
        }) || []

      return compactMenuItems([
        !isMultiSelectionContext && isFolder
          ? {
              key: 'newFile',
              label: t('coding.newFile', '新建文件'),
              icon: <FilePlus size={14} />,
              onClick: () => onNewFile?.(node.externalPath)
            }
          : null,
        !isMultiSelectionContext && isFolder
          ? {
              key: 'newFolder',
              label: t('coding.newFolder', '新建文件夹'),
              icon: <FolderPlus size={14} />,
              onClick: () => onNewFolder?.(node.externalPath)
            }
          : null,
        !isMultiSelectionContext && isFolder
          ? {
              key: 'paste',
              label: t('common.paste', '粘贴'),
              onClick: () => onPaste?.(node.externalPath)
            }
          : null,
        !isMultiSelectionContext && isFolder ? { type: 'divider' } : null,
        !isMultiSelectionContext
          ? {
              key: 'rename',
              label: t('common.rename', '重命名'),
              icon: <Pencil size={14} />,
              onClick: () => startRename(node.externalPath)
            }
          : null,
        onCopy
          ? {
              key: 'copy',
              label:
                contextSelectionCount > 1
                  ? `${t('common.copy', '复制')} (${contextSelectionCount})`
                  : t('common.copy', '复制'),
              onClick: () => onCopy(contextSelectionPaths)
            }
          : null,
        {
          key: 'copyPath',
          label:
            contextSelectionCount > 1
              ? `${t('coding.copyPath', '复制路径')} (${contextSelectionCount})`
              : t('coding.copyPath', '复制路径'),
          onClick: async () => {
            onCopyPath?.(contextSelectionPaths)
            await navigator.clipboard.writeText(contextSelectionPaths.join('\n'))
            messageApi.success(t('common.copied', '已复制'))
          }
        },
        !isMultiSelectionContext && onOpenInExplorer
          ? {
              key: 'openInExplorer',
              label: t('coding.openInExplorer', '在文件管理器中打开'),
              onClick: () => onOpenInExplorer(node.externalPath)
            }
          : null,
        !isMultiSelectionContext && !isFolder && onOpenInIde
          ? {
              key: 'openInIde',
              label: t('coding.openInIde', '在 IDE 中打开'),
              onClick: () => onOpenInIde(node.externalPath)
            }
          : null,
        onDownload
          ? {
              key: 'download',
              label:
                contextSelectionCount > 1
                  ? t('coding.downloadSelected', {
                      count: contextSelectionCount,
                      defaultValue: '下载选中项 ({{count}})'
                    })
                  : t('common.download', '下载'),
              icon: <Download size={14} />,
              onClick: () => onDownload(contextSelectionPaths)
            }
          : null,
        extraItems.length > 0 ? { type: 'divider' } : null,
        ...extraItems,
        { type: 'divider' },
        {
          key: 'delete',
          label:
            contextSelectionCount > 1
              ? `${t('common.delete', '删除')} (${contextSelectionCount})`
              : t('common.delete', '删除'),
          icon: <Trash size={14} />,
          danger: true,
          onClick: () => onDelete(contextSelectionPaths)
        }
      ])
    },
    [
      getContextSelectionPaths,
      getExtraNodeMenuItems,
      messageApi,
      onCopy,
      onCopyPath,
      onDelete,
      onDownload,
      onNewFile,
      onNewFolder,
      onOpenInExplorer,
      onOpenInIde,
      onPaste,
      startRename,
      t,
      workspaceKind
    ]
  )

  const blankContextMenuItems = useMemo<MenuProps['items']>(() => {
    const extraItems =
      getExtraBlankMenuItems?.({
        workspaceRoot,
        workspaceKind
      }) || []

    return compactMenuItems([
      workspaceRoot && onNewFile
        ? {
            key: 'newFile',
            label: t('coding.newFile', '新建文件'),
            icon: <FilePlus size={14} />,
            onClick: () => onNewFile(workspaceRoot)
          }
        : null,
      workspaceRoot && onNewFolder
        ? {
            key: 'newFolder',
            label: t('coding.newFolder', '新建文件夹'),
            icon: <FolderPlus size={14} />,
            onClick: () => onNewFolder(workspaceRoot)
          }
        : null,
      workspaceRoot && onOpenInExplorer
        ? {
            key: 'openInExplorer',
            label: t('coding.openInExplorer', '在文件管理器中打开'),
            onClick: () => onOpenInExplorer(workspaceRoot)
          }
        : null,
      workspaceRoot ? { type: 'divider' } : null,
      {
        key: 'paste',
        label: t('common.paste', '粘贴'),
        onClick: () => onPaste?.(workspaceRoot || undefined)
      },
      extraItems.length > 0 ? { type: 'divider' } : null,
      ...extraItems
    ])
  }, [getExtraBlankMenuItems, onNewFile, onNewFolder, onOpenInExplorer, onPaste, t, workspaceKind, workspaceRoot])

  const moveFocus = useCallback(
    (delta: number) => {
      if (!visibleNodes.length) {
        return
      }
      const currentIndex = normalizedVisiblePaths.indexOf(
        normalizeTreePath(focusedPath) || normalizedPrimarySelectedPath
      )
      const nextIndex = currentIndex < 0 ? 0 : Math.min(visibleNodes.length - 1, Math.max(0, currentIndex + delta))
      const nextNode = visibleNodes[nextIndex]
      const nextPath = normalizeTreePath(nextNode.externalPath)
      setFocusedPath(nextPath)
      itemRefs.current.get(nextPath)?.scrollIntoView({ block: 'nearest' })
    },
    [focusedPath, normalizedPrimarySelectedPath, normalizedVisiblePaths, visibleNodes]
  )

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!visibleNodes.length) {
        return
      }

      const activePath = normalizeTreePath(focusedPath) || normalizedPrimarySelectedPath || normalizedVisiblePaths[0]
      const currentNode = visibleNodes.find((node) => normalizeTreePath(node.externalPath) === activePath)
      if (!currentNode) {
        return
      }
      const isFolder = currentNode.type === 'folder'
      const isExpanded = normalizedExpandedKeys.includes(activePath)

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        moveFocus(1)
        return
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault()
        moveFocus(-1)
        return
      }

      if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (isFolder && !isExpanded) {
          expandFolder(currentNode.externalPath)
          return
        }
        if (isFolder && currentNode.children?.length) {
          const firstChild = currentNode.children[0]
          const nextPath = normalizeTreePath(firstChild.externalPath)
          setFocusedPath(nextPath)
          itemRefs.current.get(nextPath)?.scrollIntoView({ block: 'nearest' })
        }
        return
      }

      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        if (isFolder && isExpanded) {
          collapseFolder(currentNode.externalPath)
          return
        }
        const parentPath = activePath.replace(/\/[^/]+$/, '')
        if (parentPath && parentPath !== activePath) {
          const normalizedParentPath = normalizeTreePath(parentPath)
          setFocusedPath(normalizedParentPath)
          itemRefs.current.get(normalizedParentPath)?.scrollIntoView({ block: 'nearest' })
        }
        return
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        onSelect(currentNode.externalPath, {
          isDirectory: isFolder,
          source: 'keyboard'
        })
        return
      }

      if (event.key === 'F2' && onRename) {
        event.preventDefault()
        startRename(primarySelectedPath || currentNode.externalPath)
        return
      }

      if (event.key === 'Delete') {
        event.preventDefault()
        const deletePaths =
          selectionMode === 'multiple' && selectedPaths.length > 0
            ? collapseNestedSelectionPaths(selectedPaths)
            : [primarySelectedPath || currentNode.externalPath]
        onDelete(deletePaths)
        return
      }

      if (event.key === 'Escape') {
        event.preventDefault()
        onClearSelection?.()
      }
    },
    [
      collapseFolder,
      expandFolder,
      focusedPath,
      moveFocus,
      normalizedExpandedKeys,
      normalizedPrimarySelectedPath,
      normalizedVisiblePaths,
      onClearSelection,
      onDelete,
      onRename,
      onSelect,
      primarySelectedPath,
      selectedPaths,
      selectionMode,
      startRename,
      visibleNodes
    ]
  )

  // ---- 拖拽移动（VSCode 式：拖到文件夹=移入，拖到文件=移入其父目录，拖到空白=移到根目录） ----
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null)
  const dragPathsRef = useRef<string[]>([])
  const dragExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dragExpandTargetRef = useRef<string | null>(null)
  const dndEnabled = !!onMove

  const clearDragExpandTimer = useCallback(() => {
    if (dragExpandTimerRef.current) {
      clearTimeout(dragExpandTimerRef.current)
      dragExpandTimerRef.current = null
    }
    dragExpandTargetRef.current = null
  }, [])

  const parentFolderOf = useCallback((path: string) => normalizeTreePath(path).replace(/\/[^/]+$/, ''), [])

  const resolveDropFolder = useCallback(
    (node: NotesTreeNode): string =>
      node.type === 'folder' ? normalizeTreePath(node.externalPath) : parentFolderOf(node.externalPath),
    [parentFolderOf]
  )

  // 目标非法：移动到自身/被拖文件夹内部，或所有源都已在该目录（纯 no-op）
  const isInvalidDrop = useCallback(
    (sources: string[], targetFolder: string): boolean => {
      const target = normalizeTreePath(targetFolder)
      if (!target) return true
      const intoSelfOrChild = sources.some((source) => {
        const src = normalizeTreePath(source)
        return src === target || target.startsWith(`${src}/`)
      })
      if (intoSelfOrChild) return true
      return sources.every((source) => parentFolderOf(source) === target)
    },
    [parentFolderOf]
  )

  const handleNodeDragStart = useCallback(
    (node: NotesTreeNode, event: ReactDragEvent<HTMLDivElement>) => {
      if (!dndEnabled) return
      const paths = getContextSelectionPaths(node)
      dragPathsRef.current = paths
      event.dataTransfer.effectAllowed = 'move'
      try {
        event.dataTransfer.setData('application/x-easyidea-paths', JSON.stringify(paths))
        event.dataTransfer.setData('text/plain', paths.join('\n'))
      } catch {
        // ignore
      }
    },
    [dndEnabled, getContextSelectionPaths]
  )

  const handleNodeDragEnd = useCallback(() => {
    dragPathsRef.current = []
    setDropTargetFolder(null)
    clearDragExpandTimer()
  }, [clearDragExpandTimer])

  const handleNodeDragOver = useCallback(
    (node: NotesTreeNode, event: ReactDragEvent<HTMLDivElement>) => {
      if (!dndEnabled || dragPathsRef.current.length === 0) return
      const targetFolder = resolveDropFolder(node)
      if (isInvalidDrop(dragPathsRef.current, targetFolder)) {
        event.dataTransfer.dropEffect = 'none'
        return
      }
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setDropTargetFolder(targetFolder)
      // 悬停未展开的文件夹 ~0.6s 自动展开
      if (node.type === 'folder' && !normalizedExpandedKeys.includes(normalizeTreePath(node.externalPath))) {
        if (dragExpandTargetRef.current !== targetFolder) {
          clearDragExpandTimer()
          dragExpandTargetRef.current = targetFolder
          dragExpandTimerRef.current = setTimeout(() => {
            expandFolder(node.externalPath)
            dragExpandTimerRef.current = null
            dragExpandTargetRef.current = null
          }, 600)
        }
      } else {
        clearDragExpandTimer()
      }
    },
    [clearDragExpandTimer, dndEnabled, expandFolder, isInvalidDrop, normalizedExpandedKeys, resolveDropFolder]
  )

  const handleNodeDrop = useCallback(
    (node: NotesTreeNode, event: ReactDragEvent<HTMLDivElement>) => {
      if (!dndEnabled) return
      const sources = dragPathsRef.current
      const targetFolder = resolveDropFolder(node)
      dragPathsRef.current = []
      setDropTargetFolder(null)
      clearDragExpandTimer()
      if (!sources.length || isInvalidDrop(sources, targetFolder)) return
      event.preventDefault()
      event.stopPropagation()
      void onMove?.(sources, targetFolder)
    },
    [clearDragExpandTimer, dndEnabled, isInvalidDrop, onMove, resolveDropFolder]
  )

  const handleRootDragOver = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (!dndEnabled || dragPathsRef.current.length === 0 || !workspaceRoot) return
      const targetFolder = normalizeTreePath(workspaceRoot)
      if (isInvalidDrop(dragPathsRef.current, targetFolder)) {
        event.dataTransfer.dropEffect = 'none'
        return
      }
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      setDropTargetFolder(targetFolder)
    },
    [dndEnabled, isInvalidDrop, workspaceRoot]
  )

  const handleRootDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (!dndEnabled || !workspaceRoot) return
      const sources = dragPathsRef.current
      const targetFolder = normalizeTreePath(workspaceRoot)
      dragPathsRef.current = []
      setDropTargetFolder(null)
      if (!sources.length || isInvalidDrop(sources, targetFolder)) return
      event.preventDefault()
      void onMove?.(sources, targetFolder)
    },
    [dndEnabled, isInvalidDrop, onMove, workspaceRoot]
  )

  const renderNode = (row: VisibleTreeRow): ReactNode => {
    const { level, node } = row
    const fileName = getFileNameFromPath(node.externalPath)
    const normalizedPath = normalizeTreePath(node.externalPath)
    const isFolder = node.type === 'folder'
    const isExpanded = normalizedExpandedKeys.includes(normalizedPath)
    const isSelected = normalizedSelectedPathSet.has(normalizedPath)
    const isFocused = normalizedPath === normalizeTreePath(focusedPath)
    const isRenaming = normalizeTreePath(renamingPath) === normalizedPath
    const isOpening = normalizeTreePath(loadingPath) === normalizedPath

    const handleItemClick = (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isRenaming) {
        return
      }

      setFocusedPath(normalizedPath)
      if (isFolder && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        if (isExpanded) {
          collapseFolder(node.externalPath)
        } else {
          expandFolder(node.externalPath)
        }
      }

      onSelect(node.externalPath, {
        isDirectory: isFolder,
        source: 'click',
        ctrlKey: selectionMode === 'multiple' ? event.ctrlKey : false,
        metaKey: selectionMode === 'multiple' ? event.metaKey : false,
        shiftKey: selectionMode === 'multiple' ? event.shiftKey : false
      })
    }

    const handleItemDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isRenaming || isFolder || event.ctrlKey || event.metaKey || event.shiftKey) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      onOpen?.(node.externalPath, {
        isDirectory: false,
        source: 'click'
      })
    }

    const handleItemContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
      if (isRenaming) {
        return
      }
      event.stopPropagation()
    }

    return (
      <div key={normalizedPath}>
        <Dropdown menu={{ items: buildNodeMenuItems(node) }} trigger={['contextMenu']}>
          <FileTreeItem
            ref={(element) => setItemRef(node.externalPath, element)}
            $level={level}
            $selected={isSelected}
            $focused={isFocused}
            $dropActive={isFolder && dropTargetFolder === normalizedPath}
            role="treeitem"
            aria-selected={isSelected}
            draggable={dndEnabled && !isRenaming}
            onDragStart={(event) => handleNodeDragStart(node, event)}
            onDragEnd={handleNodeDragEnd}
            onDragOver={(event) => handleNodeDragOver(node, event)}
            onDrop={(event) => handleNodeDrop(node, event)}
            onClick={handleItemClick}
            onDoubleClick={handleItemDoubleClick}
            onContextMenu={handleItemContextMenu}>
            {isFolder ? (
              <ChevronIcon $expanded={isExpanded}>
                <CaretRight size={12} />
              </ChevronIcon>
            ) : (
              <ChevronPlaceholder />
            )}
            <FileIconSlot>{renderFileIcon(fileName, isFolder, isExpanded)}</FileIconSlot>
            {isRenaming ? (
              <RenameInput
                size="small"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                onFocus={(event) => event.target.select()}
                onPressEnter={() => handleRenameSubmit(node.externalPath)}
                onBlur={() => handleRenameSubmit(node.externalPath)}
                onKeyDown={(event) => {
                  event.stopPropagation()
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    cancelRename()
                  }
                }}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                autoFocus
              />
            ) : (
              <FileNameText $gitStatus={getGitStatus?.(node.externalPath)}>{fileName}</FileNameText>
            )}
            {isOpening ? (
              <InlineLoadingIcon>
                <SpinningIcon $spinning>
                  <ArrowsClockwise size={12} />
                </SpinningIcon>
              </InlineLoadingIcon>
            ) : null}
          </FileTreeItem>
        </Dropdown>
      </div>
    )
  }

  const handleBlankClick = useCallback(() => {
    setFocusedPath(null)
    onClearSelection?.()
  }, [onClearSelection])

  const handleBlankContextMenu = useCallback(() => {
    setFocusedPath(null)
    onClearSelection?.()
  }, [onClearSelection])

  return (
    <TreeRoot ref={treeRootRef} tabIndex={0} role="tree" onKeyDown={handleKeyDown}>
      <TreeNodes style={{ height: rowVirtualizer.getTotalSize() }}>
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const row = visibleRows[virtualRow.index]
          if (!row) {
            return null
          }
          return (
            <TreeVirtualRow
              key={normalizeTreePath(row.node.externalPath)}
              style={{
                height: virtualRow.size,
                transform: `translateY(${virtualRow.start}px)`
              }}>
              {renderNode(row)}
            </TreeVirtualRow>
          )
        })}
      </TreeNodes>
      <Dropdown menu={{ items: blankContextMenuItems }} trigger={['contextMenu']}>
        <TreeContextArea
          $dropActive={dndEnabled && !!workspaceRoot && dropTargetFolder === normalizeTreePath(workspaceRoot)}
          onClick={handleBlankClick}
          onContextMenu={handleBlankContextMenu}
          onDragOver={handleRootDragOver}
          onDrop={handleRootDrop}
        />
      </Dropdown>
    </TreeRoot>
  )
}

export default ProjectExplorerTree

const TreeRoot = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: auto;
  outline: none;
`

const TreeNodes = styled.div`
  position: relative;
  flex: 0 0 auto;
  min-height: 0;
`

const TreeVirtualRow = styled.div`
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
`

const TreeContextArea = styled.div<{ $dropActive?: boolean }>`
  flex: 1 0 48px;
  min-height: 48px;
  background: ${({ $dropActive }) => ($dropActive ? 'color-mix(in srgb, var(--color-primary) 12%, transparent)' : 'transparent')};
  outline: ${({ $dropActive }) => ($dropActive ? '1px dashed var(--color-primary)' : 'none')};
  outline-offset: -2px;
`

const FileTreeItem = styled.div<{ $level: number; $selected: boolean; $focused: boolean; $dropActive?: boolean }>`
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 10px 0 ${({ $level }) => 10 + $level * 16}px;
  background: ${({ $selected, $dropActive }) =>
    $dropActive
      ? 'color-mix(in srgb, var(--color-primary) 16%, transparent)'
      : $selected
        ? 'var(--color-background-mute)'
        : 'transparent'};
  color: var(--color-text-1);
  cursor: pointer;
  user-select: none;
  outline: ${({ $focused, $dropActive }) =>
    $dropActive ? '1px solid var(--color-primary)' : $focused ? '1px solid var(--color-primary)' : 'none'};
  outline-offset: -1px;

  &:hover {
    background: ${({ $dropActive }) =>
      $dropActive ? 'color-mix(in srgb, var(--color-primary) 16%, transparent)' : 'var(--color-background-mute)'};
  }

  &:hover .file-actions {
    opacity: 1;
  }
`

const ChevronIcon = styled.span<{ $expanded: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-3);
  transform: rotate(${({ $expanded }) => ($expanded ? 90 : 0)}deg);
  transition: transform 120ms ease;
  flex-shrink: 0;
`

const ChevronPlaceholder = styled.span`
  width: 12px;
  flex-shrink: 0;
`

const FileIconSlot = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-2);
  flex-shrink: 0;
`

// IntelliJ 式 git 状态色：未版本化=红、新增=绿、有变动=蓝、删除=红划线、无变动=默认
const FileNameText = styled.span<{ $gitStatus?: 'untracked' | 'added' | 'modified' | 'deleted' }>`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 20px;
  color: ${(props) =>
    props.$gitStatus === 'untracked' || props.$gitStatus === 'deleted'
      ? '#c0392b'
      : props.$gitStatus === 'added'
        ? '#1a9c6b'
        : props.$gitStatus === 'modified'
          ? '#2f6fed'
          : 'inherit'};
  text-decoration: ${(props) => (props.$gitStatus === 'deleted' ? 'line-through' : 'none')};
`

const RenameInput = styled(Input)`
  min-width: 0;
  height: 24px;
  font-size: 12px;
`

const InlineLoadingIcon = styled.span`
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  color: var(--color-text-3);
`

const SpinningIcon = styled.span<{ $spinning?: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  animation: ${({ $spinning }) => ($spinning ? 'spin 1s linear infinite' : 'none')};

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }

    to {
      transform: rotate(360deg);
    }
  }
`
