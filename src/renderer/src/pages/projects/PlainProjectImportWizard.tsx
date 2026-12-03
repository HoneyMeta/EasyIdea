import {
  CaretRight,
  CheckCircle,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  Trash,
  WarningCircle
} from '@phosphor-icons/react'
import {
  collapseNestedSelectionPaths,
  flattenTreeNodes,
  normalizeTreePath
} from '@renderer/pages/project/shared/treeUtils'
import {
  type ImportFolderNameError,
  PLAIN_PROJECT_IMPORT_CUSTOM_ROOT,
  PLAIN_PROJECT_IMPORT_EXCLUDED_DIRECTORIES,
  type PlainProjectImportMove,
  type PlainProjectImportOptions,
  type PlainProjectImportProgressEvent,
  type PlainProjectImportTargetKey,
  validateImportFolderName
} from '@renderer/services/ProjectExportService'
import type { NotesTreeNode } from '@renderer/types/note'
import { Alert, App, Button, Empty, Input, Modal, Progress, Tag, Tooltip } from 'antd'
import type { DragEvent as ReactDragEvent, FC, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import {
  buildPlainImportSelection,
  getPlainImportDragPaths,
  removeOverlappingPlainImportAssignments
} from './plainProjectImportModel'

interface PlainProjectImportWizardProps {
  open: boolean
  sourcePath: string | null
  onCancel: () => void
  onImport: (movePlan: PlainProjectImportMove[], options: Omit<PlainProjectImportOptions, 'movePlan'>) => Promise<void>
}

interface TargetNode {
  key: string
  labelZh: string
  labelEn: string
  relativePath: string
  children?: TargetNode[]
  /** 用户在向导里新建的文件夹，可删除 */
  userCreated?: boolean
}

interface ImportAssignment {
  sourcePath: string
  sourceType: PlainProjectImportMove['sourceType']
  sourceName: string
  targetDirectory: PlainProjectImportTargetKey
  targetRelativePath: string
}

interface ImportLogEntry {
  id: string
  level: 'info' | 'warning' | 'error'
  message: string
  sourcePath?: string
  targetPath?: string
  time: string
}

type WizardStatus = 'idle' | 'scanning' | 'ready' | 'running' | 'done' | 'error' | 'cancelled'

const TARGET_STRUCTURE: TargetNode[] = [
  {
    key: 'codes',
    labelZh: '代码',
    labelEn: 'Code',
    relativePath: 'codes',
    children: [
      { key: 'codes/src', labelZh: '源代码', labelEn: 'Source', relativePath: 'codes/src' },
      { key: 'codes/data', labelZh: '数据', labelEn: 'Data', relativePath: 'codes/data' },
      { key: 'codes/models', labelZh: '模型', labelEn: 'Models', relativePath: 'codes/models' },
      { key: 'codes/outputs', labelZh: '输出结果', labelEn: 'Outputs', relativePath: 'codes/outputs' },
      { key: 'codes/_others', labelZh: '其他文件', labelEn: 'Other Files', relativePath: 'codes/_others' }
    ]
  },
  {
    key: 'papers',
    labelZh: '论文',
    labelEn: 'Papers',
    relativePath: 'papers',
    children: [
      { key: 'papers/main', labelZh: '主论文', labelEn: 'Main Paper', relativePath: 'papers/main' },
      { key: 'papers/figures', labelZh: '论文图片', labelEn: 'Figures', relativePath: 'papers/figures' },
      { key: 'papers/tables', labelZh: '论文表格', labelEn: 'Tables', relativePath: 'papers/tables' }
    ]
  },
  { key: 'references', labelZh: '参考文献', labelEn: 'References', relativePath: 'references' },
  {
    key: 'reports',
    labelZh: '报告',
    labelEn: 'Reports',
    relativePath: 'reports',
    children: [
      { key: 'reports/slides', labelZh: '幻灯片', labelEn: 'Slides', relativePath: 'reports/slides' },
      { key: 'reports/pptx', labelZh: 'PPTX', labelEn: 'PPTX', relativePath: 'reports/pptx' }
    ]
  },
  {
    key: 'datahub',
    labelZh: '图表',
    labelEn: 'Charts',
    relativePath: 'datahub',
    children: [
      { key: 'datahub/charts', labelZh: '图表 HTML', labelEn: 'Chart HTML', relativePath: 'datahub/charts' },
      { key: 'datahub/images', labelZh: '图片资产', labelEn: 'Images', relativePath: 'datahub/images' }
    ]
  },
  {
    key: PLAIN_PROJECT_IMPORT_CUSTOM_ROOT,
    labelZh: '自定义',
    labelEn: 'Custom',
    relativePath: PLAIN_PROJECT_IMPORT_CUSTOM_ROOT
  }
]

/** 把向导里新建的文件夹挂到目标树上（customFolders: 父路径 -> 子文件夹名） */
function attachCustomFolders(nodes: TargetNode[], customFolders: Record<string, string[]>): TargetNode[] {
  return nodes.map((node) => {
    const created = (customFolders[node.relativePath] || []).map<TargetNode>((name) => ({
      key: `${node.relativePath}/${name}`,
      labelZh: name,
      labelEn: name,
      relativePath: `${node.relativePath}/${name}`,
      userCreated: true
    }))
    const children = [...(node.children || []), ...created]
    return children.length > 0 ? { ...node, children: attachCustomFolders(children, customFolders) } : node
  })
}

function getFolderNameErrorText(error: ImportFolderNameError, isZh: boolean): string {
  switch (error) {
    case 'empty':
      return isZh ? '请输入文件夹名' : 'Enter a folder name'
    case 'tooLong':
      return isZh ? '文件夹名最多 60 个字符' : 'Folder names can be at most 60 characters'
    case 'invalidChars':
      return isZh ? '文件夹名不能包含 < > : " / \\ | ? *' : 'Folder names cannot contain < > : " / \\ | ? *'
    case 'reserved':
      return isZh ? '这个名字不能用作文件夹名' : 'This name cannot be used for a folder'
    case 'duplicate':
      return isZh ? '同一位置已有同名文件夹' : 'A folder with this name already exists here'
  }
}

function getPathName(filePath: string): string {
  return normalizeTreePath(filePath).split('/').filter(Boolean).at(-1) || filePath
}

function getDirectoryName(dirPath: string): string {
  return getPathName(dirPath.replace(/[\\/]+$/, '')) || 'Imported Project'
}

function getTargetDirectory(relativePath: string): PlainProjectImportTargetKey {
  return relativePath.split('/')[0] as PlainProjectImportTargetKey
}

function getNodeDisplayName(node: NotesTreeNode, rootPath: string, isZh: boolean): string {
  return normalizeTreePath(node.externalPath) === normalizeTreePath(rootPath)
    ? isZh
      ? '您的源文件'
      : 'Your Source Files'
    : getPathName(node.externalPath)
}

function getNodeSourceType(node: NotesTreeNode, rootPath: string): PlainProjectImportMove['sourceType'] {
  if (normalizeTreePath(node.externalPath) === normalizeTreePath(rootPath)) {
    return 'root'
  }
  return node.type === 'folder' ? 'folder' : 'file'
}

function createLogEntry(event: PlainProjectImportProgressEvent): ImportLogEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    level: event.logLevel || 'info',
    message: event.message,
    sourcePath: event.sourcePath,
    targetPath: event.targetPath,
    time: new Date().toLocaleTimeString()
  }
}

const PlainProjectImportWizard: FC<PlainProjectImportWizardProps> = ({ open, sourcePath, onCancel, onImport }) => {
  const { i18n } = useTranslation()
  const isZh = i18n.language.startsWith('zh')
  const [sourceTree, setSourceTree] = useState<NotesTreeNode[]>([])
  const [expandedKeys, setExpandedKeys] = useState<string[]>([])
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [selectionAnchorPath, setSelectionAnchorPath] = useState<string | null>(null)
  const [assignments, setAssignments] = useState<ImportAssignment[]>([])
  const [draggingPaths, setDraggingPaths] = useState<string[]>([])
  const [dragOverTargetKey, setDragOverTargetKey] = useState<string | null>(null)
  const [status, setStatus] = useState<WizardStatus>('idle')
  const [progressPercent, setProgressPercent] = useState(0)
  const [progressMessage, setProgressMessage] = useState('')
  const [activeStage, setActiveStage] = useState<PlainProjectImportProgressEvent['stage']>('scan')
  const [logs, setLogs] = useState<ImportLogEntry[]>([])
  const [showLogs, setShowLogs] = useState(false)
  const abortControllerRef = useRef<AbortController | null>(null)

  const normalizedSourcePath = normalizeTreePath(sourcePath)
  const sourceRootNode = useMemo<NotesTreeNode | null>(() => {
    if (!sourcePath) {
      return null
    }

    return {
      id: `plain-import-root-${sourcePath}`,
      name: isZh ? '您的源文件' : 'Your Source Files',
      type: 'folder',
      treePath: '/',
      externalPath: normalizeTreePath(sourcePath),
      children: sourceTree,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }
  }, [isZh, sourcePath, sourceTree])

  const sourceNodes = useMemo(() => (sourceRootNode ? [sourceRootNode] : []), [sourceRootNode])
  const flatSourceNodes = useMemo(() => flattenTreeNodes(sourceNodes), [sourceNodes])
  const sourceNodeByPath = useMemo(() => {
    return new Map(flatSourceNodes.map((node) => [normalizeTreePath(node.externalPath), node] as const))
  }, [flatSourceNodes])
  const normalizedSelectedPathSet = useMemo(
    () => new Set(selectedPaths.map((path) => normalizeTreePath(path))),
    [selectedPaths]
  )
  const assignmentByTarget = useMemo(() => {
    const grouped = new Map<string, ImportAssignment[]>()
    for (const assignment of assignments) {
      const entries = grouped.get(assignment.targetRelativePath) || []
      entries.push(assignment)
      grouped.set(assignment.targetRelativePath, entries)
    }
    return grouped
  }, [assignments])
  const isCommittedRunning =
    status === 'running' && activeStage !== 'scan' && activeStage !== 'validate' && activeStage !== 'error'
  const canCancel = status !== 'running' || !isCommittedRunning
  const canEditPlan = status === 'ready' || status === 'error' || status === 'cancelled'
  const { message } = App.useApp()
  const [customFolders, setCustomFolders] = useState<Record<string, string[]>>({})
  const [creatingUnder, setCreatingUnder] = useState<string | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const targetStructure = useMemo(() => attachCustomFolders(TARGET_STRUCTURE, customFolders), [customFolders])

  const appendLog = useCallback((entry: Omit<ImportLogEntry, 'id' | 'time'>) => {
    setLogs((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        time: new Date().toLocaleTimeString(),
        ...entry
      }
    ])
  }, [])

  useEffect(() => {
    if (!open || !sourcePath) {
      return
    }

    let cancelled = false
    setStatus('scanning')
    setSourceTree([])
    setAssignments([])
    setCustomFolders({})
    setCreatingUnder(null)
    setNewFolderName('')
    setSelectedPaths([])
    setDraggingPaths([])
    setDragOverTargetKey(null)
    setSelectionAnchorPath(null)
    setExpandedKeys([normalizeTreePath(sourcePath)])
    setProgressPercent(5)
    setProgressMessage(isZh ? '正在扫描源文件' : 'Reading source files')
    setActiveStage('scan')
    setLogs([])
    setShowLogs(false)
    appendLog({ level: 'info', message: isZh ? '开始扫描源目录' : 'Start scanning source folder' })

    const load = async () => {
      try {
        const nodes = await window.api.file.getDirectoryStructureAll(sourcePath, {
          recursive: true,
          maxDepth: 8,
          fileExtensions: [],
          ignoreHiddenFiles: false,
          excludeDirectories: [...PLAIN_PROJECT_IMPORT_EXCLUDED_DIRECTORIES]
        })

        if (cancelled) {
          return
        }

        setSourceTree(nodes)
        setProgressPercent(15)
        setProgressMessage(isZh ? '源文件已就绪' : 'Source files ready')
        setStatus('ready')
        appendLog({ level: 'info', message: isZh ? '源文件树读取完成' : 'Source file tree loaded' })
      } catch (error) {
        if (cancelled) {
          return
        }
        setStatus('error')
        setProgressPercent(0)
        setProgressMessage(isZh ? '源文件扫描失败' : 'Failed to scan source files')
        setShowLogs(true)
        appendLog({
          level: 'error',
          message: error instanceof Error ? error.message : isZh ? '源文件扫描失败' : 'Failed to scan source files'
        })
      }
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [appendLog, isZh, open, sourcePath])

  const toggleExpanded = useCallback((path: string) => {
    const normalizedPath = normalizeTreePath(path)
    setExpandedKeys((prev) =>
      prev.some((entry) => normalizeTreePath(entry) === normalizedPath)
        ? prev.filter((entry) => normalizeTreePath(entry) !== normalizedPath)
        : [...prev, normalizedPath]
    )
  }, [])

  const handleSourceSelect = useCallback(
    (node: NotesTreeNode, event: ReactMouseEvent<HTMLDivElement>) => {
      if (!sourceRootNode || !canEditPlan) {
        return
      }

      const result = buildPlainImportSelection({
        sourceNodes,
        expandedKeys,
        selectedPaths,
        selectionAnchorPath,
        targetPath: node.externalPath,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey
      })

      if (!event.shiftKey && node.type === 'folder' && !event.ctrlKey && !event.metaKey) {
        toggleExpanded(node.externalPath)
      }

      setSelectedPaths(result.selectedPaths)
      setSelectionAnchorPath(result.selectionAnchorPath)
    },
    [canEditPlan, expandedKeys, selectedPaths, selectionAnchorPath, sourceNodes, sourceRootNode, toggleExpanded]
  )

  const getDragPathsForNode = useCallback(
    (node: NotesTreeNode): string[] => {
      return getPlainImportDragPaths(selectedPaths, node.externalPath)
    },
    [selectedPaths]
  )

  const handleDragStart = useCallback(
    (node: NotesTreeNode, event: ReactDragEvent<HTMLDivElement>) => {
      if (!canEditPlan) {
        event.preventDefault()
        return
      }

      const paths = getDragPathsForNode(node)
      setDraggingPaths(paths)
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-easyidea-import-paths', JSON.stringify(paths))
    },
    [canEditPlan, getDragPathsForNode]
  )

  const clearDragState = useCallback(() => {
    setDraggingPaths([])
    setDragOverTargetKey(null)
  }, [])

  const assignSourcesToTarget = useCallback(
    (target: TargetNode, droppedPaths?: string[]) => {
      if (!sourcePath || !canEditPlan) {
        return
      }

      const sourcePaths = droppedPaths?.length ? droppedPaths : draggingPaths.length > 0 ? draggingPaths : selectedPaths
      const candidatePaths = collapseNestedSelectionPaths(sourcePaths)
      if (candidatePaths.length === 0) {
        return
      }

      const nextAssignments = removeOverlappingPlainImportAssignments(assignments, candidatePaths)

      for (const path of candidatePaths) {
        const node = sourceNodeByPath.get(normalizeTreePath(path))
        if (!node) {
          continue
        }
        const sourceType = getNodeSourceType(node, sourcePath)
        const sourceName = sourceType === 'root' ? getDirectoryName(sourcePath) : getPathName(node.externalPath)
        nextAssignments.push({
          sourcePath: node.externalPath,
          sourceType,
          sourceName,
          targetDirectory: getTargetDirectory(target.relativePath),
          targetRelativePath: target.relativePath
        })
      }

      setAssignments(nextAssignments)
      clearDragState()
    },
    [assignments, canEditPlan, clearDragState, draggingPaths, selectedPaths, sourceNodeByPath, sourcePath]
  )

  const handleTargetDragLeave = useCallback((targetKey: string, event: ReactDragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
      return
    }

    setDragOverTargetKey((currentKey) => (currentKey === targetKey ? null : currentKey))
  }, [])

  const removeAssignment = useCallback((sourcePathToRemove: string) => {
    const normalizedPath = normalizeTreePath(sourcePathToRemove)
    setAssignments((prev) => prev.filter((assignment) => normalizeTreePath(assignment.sourcePath) !== normalizedPath))
  }, [])

  const handleProgressEvent = useCallback((event: PlainProjectImportProgressEvent) => {
    setActiveStage(event.stage)
    setProgressPercent(event.percent)
    setProgressMessage(event.message)
    if (event.stage === 'error') {
      setShowLogs(true)
    }
    setLogs((prev) => [...prev, createLogEntry(event)])
  }, [])

  const handleImport = useCallback(async () => {
    if (!sourcePath || status === 'running') {
      return
    }

    const movePlan: PlainProjectImportMove[] = assignments.map((assignment) => ({
      sourcePath: assignment.sourcePath,
      sourceType: assignment.sourceType,
      targetDirectory: assignment.targetDirectory,
      targetRelativePath: assignment.targetRelativePath
    }))

    const abortController = new AbortController()
    abortControllerRef.current = abortController
    setStatus('running')
    setProgressPercent(15)
    setProgressMessage(isZh ? '准备导入' : 'Preparing import')
    setShowLogs(false)
    appendLog({ level: 'info', message: isZh ? '开始执行导入' : 'Start import' })

    try {
      await onImport(movePlan, {
        abortSignal: abortController.signal,
        onProgress: handleProgressEvent
      })
      setStatus('done')
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : isZh ? '导入失败' : 'Import failed'
      const cancelled = abortController.signal.aborted || errorMessage.includes('取消')
      setStatus(cancelled ? 'cancelled' : 'error')
      setProgressMessage(cancelled ? (isZh ? '导入已取消' : 'Import cancelled') : errorMessage)
      setShowLogs(true)
      setLogs((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          time: new Date().toLocaleTimeString(),
          level: cancelled ? 'warning' : 'error',
          message: cancelled ? (isZh ? '导入已取消' : 'Import cancelled') : errorMessage
        }
      ])
    } finally {
      abortControllerRef.current = null
    }
  }, [appendLog, assignments, handleProgressEvent, isZh, onImport, sourcePath, status])

  const handleCancel = useCallback(() => {
    if (status === 'running' && canCancel) {
      abortControllerRef.current?.abort()
      setProgressMessage(isZh ? '正在取消导入' : 'Cancelling import')
      appendLog({ level: 'warning', message: isZh ? '已请求取消导入' : 'Import cancellation requested' })
      return
    }

    if (canCancel) {
      onCancel()
    }
  }, [appendLog, canCancel, isZh, onCancel, status])

  const copyLogs = useCallback(async () => {
    const text = logs
      .map((log) =>
        [
          log.time,
          log.level.toUpperCase(),
          log.message,
          log.sourcePath ? `source=${log.sourcePath}` : '',
          log.targetPath ? `target=${log.targetPath}` : ''
        ]
          .filter(Boolean)
          .join(' ')
      )
      .join('\n')
    await navigator.clipboard.writeText(text)
  }, [logs])

  const openSourceDirectory = useCallback(() => {
    if (sourcePath) {
      void window.api.file.openPath(sourcePath)
    }
  }, [sourcePath])

  const renderSourceNode = (node: NotesTreeNode, level = 0): ReactNode => {
    const normalizedPath = normalizeTreePath(node.externalPath)
    const isRoot = normalizedPath === normalizedSourcePath
    const isFolder = node.type === 'folder'
    const isExpanded = expandedKeys.some((entry) => normalizeTreePath(entry) === normalizedPath)
    const isSelected = normalizedSelectedPathSet.has(normalizedPath)
    const displayName = getNodeDisplayName(node, normalizedSourcePath, isZh)

    return (
      <SourceNodeWrapper key={normalizedPath}>
        <SourceNodeRow
          $level={level}
          $selected={isSelected}
          draggable={canEditPlan}
          onClick={(event) => handleSourceSelect(node, event)}
          onDragStart={(event) => handleDragStart(node, event)}
          onDragEnd={clearDragState}>
          {isFolder ? (
            <ChevronButton $expanded={isExpanded}>
              <CaretRight size={12} />
            </ChevronButton>
          ) : (
            <ChevronSpacer />
          )}
          <NodeIcon>
            {isFolder ? isExpanded ? <FolderOpen size={15} /> : <Folder size={15} /> : <File size={15} />}
          </NodeIcon>
          <NodeName title={isRoot ? sourcePath || '' : displayName}>{displayName}</NodeName>
          {isRoot ? <Tag>{isZh ? '根目录' : 'Root'}</Tag> : null}
        </SourceNodeRow>
        {isFolder && isExpanded && node.children?.length ? (
          <>{node.children.map((child) => renderSourceNode(child, level + 1))}</>
        ) : null}
      </SourceNodeWrapper>
    )
  }

  const renderAssignment = (assignment: ImportAssignment) => (
    <AssignmentItem
      key={assignment.sourcePath}
      draggable={canEditPlan}
      onDragStart={(event) => {
        if (!canEditPlan) {
          event.preventDefault()
          return
        }

        const paths = [assignment.sourcePath]
        setDraggingPaths(paths)
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-easyidea-import-paths', JSON.stringify(paths))
      }}
      onDragEnd={clearDragState}>
      <AssignmentText title={assignment.sourcePath}>
        {assignment.sourceName}
        <AssignmentPath>{`${assignment.targetRelativePath}/${assignment.sourceName}`}</AssignmentPath>
      </AssignmentText>
      <RemoveAssignmentButton
        type="text"
        size="small"
        icon={<Trash size={13} />}
        onClick={() => removeAssignment(assignment.sourcePath)}
      />
    </AssignmentItem>
  )

  const startCreatingFolder = (target: TargetNode) => {
    setCreatingUnder(target.relativePath)
    setNewFolderName('')
  }

  const commitNewFolder = (parent: TargetNode) => {
    if (creatingUnder !== parent.relativePath) {
      return
    }
    const name = newFolderName.trim()
    if (!name) {
      setCreatingUnder(null)
      return
    }
    const siblingNames = (parent.children || []).map((child) => child.relativePath.split('/').at(-1) || '')
    const error = validateImportFolderName(name, siblingNames)
    if (error) {
      message.warning(getFolderNameErrorText(error, isZh))
      return
    }
    setCustomFolders((current) => ({
      ...current,
      [parent.relativePath]: [...(current[parent.relativePath] || []), name]
    }))
    setCreatingUnder(null)
    setNewFolderName('')
  }

  const removeCustomFolder = (target: TargetNode) => {
    const removedPath = target.relativePath
    const parentPath = removedPath.split('/').slice(0, -1).join('/')
    const folderName = removedPath.split('/').at(-1) || ''
    const isInside = (candidate: string) => candidate === removedPath || candidate.startsWith(`${removedPath}/`)
    setCustomFolders((current) => {
      const next: Record<string, string[]> = {}
      for (const [key, names] of Object.entries(current)) {
        if (isInside(key)) continue
        next[key] = key === parentPath ? names.filter((name) => name !== folderName) : names
      }
      return next
    })
    // 拖进这个文件夹（及其子文件夹）的内容回到「未分配」，不会被移动
    setAssignments((current) => current.filter((assignment) => !isInside(assignment.targetRelativePath)))
  }

  const renderTargetNode = (target: TargetNode, level = 0): ReactNode => {
    const assignedItems = assignmentByTarget.get(target.relativePath) || []
    const label = isZh ? target.labelZh : target.labelEn

    return (
      <TargetNodeBlock key={target.key} $level={level}>
        <TargetDropZone
          $dragOver={dragOverTargetKey === target.key}
          $level={level}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragOverTargetKey(target.key)
          }}
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            setDragOverTargetKey(target.key)
          }}
          onDragLeave={(event) => handleTargetDragLeave(target.key, event)}
          onDrop={(event) => {
            event.preventDefault()
            setDragOverTargetKey(null)
            const payload = event.dataTransfer.getData('application/x-easyidea-import-paths')
            let droppedPaths: string[] | undefined
            try {
              const parsedPayload = payload ? JSON.parse(payload) : null
              if (Array.isArray(parsedPayload)) {
                droppedPaths = parsedPayload.filter((entry): entry is string => typeof entry === 'string')
              }
            } catch {
              droppedPaths = undefined
            }
            assignSourcesToTarget(target, droppedPaths)
          }}>
          <TargetHeader>
            <TargetTitle>
              <Folder size={15} />
              <span>{label}</span>
            </TargetTitle>
            <TargetHeaderEnd>
              <TargetPath>{target.relativePath}</TargetPath>
              {canEditPlan ? (
                <Tooltip title={isZh ? '新建子文件夹' : 'New subfolder'}>
                  <TargetActionButton
                    type="text"
                    size="small"
                    icon={<FolderPlus size={14} />}
                    onClick={() => startCreatingFolder(target)}
                  />
                </Tooltip>
              ) : null}
              {canEditPlan && target.userCreated ? (
                <Tooltip
                  title={
                    isZh ? '删除这个文件夹（已拖入的内容不会被移动）' : 'Remove folder (assigned items stay unmoved)'
                  }>
                  <TargetActionButton
                    type="text"
                    size="small"
                    icon={<Trash size={13} />}
                    onClick={() => removeCustomFolder(target)}
                  />
                </Tooltip>
              ) : null}
            </TargetHeaderEnd>
          </TargetHeader>
          {target.relativePath === PLAIN_PROJECT_IMPORT_CUSTOM_ROOT &&
          !target.children?.length &&
          assignedItems.length === 0 ? (
            <CustomRootHint>
              {isZh
                ? '放不进上面结构的内容（比如一个项目里的多个课题）可以放这里：点右侧按钮新建文件夹，再把原文件夹拖进去，里面的层级原样保留。注意：这里的大文件不会自动排除在存档之外。'
                : 'For content that does not fit above (e.g. several topics in one project): create folders with the button on the right and drag your folders in; their inner structure is kept. Large files here are not excluded from archives automatically.'}
            </CustomRootHint>
          ) : null}
          {assignedItems.length > 0 ? <AssignmentList>{assignedItems.map(renderAssignment)}</AssignmentList> : null}
          {creatingUnder === target.relativePath ? (
            <NewFolderInput
              autoFocus
              size="small"
              maxLength={60}
              value={newFolderName}
              placeholder={isZh ? '文件夹名，回车确认' : 'Folder name, press Enter'}
              onChange={(event) => setNewFolderName(event.target.value)}
              // 回车只负责失焦，统一由 onBlur 提交，避免同一个名字提交两次
              onPressEnter={(event) => event.currentTarget.blur()}
              onBlur={() => commitNewFolder(target)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setCreatingUnder(null)
                }
              }}
            />
          ) : null}
        </TargetDropZone>
        {target.children?.length ? (
          <TargetChildren>{target.children.map((child) => renderTargetNode(child, level + 1))}</TargetChildren>
        ) : null}
      </TargetNodeBlock>
    )
  }

  const progressPanel = (
    <ProgressPanel>
      <ProgressHeader>
        <ProgressTitle>
          {status === 'done' ? (
            <CheckCircle size={16} />
          ) : status === 'error' ? (
            <WarningCircle size={16} />
          ) : (
            <Info size={16} />
          )}
          <span>{progressMessage || (isZh ? '等待导入' : 'Waiting')}</span>
        </ProgressTitle>
        <Button type="link" size="small" onClick={() => setShowLogs((prev) => !prev)}>
          {showLogs ? (isZh ? '收起日志' : 'Hide Logs') : isZh ? '显示日志' : 'Show Logs'}
        </Button>
      </ProgressHeader>
      <Progress
        percent={progressPercent}
        status={status === 'error' || status === 'cancelled' ? 'exception' : status === 'done' ? 'success' : 'active'}
      />
      {showLogs ? (
        <LogPanel>
          <LogToolbar>
            <span>{isZh ? '导入日志' : 'Import Logs'}</span>
            <LogActions>
              {status === 'error' ? (
                <>
                  <Button type="link" size="small" onClick={openSourceDirectory}>
                    {isZh ? '打开源目录' : 'Open Source'}
                  </Button>
                  <Button type="link" size="small" onClick={openSourceDirectory}>
                    {isZh ? '打开项目目录' : 'Open Project'}
                  </Button>
                </>
              ) : null}
              <Button type="link" size="small" onClick={() => void copyLogs()} disabled={logs.length === 0}>
                {isZh ? '复制日志' : 'Copy Logs'}
              </Button>
            </LogActions>
          </LogToolbar>
          <LogList>
            {logs.map((log) => (
              <LogRow key={log.id} $level={log.level}>
                <LogMeta>{log.time}</LogMeta>
                <LogLevel>{log.level}</LogLevel>
                <LogMessage>
                  {log.message}
                  {log.sourcePath || log.targetPath ? (
                    <LogPath>
                      {log.sourcePath ? ` ${isZh ? '源' : 'Source'}: ${log.sourcePath}` : ''}
                      {log.targetPath ? ` ${isZh ? '目标' : 'Target'}: ${log.targetPath}` : ''}
                    </LogPath>
                  ) : null}
                </LogMessage>
              </LogRow>
            ))}
          </LogList>
        </LogPanel>
      ) : null}
    </ProgressPanel>
  )

  const footer = (
    <FooterBar>
      <FooterHint>
        {isCommittedRunning
          ? isZh
            ? '正在移动文件，请勿关闭窗口。'
            : 'Moving files. Please keep this window open.'
          : isZh
            ? '拖拽完成后再点击完成导入。'
            : 'Drag items into the target structure, then finish import.'}
      </FooterHint>
      <FooterActions>
        <Button onClick={handleCancel} disabled={!canCancel}>
          {status === 'running' && canCancel ? (isZh ? '取消导入' : 'Cancel Import') : isZh ? '取消' : 'Cancel'}
        </Button>
        <Button
          type="primary"
          onClick={() => void handleImport()}
          loading={status === 'running'}
          disabled={status === 'scanning' || status === 'running' || status === 'done'}>
          {isZh ? '完成导入' : 'Finish Import'}
        </Button>
      </FooterActions>
    </FooterBar>
  )

  return (
    <Modal
      title={isZh ? '整理并导入项目' : 'Organize and Import Project'}
      open={open}
      onCancel={handleCancel}
      closable={canCancel}
      maskClosable={false}
      keyboard={canCancel}
      width={1080}
      footer={footer}
      centered>
      <WizardShell>
        <Alert
          showIcon
          type="info"
          message={
            isZh
              ? '把左侧源文件拖到右侧 EasyIdea 结构中。整根“您的源文件”拖入时会保留原文件夹名。'
              : 'Drag source files into the EasyIdea structure. Dropping the root keeps the original folder name.'
          }
        />
        {progressPanel}
        <TreeGrid>
          <TreePanel>
            <PanelHeader>
              <PanelTitle>{isZh ? '您的源文件' : 'Your Source Files'}</PanelTitle>
              <Tooltip title={sourcePath || ''}>
                <Info size={15} />
              </Tooltip>
            </PanelHeader>
            <TreeViewport>
              {status === 'scanning' ? (
                <Empty description={isZh ? '正在读取源文件...' : 'Reading source files...'} />
              ) : sourceRootNode ? (
                renderSourceNode(sourceRootNode)
              ) : (
                <Empty description={isZh ? '未选择源目录' : 'No source folder selected'} />
              )}
            </TreeViewport>
          </TreePanel>
          <TreePanel>
            <PanelHeader>
              <PanelTitle>{isZh ? 'EasyIdea 新结构' : 'EasyIdea Structure'}</PanelTitle>
              <Tag color="green">{assignments.length}</Tag>
            </PanelHeader>
            <TreeViewport>{targetStructure.map((target) => renderTargetNode(target))}</TreeViewport>
          </TreePanel>
        </TreeGrid>
      </WizardShell>
    </Modal>
  )
}

export default PlainProjectImportWizard

const WizardShell = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const TreeGrid = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; min-height: 360px;
`

const TreePanel = styled.div`
  display: flex; min-height: 360px; flex-direction: column; overflow: hidden;
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background);
`

const PanelHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 42px;
  padding: 0 12px; border-bottom: 1px solid var(--color-border);
`

const PanelTitle = styled.div`
  font-size: 13px; font-weight: 600; color: var(--color-text-1);
`

const TreeViewport = styled.div`
  flex: 1; overflow: auto; padding: 8px;
`

const SourceNodeWrapper = styled.div`
  display: flex; flex-direction: column;
`

const SourceNodeRow = styled.div<{ $level: number; $selected: boolean }>`
  display: flex; align-items: center; gap: 6px; min-height: 30px;
  padding: 0 8px 0 ${({ $level }) => 8 + $level * 16}px;
  border-radius: 6px;
  background: ${({ $selected }) => ($selected ? 'var(--color-primary-bg)' : 'transparent')};
  color: var(--color-text-1); cursor: pointer; user-select: none;

  &:hover { background: var(--color-background-mute); }
`

const ChevronButton = styled.span<{ $expanded: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; color: var(--color-text-3);
  transform: rotate(${({ $expanded }) => ($expanded ? 90 : 0)}deg);
  transition: transform 120ms ease;
`

const ChevronSpacer = styled.span`
  width: 12px;
`

const NodeIcon = styled.span`
  display: inline-flex; color: var(--color-text-2);
`

const NodeName = styled.span`
  min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const TargetNodeBlock = styled.div<{ $level: number }>`
  position: relative;
  margin-bottom: ${({ $level }) => ($level === 0 ? 10 : 8)}px;
`

const TargetChildren = styled.div`
  margin-top: 8px; margin-left: 18px; padding-left: 14px; border-left: 1px solid var(--color-border);
`

const TargetDropZone = styled.div<{ $dragOver: boolean; $level: number }>`
  display: flex; flex-direction: column; gap: 8px; min-height: 52px;
  padding: ${({ $level }) => ($level === 0 ? '10px 12px' : '8px 10px')};
  border: 1px ${({ $dragOver }) => ($dragOver ? 'solid' : 'dashed')}
    ${({ $dragOver }) => ($dragOver ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: ${({ $level }) => ($level === 0 ? 8 : 6)}px;
  background: ${({ $dragOver, $level }) =>
    $dragOver ? 'var(--color-primary-bg)' : $level === 0 ? 'var(--color-background-soft)' : 'var(--color-background)'};
  box-shadow: ${({ $dragOver }) => ($dragOver ? '0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent)' : 'none')};
  transform: ${({ $dragOver }) => ($dragOver ? 'translateY(-1px)' : 'none')};
  transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease, transform 120ms ease;

  &:hover { border-color: var(--color-primary); background: var(--color-primary-bg); }
`

const TargetHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
`

const TargetTitle = styled.div`
  display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600;
  color: var(--color-text-1);
`

const TargetHeaderEnd = styled.div`
  display: flex; align-items: center; gap: 2px; min-width: 0;
`

const TargetActionButton = styled(Button)`
  &.ant-btn { width: 24px; height: 24px; color: var(--color-text-3); }
`

const CustomRootHint = styled.div`
  margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--color-text-3);
`

const NewFolderInput = styled(Input)`
  margin-top: 8px;
`

const TargetPath = styled.span`
  font-size: 11px; color: var(--color-text-3);
`

const AssignmentList = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const AssignmentItem = styled.div`
  display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 6px 8px; border-radius: 6px;
  background: var(--color-background); cursor: grab;

  &:active { cursor: grabbing; }
`

const AssignmentText = styled.div`
  min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px;
`

const AssignmentPath = styled.div`
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--color-text-3);
`

const RemoveAssignmentButton = styled(Button)`
  flex-shrink: 0;
`

const ProgressPanel = styled.div`
  position: sticky; top: 0; z-index: 2; border: 1px solid var(--color-border); border-radius: 8px;
  padding: 10px 12px; background: var(--color-background);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--color-text-1) 8%, transparent);
`

const ProgressHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const ProgressTitle = styled.div`
  display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 13px; font-weight: 600;
`

const LogPanel = styled.div`
  margin-top: 10px; border-top: 1px solid var(--color-border); padding-top: 8px;
`

const LogToolbar = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px;
  color: var(--color-text-2);
`

const LogActions = styled.div`
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
`

const LogList = styled.div`
  max-height: 128px; overflow: auto; font-family: var(--font-family-mono); font-size: 11px;
`

const LogRow = styled.div<{ $level: ImportLogEntry['level'] }>`
  display: grid; grid-template-columns: 72px 58px minmax(0, 1fr); gap: 6px; padding: 3px 0;
  color: ${({ $level }) =>
    $level === 'error' ? 'var(--color-error)' : $level === 'warning' ? 'var(--color-warning)' : 'var(--color-text-2)'};
`

const LogMeta = styled.span`
  color: var(--color-text-3);
`

const LogLevel = styled.span`
  text-transform: uppercase;
`

const LogMessage = styled.span`
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const LogPath = styled.span`
  color: var(--color-text-3);
`

const FooterBar = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const FooterHint = styled.div`
  color: var(--color-text-3); font-size: 12px;
`

const FooterActions = styled.div`
  display: flex; align-items: center; gap: 8px;
`
