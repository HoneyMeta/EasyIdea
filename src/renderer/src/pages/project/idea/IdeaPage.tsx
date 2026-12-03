/**
 * IdeaPage - 一秒灵感页面
 * 自顶向下生成思维导图，支持AI生成、辅助对话
 */
import '@xyflow/react/dist/style.css'

import {
  ArrowClockwise,
  ArrowCounterClockwise,
  BookOpen,
  Brain,
  ChatCircle,
  FileText,
  GridFour,
  NotePencil,
  PencilSimple,
  Plus,
  Star,
  Trash,
  UploadSimple
} from '@phosphor-icons/react'
import PageLoading from '@renderer/components/PageLoading'
import MarkdownPreviewPopup from '@renderer/components/Popups/MarkdownPreviewPopup'
import { isMac } from '@renderer/config/constant'
import { useRouteActivity } from '@renderer/context/RouteActivityContext'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import { useTour } from '@renderer/hooks/useTour'
import { BUILTIN_IDEA_RESEARCH_GENERATION_SKILL } from '@renderer/services/BuiltInSkillService'
import { toOpenCodeMcpToolName } from '@renderer/services/EasyIdeaDomainToolCatalogService'
import {
  createLiteratureIdeaMap,
  importPdfAsLiteratureReference,
  prepareLiteratureInterpretationContext,
  prepareReferenceBackedIdeaContext
} from '@renderer/services/LiteratureMindMapService'
import {
  applyStayContextEntity,
  resolveResearchClawStayContext
} from '@renderer/services/ResearchClawStayContextService'
import tabsService from '@renderer/services/TabsService'
import { getIdeaTourSteps } from '@renderer/services/tour'
import { useAppDispatch } from '@renderer/store'
import { setResearchClawTaskState } from '@renderer/store/researchClaw'
import { setWorkspaceContext } from '@renderer/store/workspaceContext'
import type { IdeaMap, Reference } from '@renderer/types/easyidea'
import { registerNavigationGuard } from '@renderer/utils/navigationGuard'
import {
  addEdge,
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  type Edge,
  type Node,
  type OnConnectEnd,
  type OnConnectStart,
  ReactFlow,
  type ReactFlowInstance,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useOnSelectionChange
} from '@xyflow/react'
import { Button, message, Modal, Progress, Select, Splitter, Tabs, Tooltip } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import { debounce } from 'lodash'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useLocation, useNavigate, useParams } from 'react-router-dom'
import styled, { createGlobalStyle } from 'styled-components'
import { v4 as uuid } from 'uuid'

import { CrossGenerateButton, type CrossGeneratePromptRequest } from '../cross-generate'
import type { ChatMode } from '../plan-mode/planTypes'
import ModuleChatPanel, {
  MODULE_CHAT_COLLAPSED_WIDTH,
  type ModuleChatMessage,
  type ModuleChatPanelHandle
} from '../shared/ModuleChatPanel'
import { getProjectDataRestoreEventDetail, PROJECT_DATA_RESTORE_EVENT } from '../shared/projectDataRestoreEvents'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import {
  AIGeneratePanel,
  BlockEditDialog,
  type GenerateOptions,
  IDEA_NODE_SOURCE_HANDLE_ID,
  IDEA_NODE_TARGET_HANDLE_ID,
  IdeaOutlinePanel,
  type IdeaPaperReferenceCandidate,
  IdeaTreeEdge,
  type MindMapNodeData,
  NodeDetailPanel,
  NodeEditDialog,
  type NodeSelectionActionPayload,
  nodeTypes,
  type ReferenceBackedGenerateMode,
  setNodeContext,
  SideConnectionDialog,
  SideConnectionEdge
} from './components'
import type { IdeaNodeBlock, IdeaSelectionTarget } from './types/ideaBlocks'
import type { MindMapAction } from './types/mindMapActions'
import { executeActions } from './utils/actionExecutor'
import {
  appendIdeaBlockChild,
  createIdeaBlockId,
  findIdeaBlock,
  findIdeaBlockPath,
  getIdeaNodeBlocks,
  IDEA_BLOCK_COLORS,
  parseIdeaBlockHandleId,
  removeIdeaBlockFromTree,
  serializeIdeaTargetToMarkdown,
  splitIdeaBlockIntoNodes,
  updateIdeaBlockTree
} from './utils/ideaBlocks'
import { layoutTree } from './utils/layoutTree'
import { normalizeIdeaText } from './utils/normalizeIdeaText'
import { extractActionsFromChat } from './utils/parseAIResponse'

// Helper to create default nodes with project name
const createDefaultNodes = (projectName?: string): Node<MindMapNodeData>[] => [
  {
    id: 'root',
    type: 'rootNode',
    position: { x: 400, y: 50 },
    data: { label: projectName || '输入你的研究方向' }
  }
]

const DEFAULT_NODES: Node<MindMapNodeData>[] = createDefaultNodes()

const edgeTypes = {
  ideaTree: IdeaTreeEdge,
  sideConnection: SideConnectionEdge
}

const IDEA_EDGE_INTERACTION_Z_INDEX = 1200
const IDEA_MULTI_SELECTION_KEY_CODE = isMac ? 'Meta' : 'Control'
const IdeaSelectionSync: FC<{
  onChange: (selection: { nodes: Node<MindMapNodeData>[]; edges: Edge[] }) => void
}> = ({ onChange }) => {
  useOnSelectionChange<Node<MindMapNodeData>, Edge>({ onChange })
  return null
}

function applyIdeaNodeSelection(nodes: Node<MindMapNodeData>[], selectedNodeIds: string[]): Node<MindMapNodeData>[] {
  const selectedNodeIdSet = new Set(selectedNodeIds)

  return nodes.map((node) => {
    const isSelected = selectedNodeIdSet.has(node.id)
    return node.selected === isSelected ? node : { ...node, selected: isSelected }
  })
}

function resolveIdeaNodeSelection(
  nodes: Node<MindMapNodeData>[],
  options?: {
    preferredNodeId?: string | null
  }
): {
  selectedNodeId: string | null
  selectedNodeIds: string[]
  nodes: Node<MindMapNodeData>[]
} {
  const preferredNodeId =
    options?.preferredNodeId && nodes.some((node) => node.id === options.preferredNodeId)
      ? options.preferredNodeId
      : null
  const persistedSelectedNodeIds = nodes.filter((node) => !!node.selected).map((node) => node.id)
  const fallbackNodeId = nodes.find((node) => node.id === 'root')?.id || nodes[0]?.id || null
  const selectedNodeIds = preferredNodeId
    ? [preferredNodeId]
    : persistedSelectedNodeIds.length > 0
      ? persistedSelectedNodeIds
      : fallbackNodeId
        ? [fallbackNodeId]
        : []
  const selectedNodeId = selectedNodeIds.at(-1) ?? null

  return {
    selectedNodeId,
    selectedNodeIds,
    nodes: applyIdeaNodeSelection(nodes, selectedNodeIds)
  }
}

function resolveValidMainBranchNodeId(nodes: Node<MindMapNodeData>[], mainBranchNodeId?: string | null): string | null {
  const normalizedMainBranchNodeId = String(mainBranchNodeId || '').trim()
  if (!normalizedMainBranchNodeId) {
    return null
  }
  return nodes.some((node) => node.id === normalizedMainBranchNodeId) ? normalizedMainBranchNodeId : null
}

function normalizeProjectDataPath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/g, '')
    .toLowerCase()
}

function collectIdeaBlockIds(block: IdeaNodeBlock | null | undefined, ids = new Set<string>()): Set<string> {
  if (!block) return ids
  ids.add(block.id)
  block.children?.forEach((child) => collectIdeaBlockIds(child, ids))
  return ids
}

// Undo/Redo history types
interface HistoryEntry {
  nodes: Node<MindMapNodeData>[]
  edges: Edge[]
}

interface BlockEditState {
  mode: 'add' | 'edit'
  nodeId: string
  blockId?: string
  parentBlockId?: string
}

interface ConnectStartState {
  nodeId: string
  handleId?: string | null
  handleType?: string | null
}

interface ConnectCreateMenuState {
  x: number
  y: number
  flowPosition: { x: number; y: number }
  sourceNodeId: string
  sourceHandle?: string | null
  sourceBlockId?: string
}

type ConnectCreateKind = 'normal' | 'compound' | 'paper' | 'internalBlock'

type DebouncedIdeaSave = ((
  mapId: string,
  n: Node<MindMapNodeData>[],
  e: Edge[],
  mbNodeId: string | null,
  chatMsgs: ModuleChatMessage[]
) => void) & {
  cancel: () => void
  flush: () => void
}

const MAX_HISTORY = 50

// 「整理成笔记」的结构化提示词（康奈尔/Zettelkasten 式原子化结构；不需要引用）
const NODE_NOTE_ORGANIZE_PROMPT = [
  '你是科研笔记整理助手。把用户选中的内容（连同其所在整段上下文）整理成一则结构化、便于长期复用与回顾的独立研究笔记（不需要引用/参考文献），并保存进 EasyIdea 的笔记。',
  '遵循康奈尔笔记与 Zettelkasten 的「原子化 + 结构化」原则，用 Markdown 输出。按需选用下列分区，没有内容的分区直接省略、不要硬凑：',
  '- 📌 一句话概述：用一句话点明这段在讲什么。',
  '- 🎯 场景 / 适用：在什么问题、任务或条件下用得上。',
  '- 🧠 核心方法 / 思路：关键做法、机制或步骤（可分点）。',
  '- 🔑 关键点：要记住的结论、要点、对比、数字（分点、简洁）。',
  '- 🧩 术语 / 概念：出现的关键术语 + 一句话解释。',
  '- 💡 启发 / 可迁移：能迁移到别处的洞见或可行动项。',
  '- ❓ 待澄清：尚不清楚、值得进一步查证的问题。',
  '内容要求：忠于原文、不编造；提炼而非照抄；语言精炼；中文为主（保留必要的英文术语）；以用户选中的部分为核心，整段上下文用于理解。',
  '保存要求（必须执行）：整理好后调用笔记工具把这则笔记**新建/保存到 EasyIdea 笔记**——优先 easyidea-domain_notes_create（标题取笔记主题、markdown 为笔记正文）；若该工具不可用，先用 easyidea-domain_mcp_list_tools 查 notes 相关工具，再用 easyidea-domain_mcp_call_tool 调 notes_create 保存。笔记正文只放面向用户的内容，不要把工具过程/清单写进去。',
  '最后在聊天里简要回复：已整理并保存为笔记（给出标题），并附上笔记正文。告知用户可在 EasyIdea「首页 → 研究笔记」中查看这则笔记（不要说什么左侧菜单栏，笔记就在主页的「研究笔记」里）。'
].join('\n')

function hasValidIdeaNodePositions(nodes: Node<MindMapNodeData>[]): boolean {
  return (
    nodes.length > 0 && nodes.every((node) => Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y))
  )
}

function normalizePaperDoi(value?: string) {
  return String(value || '')
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim()
    .toLowerCase()
}

function normalizePaperUrl(value?: string) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '')
    .toLowerCase()
}

function normalizePaperTitle(value?: string) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

function sanitizeMarkdownFileName(value: string): string {
  const normalized = normalizeIdeaText(value)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  return `${normalized || 'idea-node'}.md`
}

function getConnectEventPoint(event: MouseEvent | TouchEvent): { x: number; y: number } | null {
  if ('clientX' in event && 'clientY' in event) {
    return { x: event.clientX, y: event.clientY }
  }
  const touch = event.changedTouches?.[0]
  return touch ? { x: touch.clientX, y: touch.clientY } : null
}

function createStarterIdeaBlocks(kind: 'compound' | 'paper'): IdeaNodeBlock[] {
  if (kind === 'paper') {
    return [
      {
        id: createIdeaBlockId(),
        title: '完整方法结构',
        summary: '写清核心模块、训练流程和关键公式。',
        detail: '',
        color: IDEA_BLOCK_COLORS[0]
      },
      {
        id: createIdeaBlockId(),
        title: '实验设置',
        summary: '数据集、对照方法、指标和消融实验。',
        detail: '',
        color: IDEA_BLOCK_COLORS[1]
      },
      {
        id: createIdeaBlockId(),
        title: '创新点与证据',
        summary: '至少 3 个创新点、支撑论文和验收结论。',
        detail: '',
        color: IDEA_BLOCK_COLORS[2]
      }
    ]
  }

  return [
    {
      id: createIdeaBlockId(),
      title: '核心问题',
      summary: '这个复合节点要解决的主要问题。',
      detail: '',
      color: IDEA_BLOCK_COLORS[0]
    },
    {
      id: createIdeaBlockId(),
      title: '方法路径',
      summary: '可以展开为多个内部步骤或方案块。',
      detail: '',
      color: IDEA_BLOCK_COLORS[1]
    },
    {
      id: createIdeaBlockId(),
      title: '验证与风险',
      summary: '记录实验验证、证据缺口和风险。',
      detail: '',
      color: IDEA_BLOCK_COLORS[2]
    }
  ]
}

function paperMatchesReference(paper: IdeaPaperReferenceCandidate, reference: Reference) {
  const paperDoi = normalizePaperDoi(paper.doi)
  const referenceDoi = normalizePaperDoi(reference.doi)
  if (paperDoi && referenceDoi && paperDoi === referenceDoi) return true

  const paperUrl = normalizePaperUrl(paper.sourceUrl || paper.pdfUrl)
  const referenceUrl = normalizePaperUrl(reference.sourceUrl)
  if (paperUrl && referenceUrl && paperUrl === referenceUrl) return true

  const paperTitle = normalizePaperTitle(paper.title)
  const referenceTitle = normalizePaperTitle(reference.title)
  return !!paperTitle && !!referenceTitle && paperTitle === referenceTitle
}

function mergeReferenceLists(...referenceLists: Reference[][]): Reference[] {
  const merged = new Map<string, Reference>()

  for (const references of referenceLists) {
    for (const reference of references) {
      merged.set(reference.id, reference)
    }
  }

  return Array.from(merged.values())
}

const IdeaPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const isRouteActive = useRouteActivity()
  const dispatch = useAppDispatch()
  const { project, loading: projectLoading } = useProject(id) // Load project context
  const { t } = useTranslation()
  const multiSelectionHint = t('idea.multiSelectionHint', {
    shortcut: isMac ? '⌘' : 'Ctrl',
    defaultValue: '{{shortcut}}+单击：多选'
  })

  useTour({
    tourId: 'idea',
    steps: getIdeaTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  // Load maps for this project
  const maps = useLiveQuery(() => (id ? db.idea_maps.where('projectId').equals(id).toArray() : []), [id])
  const references = useLiveQuery(() => (id ? db.references.where('projectId').equals(id).toArray() : []), [id])
  const [activeMapId, setActiveMapId] = useState<string | null>(null)
  const [initialMapBootstrapState, setInitialMapBootstrapState] = useState<'loading' | 'empty' | 'hasMaps'>('loading')
  const [isActiveMapContentReady, setIsActiveMapContentReady] = useState(false)
  const [hasShownInitialIdeaContent, setHasShownInitialIdeaContent] = useState(false)
  const [externalRestoreTick, setExternalRestoreTick] = useState(0)
  const activeChatSessionIdRef = useRef<string | null>(null)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)

  // Flow state
  const [nodes, setNodes, onNodesChange] = useNodesState(DEFAULT_NODES)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedTarget, setSelectedTarget] = useState<IdeaSelectionTarget | null>(null)
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([])

  // UI state
  const isLocked = false
  const [literatureSelectOpen, setLiteratureSelectOpen] = useState(false)
  const [selectedLiteratureId, setSelectedLiteratureId] = useState<string | undefined>()
  const [referenceGenerateSelectOpen, setReferenceGenerateSelectOpen] = useState(false)
  const [referenceGenerateMode, setReferenceGenerateMode] =
    useState<ReferenceBackedGenerateMode>('interpret_literature')
  const [selectedGenerateReferenceIds, setSelectedGenerateReferenceIds] = useState<string[]>([])
  const [referenceGeneratePreparing, setReferenceGeneratePreparing] = useState(false)
  const [pendingLiteratureGeneration, setPendingLiteratureGeneration] = useState<{
    mapId: string
    referenceId: string
  } | null>(null)
  const [literatureStarting, setLiteratureStarting] = useState(false)
  const [referencePdfImporting, setReferencePdfImporting] = useState(false)
  const [referencePdfImportProgress, setReferencePdfImportProgress] = useState(0)
  const [recentImportedReferences, setRecentImportedReferences] = useState<Reference[]>([])

  useEffect(() => {
    setInitialMapBootstrapState(id ? 'loading' : 'empty')
    setIsActiveMapContentReady(false)
    setHasShownInitialIdeaContent(false)
    setRecentImportedReferences([])
  }, [id])

  // Panel visibility
  const [activeTab, setActiveTab] = useState<string>('ai')
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null)
  const [autoEditAnnotation, setAutoEditAnnotation] = useState(false)

  // Main branch
  const [mainBranchNodeId, setMainBranchNodeId] = useState<string | null>(null)

  // Edit dialog
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null)
  const [blockEditState, setBlockEditState] = useState<BlockEditState | null>(null)
  const [connectCreateMenu, setConnectCreateMenu] = useState<ConnectCreateMenuState | null>(null)

  // Side connection dialog
  const [sideConnectionOpen, setSideConnectionOpen] = useState(false)
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null)

  // Chat
  const [chatMessages, setChatMessages] = useState<ModuleChatMessage[]>([])
  const [chatAssistantBusy, setChatAssistantBusy] = useState(false)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState(false)
  const { hasPendingSend: hasPendingModuleChatSend, queueSend: queueModuleChatSend } = useDeferredModuleChatSend({
    chatPanelRef,
    onModeChange: setChatMode,
    onShowChat: () => setActiveTab('chat'),
    ready: true
  })

  // Undo/Redo history
  const historyRef = useRef<HistoryEntry[]>([])
  const historyIndexRef = useRef(-1)
  const isUndoRedoRef = useRef(false)
  const isLoadingMapRef = useRef(false)
  const hasInitialLoadRef = useRef(false) // Prevents auto-save before first load completes
  const latestNodesRef = useRef<Node<MindMapNodeData>[]>(DEFAULT_NODES)
  const latestEdgesRef = useRef<Edge[]>([])
  const latestActiveMapIdRef = useRef<string | null>(null)
  const latestMainBranchNodeIdRef = useRef<string | null>(null)
  const latestChatMessagesRef = useRef<ModuleChatMessage[]>([])
  const isDragHistoryPausedRef = useRef(false)
  const dragHistoryCommitScheduledRef = useRef(false)
  const hasPendingDragHistoryRef = useRef(false)
  const hasPendingDragSaveRef = useRef(false)
  const dragHistoryCommitFrameRef = useRef<number | null>(null)
  const debouncedSaveRef = useRef<DebouncedIdeaSave | null>(null)
  const connectStartRef = useRef<ConnectStartState | null>(null)

  // ReactFlow instance for viewport control
  const reactFlowInstanceRef = useRef<ReactFlowInstance<Node<MindMapNodeData>, Edge> | null>(null)
  const autoInterpretHandledRef = useRef<string | null>(null)

  // Get selected node
  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedNodeId), [nodes, selectedNodeId])
  const selectedBlockPath = useMemo(() => {
    if (selectedTarget?.kind !== 'block') return []
    const node = nodes.find((candidate) => candidate.id === selectedTarget.nodeId)
    return findIdeaBlockPath(getIdeaNodeBlocks(node?.data), selectedTarget.blockId)
  }, [nodes, selectedTarget])
  const flowNodes = useMemo(
    () =>
      nodes.map((node) => {
        const isTargetNode = selectedTarget?.nodeId === node.id
        const activeBlockId = selectedTarget?.kind === 'block' && isTargetNode ? selectedTarget.blockId : undefined
        const activeBlockIds = selectedTarget?.kind === 'block' && isTargetNode ? selectedBlockIds : undefined
        const activeTargetKind = isTargetNode ? selectedTarget.kind : undefined
        if (!activeBlockId && !activeTargetKind && !activeBlockIds?.length) return node
        return {
          ...node,
          data: {
            ...node.data,
            activeBlockId,
            activeBlockIds,
            activeTargetKind
          }
        }
      }),
    [nodes, selectedBlockIds, selectedTarget]
  )
  useEffect(() => {
    if (!selectedNodeId) {
      if (selectedTarget) setSelectedTarget(null)
      if (selectedBlockIds.length > 0) setSelectedBlockIds([])
      return
    }

    if (!selectedTarget) {
      setSelectedTarget({ kind: 'node', nodeId: selectedNodeId })
      return
    }

    if (!nodes.some((node) => node.id === selectedTarget.nodeId)) {
      setSelectedTarget({ kind: 'node', nodeId: selectedNodeId })
      return
    }

    if (selectedTarget.kind === 'block' && selectedBlockPath.length === 0) {
      setSelectedTarget({ kind: 'node', nodeId: selectedTarget.nodeId })
      setSelectedBlockIds([])
    }
  }, [nodes, selectedBlockIds.length, selectedBlockPath.length, selectedNodeId, selectedTarget])
  const selectedNodes = useMemo(() => {
    if (selectedNodeIds.length > 0) {
      const selectedIdSet = new Set(selectedNodeIds)
      return nodes.filter((node) => selectedIdSet.has(node.id)).map((node) => ({ id: node.id, label: node.data.label }))
    }

    return selectedNode ? [{ id: selectedNode.id, label: selectedNode.data.label }] : []
  }, [nodes, selectedNode, selectedNodeIds])
  const effectiveSelectedNodeIds = useMemo(
    () => (selectedNodeIds.length > 0 ? selectedNodeIds : selectedNodeId ? [selectedNodeId] : []),
    [selectedNodeId, selectedNodeIds]
  )
  const deletableSelectedNodeIds = useMemo(
    () => effectiveSelectedNodeIds.filter((nodeId) => nodeId !== 'root'),
    [effectiveSelectedNodeIds]
  )
  const isMultiNodeSelection = selectedNodes.length > 1
  const activeMap = useMemo(() => maps?.find((map) => map.id === activeMapId) || null, [activeMapId, maps])
  const dbReferences = useMemo(() => references || [], [references])
  const availableReferences = useMemo(
    () => mergeReferenceLists(recentImportedReferences, dbReferences),
    [dbReferences, recentImportedReferences]
  )
  const hasNodeAnnotations = useMemo(() => nodes.some((n) => !!normalizeIdeaText(n.data.annotation).trim()), [nodes])
  const isPaperReferenceAdded = useCallback(
    (paper: IdeaPaperReferenceCandidate) =>
      availableReferences.some((reference) => paperMatchesReference(paper, reference)),
    [availableReferences]
  )
  const selectIdeaTarget = useCallback(
    (target: IdeaSelectionTarget | null, options?: { openDetail?: boolean; center?: boolean }) => {
      setSelectedTarget(target)
      if (!target) {
        setSelectedNodeId(null)
        setSelectedNodeIds([])
        setSelectedBlockIds([])
        return
      }

      const nextSelectionNodeId = target.nodeId
      setSelectedNodeId(nextSelectionNodeId)
      setSelectedNodeIds([nextSelectionNodeId])
      setSelectedBlockIds(target.kind === 'block' ? [target.blockId] : [])
      setNodes((currentNodes) => applyIdeaNodeSelection(currentNodes, [nextSelectionNodeId]))

      if (options?.openDetail) {
        setDetailNodeId(nextSelectionNodeId)
        setActiveTab('detail')
      }

      if (options?.center) {
        const node = nodes.find((candidate) => candidate.id === nextSelectionNodeId)
        if (node) {
          reactFlowInstanceRef.current?.setCenter(node.position.x + 180, node.position.y + 70, {
            zoom: 1,
            duration: 360
          })
        }
      }
    },
    [nodes, setNodes]
  )
  const handleAddPaperReference = useCallback(
    async (paper: IdeaPaperReferenceCandidate) => {
      if (!id) return false

      const title = paper.title.trim()
      if (!title) {
        message.warning(t('idea.toast.paperMissingTitle'))
        return false
      }

      const latestReferences = await db.references.where('projectId').equals(id).toArray()
      if (latestReferences.some((reference) => paperMatchesReference(paper, reference))) {
        message.info(t('idea.toast.paperAlreadyAdded'))
        return true
      }

      await db.references.add({
        id: uuid(),
        projectId: id,
        title,
        authorsJson: JSON.stringify(paper.authors || []),
        abstract: paper.abstract || '',
        importance: 3,
        sourceUrl:
          paper.sourceUrl || paper.pdfUrl || (paper.doi ? `https://doi.org/${normalizePaperDoi(paper.doi)}` : ''),
        bibtex: '',
        aiSummary: paper.rawText || '',
        year: paper.year || '',
        venue: paper.venue || '',
        doi: paper.doi || '',
        createdAt: new Date().toISOString()
      })
      message.success(t('idea.toast.paperAdded'))
      return true
    },
    [id]
  )
  const importPdfForIdeaReference = useCallback(async (): Promise<Reference | null> => {
    if (!id) return null

    const filePath = await window.api.select({
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (!filePath) return null

    const messageKey = 'idea-reference-pdf-import'
    setReferencePdfImporting(true)
    setReferencePdfImportProgress(2)
    message.open({
      key: messageKey,
      type: 'loading',
      content: t('idea.toast.pdfImporting'),
      duration: 0
    })

    try {
      const reference = await importPdfAsLiteratureReference({
        projectId: id,
        pdfPath: filePath,
        projectDataPath: project?.dataPath,
        importance: 10,
        onProgress: (progress) => {
          setReferencePdfImportProgress(Math.max(0, Math.min(100, Math.round(progress))))
        }
      })
      setRecentImportedReferences((current) => mergeReferenceLists([reference], current))
      message.success({
        key: messageKey,
        content: t('idea.toast.pdfImported'),
        duration: 2
      })
      return reference
    } catch {
      message.error({
        key: messageKey,
        content: t('idea.toast.pdfImportFailed'),
        duration: 3
      })
      return null
    } finally {
      setReferencePdfImporting(false)
      setReferencePdfImportProgress(0)
    }
  }, [id, project?.dataPath])

  const handleImportPdfForLiteratureDialog = useCallback(async () => {
    const reference = await importPdfForIdeaReference()
    if (reference) {
      setSelectedLiteratureId(reference.id)
    }
  }, [importPdfForIdeaReference])

  const handleImportPdfForReferenceGenerate = useCallback(async () => {
    const reference = await importPdfForIdeaReference()
    if (reference) {
      setSelectedGenerateReferenceIds((current) => Array.from(new Set([...current, reference.id])))
    }
  }, [importPdfForIdeaReference])

  const buildSelectedNodeContextPrompt = useCallback(() => {
    if (selectedTarget?.kind === 'block') {
      const node = nodes.find((candidate) => candidate.id === selectedTarget.nodeId)
      const blocks = getIdeaNodeBlocks(node?.data)
      const selectedBlockIdList = selectedBlockIds.length > 0 ? selectedBlockIds : [selectedTarget.blockId]
      const selectedBlockDetails = selectedBlockIdList
        .map((blockId, index) => {
          const blockPath = findIdeaBlockPath(blocks, blockId)
          const block = blockPath.at(-1)
          if (!block) return ''
          return [
            `### 选中块 ${index + 1}`,
            `块ID：${block.id}`,
            `块路径：${blockPath.map((item) => item.title).join(' → ')}`,
            `块标题：${block.title}`,
            block.summary ? `概要：${block.summary}` : '',
            block.detail ? `详情：${block.detail}` : '',
            block.annotation ? `批注：${block.annotation}` : ''
          ]
            .filter(Boolean)
            .join('\n')
        })
        .filter(Boolean)
      if (node && selectedBlockDetails.length > 0) {
        const targetWriteRules = [
          '## 当前目标父节点写回规则',
          `目标父节点ID：${node.id}`,
          `目标父节点标题：${node.data.label || ''}`,
          '新增外部画布节点时，idea_add_node.parentId 必须使用上述目标父节点ID；只有目标父节点ID就是 root 时才允许使用 root。',
          '如果用户要求论文创造、研究方案、文献解读、深入研究等结构化产物，新聚合节点应作为该目标父节点的外部子节点创建；不要写成内部块 children，也不要改挂到同名根节点。'
        ]
          .filter(Boolean)
          .join('\n')
        return [
          selectedBlockDetails.length > 1 ? '## 当前选中多个内部块上下文' : '## 当前选中块上下文',
          activeMapId ? `导图ID：${activeMapId}` : '',
          activeMap?.title ? `导图标题：${activeMap.title}` : '',
          `节点ID：${node.id}`,
          `节点标题：${node.data.label || ''}`,
          '规则：内部块不能再创建 children 子块；需要丰富时请直接改写该块 summary/detail，或创建真实外部画布节点。不要把新增内容藏到 block.children。',
          '使用 idea_edit_node 修改 blocks 时，只传要修改的内部块；不要为未修改内部块传只有 id/title 或空 summary/detail 的占位项。',
          targetWriteRules,
          selectedBlockDetails.join('\n\n')
        ]
          .filter(Boolean)
          .join('\n')
      }
    }

    if (selectedNodeIds.length === 0) {
      return ''
    }

    const selectedSet = new Set(selectedNodeIds)
    const selectedNodeDetails = nodes
      .filter((node) => selectedSet.has(node.id))
      .map((node) => {
        const parentEdge = edges.find((edge) => edge.target === node.id && !edge.data?.isSideConnection)
        const parentNode = parentEdge ? nodes.find((candidate) => candidate.id === parentEdge.source) : undefined
        const childNodes = edges
          .filter((edge) => edge.source === node.id && !edge.data?.isSideConnection)
          .map((edge) => nodes.find((candidate) => candidate.id === edge.target))
          .filter((item): item is Node<MindMapNodeData> => !!item)
        return [
          activeMapId ? `导图ID：${activeMapId}` : '',
          activeMap?.title ? `导图标题：${activeMap.title}` : '',
          `节点ID：${node.id}`,
          `标题：${node.data.label || ''}`,
          node.data.description ? `描述：${node.data.description}` : '',
          getIdeaNodeBlocks(node.data).length > 0
            ? `内部块：${getIdeaNodeBlocks(node.data)
                .map((block) => `${block.title}${block.summary ? `（${block.summary}）` : ''}`)
                .join('；')}`
            : '',
          parentNode ? `父节点：${parentNode.data.label || parentNode.id}（nodeId：${parentNode.id}）` : '',
          childNodes.length > 0
            ? `直接子节点：${childNodes.map((item) => `${item.data.label || item.id}（nodeId：${item.id}）`).join('；')}`
            : ''
        ]
          .filter(Boolean)
          .join('\n')
      })

    const targetNode = selectedNodes.length === 1 ? nodes.find((node) => node.id === selectedNodes[0].id) : undefined
    const targetWriteRules = targetNode
      ? [
          '## 当前目标父节点写回规则',
          `目标父节点ID：${targetNode.id}`,
          `目标父节点标题：${targetNode.data.label || ''}`,
          '新增外部画布节点时，idea_add_node.parentId 必须使用上述目标父节点ID；只有目标父节点ID就是 root 时才允许使用 root。',
          '如果用户要求论文创造、研究方案、文献解读、深入研究等结构化产物，新聚合节点应作为该目标父节点的外部子节点创建；不要写成内部块 children，也不要改挂到同名根节点。'
        ]
          .filter(Boolean)
          .join('\n')
      : ''

    return selectedNodeDetails.length > 0
      ? ['## 当前选中节点上下文', targetWriteRules, selectedNodeDetails.join('\n\n')].filter(Boolean).join('\n\n')
      : ''
  }, [activeMap?.title, activeMapId, edges, nodes, selectedBlockIds, selectedNodeIds, selectedNodes, selectedTarget])

  useEffect(() => {
    if (!isRouteActive) {
      return
    }

    let disposed = false

    void resolveResearchClawStayContext(location.pathname)
      .then((baseContext) => {
        if (disposed) {
          return
        }

        const nextContext = activeMap
          ? applyStayContextEntity(baseContext, {
              entityType: 'idea-map',
              entityId: activeMap.id,
              entityLabel: activeMap.title?.trim() || '未命名导图'
            })
          : baseContext

        const selectedNodeSummary =
          selectedTarget?.kind === 'block'
            ? (() => {
                const node = nodes.find((candidate) => candidate.id === selectedTarget.nodeId)
                const block = findIdeaBlock(getIdeaNodeBlocks(node?.data), selectedTarget.blockId)
                return `- 当前选中块：${block?.title || selectedTarget.blockId} (${selectedTarget.blockId})，所属节点：${node?.data.label || selectedTarget.nodeId} (${selectedTarget.nodeId})`
              })()
            : selectedNodes.length
              ? `- 当前选中节点：${selectedNodes.map((node) => `${node.label || node.id} (${node.id})`).join('；')}`
              : '- 当前选中节点：无'
        const selectedTargetWriteRule =
          selectedTarget?.kind === 'block'
            ? `- 当前目标父节点ID：${selectedTarget.nodeId}。如需新增外部画布节点，idea_add_node.parentId 必须使用该节点ID；不要写入内部块 children。`
            : selectedNodes.length === 1
              ? `- 当前目标父节点ID：${selectedNodes[0].id}。如需新增外部画布节点，idea_add_node.parentId 必须使用该节点ID；除非该ID就是 root，否则不要使用 root。`
              : selectedNodes.length > 1
                ? `- 当前多选节点ID：${selectedNodes.map((node) => node.id).join('，')}。需要新增综合节点时，必须在结果中说明选择哪个真实 nodeId 作为 parentId。`
                : ''
        const mainBranchNodeSummary = mainBranchNodeId
          ? (() => {
              const mainBranchNode = nodes.find((node) => node.id === mainBranchNodeId)
              return `- 当前主支路节点：${mainBranchNode?.data.label || mainBranchNodeId} (${mainBranchNodeId})`
            })()
          : '- 当前主支路节点：未设置'
        const ideaPromptContext = [
          nextContext.promptContext,
          activeMapId ? `- 当前导图ID：${activeMapId}` : '',
          activeMap?.title ? `- 当前导图标题：${activeMap.title}` : '',
          mainBranchNodeSummary,
          selectedNodeSummary,
          selectedTargetWriteRule,
          `- 解释主支路、扩展节点、读取节点详情时，应优先调用 ${toOpenCodeMcpToolName('idea_get_maps')} / ${toOpenCodeMcpToolName('idea_get_main_branch')} / ${toOpenCodeMcpToolName('idea_get_node_detail')} 等真实工具。`,
          `- 如果当前项目还没有任何导图，而用户明确要求创建导图，应直接调用 ${toOpenCodeMcpToolName('idea_create_map')}。`,
          `- 如需设置主支路或删除整张导图，应直接调用 ${toOpenCodeMcpToolName('idea_set_main_branch')} / ${toOpenCodeMcpToolName('idea_delete_map')}。`
        ]
          .filter(Boolean)
          .join('\n')

        dispatch(
          setWorkspaceContext({
            route: nextContext.route,
            moduleKey: nextContext.moduleKey,
            projectId: nextContext.projectId,
            projectLabel: nextContext.projectLabel,
            entityType: nextContext.entityType,
            entityId: nextContext.entityId,
            entityLabel: nextContext.entityLabel,
            label: nextContext.label,
            promptContext: ideaPromptContext
          })
        )
        dispatch(
          setResearchClawTaskState({
            currentStayRoute: nextContext.route,
            currentStayLabel: nextContext.label,
            currentStayContext: ideaPromptContext
          })
        )
      })
      .catch(() => undefined)

    return () => {
      disposed = true
    }
  }, [
    activeMap,
    activeMapId,
    dispatch,
    isRouteActive,
    location.pathname,
    mainBranchNodeId,
    nodes,
    selectedNodes,
    selectedTarget
  ])

  // Compute main branch path (ancestors + selected node + all descendants)
  const mainBranchPath = useMemo(() => {
    if (!mainBranchNodeId) return { nodeIds: new Set<string>(), edgeIds: new Set<string>() }
    const nodeIds = new Set<string>()
    const edgeIds = new Set<string>()

    // Trace up to root (ancestors)
    let currentId: string | null = mainBranchNodeId
    while (currentId) {
      nodeIds.add(currentId)
      const parentEdge = edges.find((e) => e.target === currentId && !e.data?.isSideConnection)
      if (parentEdge) {
        edgeIds.add(parentEdge.id)
        currentId = parentEdge.source
      } else {
        currentId = null
      }
    }

    // Collect all descendants (children, grandchildren, etc.)
    const collectDescendants = (nid: string) => {
      const childEdges = edges.filter((e) => e.source === nid && !e.data?.isSideConnection)
      for (const ce of childEdges) {
        if (!nodeIds.has(ce.target)) {
          nodeIds.add(ce.target)
          edgeIds.add(ce.id)
          collectDescendants(ce.target)
        }
      }
    }
    collectDescendants(mainBranchNodeId)

    return { nodeIds, edgeIds }
  }, [mainBranchNodeId, edges])

  // Apply main branch styling to nodes
  useEffect(() => {
    if (!mainBranchNodeId && !nodes.some((n) => n.data.isMainBranch)) return
    setNodes((nds) =>
      nds.map((n) => {
        const shouldBe = mainBranchPath.nodeIds.has(n.id)
        if (n.data.isMainBranch !== shouldBe) {
          return { ...n, data: { ...n.data, isMainBranch: shouldBe } }
        }
        return n
      })
    )
  }, [mainBranchPath]) // eslint-disable-line react-hooks/exhaustive-deps

  // Apply main branch styling to edges
  const styledEdges = useMemo(() => {
    return edges.map((e) => {
      const sourceHandle = parseIdeaBlockHandleId(e.sourceHandle)
      const targetHandle = parseIdeaBlockHandleId(e.targetHandle)
      const isTreeEdge = !e.data?.isSideConnection
      const edgeWithNodeHandles: Edge = {
        ...e,
        type: isTreeEdge ? 'ideaTree' : e.type,
        zIndex: Math.max(typeof e.zIndex === 'number' ? e.zIndex : 0, IDEA_EDGE_INTERACTION_Z_INDEX),
        sourceHandle: !sourceHandle && !e.sourceHandle ? IDEA_NODE_SOURCE_HANDLE_ID : e.sourceHandle || undefined,
        targetHandle: !targetHandle && !e.targetHandle ? IDEA_NODE_TARGET_HANDLE_ID : e.targetHandle || undefined
      }

      if (mainBranchPath.edgeIds.has(e.id)) {
        return { ...edgeWithNodeHandles, style: { stroke: '#f59e0b', strokeWidth: 3 }, animated: false }
      }
      const sourceNode = nodes.find((node) => node.id === e.source)
      const targetNode = nodes.find((node) => node.id === e.target)
      const handleBlock =
        (sourceHandle && findIdeaBlock(getIdeaNodeBlocks(sourceNode?.data), sourceHandle.blockId)) ||
        (targetHandle && findIdeaBlock(getIdeaNodeBlocks(targetNode?.data), targetHandle.blockId))
      if (handleBlock?.color) {
        return {
          ...edgeWithNodeHandles,
          style: { ...e.style, stroke: handleBlock.color, strokeWidth: 2 },
          animated: false
        }
      }
      return edgeWithNodeHandles
    })
  }, [edges, mainBranchPath, nodes])

  // --- Undo/Redo helpers ---
  const pushHistory = useCallback((newNodes: Node<MindMapNodeData>[], newEdges: Edge[]) => {
    if (isUndoRedoRef.current || isLoadingMapRef.current) return
    const entry: HistoryEntry = {
      nodes: JSON.parse(JSON.stringify(newNodes)),
      edges: JSON.parse(JSON.stringify(newEdges))
    }
    // Truncate any forward history
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1)
    historyRef.current.push(entry)
    if (historyRef.current.length > MAX_HISTORY) {
      historyRef.current.shift()
    } else {
      historyIndexRef.current++
    }
  }, [])

  const canUndo = historyIndexRef.current > 0
  const canRedo = historyIndexRef.current < historyRef.current.length - 1

  const flushCurrentEditorStateSnapshot = useCallback(() => {
    currentNodesJsonRef.current = JSON.stringify(latestNodesRef.current)
    currentEdgesJsonRef.current = JSON.stringify(latestEdgesRef.current)
    currentMainBranchNodeIdRef.current = latestMainBranchNodeIdRef.current
  }, [])

  const commitDragNodeEdgeSnapshot = useCallback(() => {
    const nodesJson = JSON.stringify(latestNodesRef.current)
    const edgesJson = JSON.stringify(latestEdgesRef.current)

    prevNodesRef.current = nodesJson
    prevEdgesRef.current = edgesJson
    currentNodesJsonRef.current = nodesJson
    currentEdgesJsonRef.current = edgesJson
    currentMainBranchNodeIdRef.current = latestMainBranchNodeIdRef.current
  }, [])

  const flushPendingDragSave = useCallback(() => {
    const debouncedSaveFn = debouncedSaveRef.current
    const mapId = latestActiveMapIdRef.current
    if (!mapId || !hasPendingDragSaveRef.current || !debouncedSaveFn) {
      return
    }

    hasPendingDragSaveRef.current = false
    debouncedSaveFn(
      mapId,
      latestNodesRef.current,
      latestEdgesRef.current,
      latestMainBranchNodeIdRef.current,
      latestChatMessagesRef.current
    )
  }, [])

  const handleDragHistoryStart = useCallback(() => {
    const debouncedSaveFn = debouncedSaveRef.current

    if (dragHistoryCommitFrameRef.current !== null) {
      window.cancelAnimationFrame(dragHistoryCommitFrameRef.current)
      dragHistoryCommitFrameRef.current = null
    }

    debouncedSaveFn?.cancel()
    dragHistoryCommitScheduledRef.current = false
    hasPendingDragHistoryRef.current = false
    hasPendingDragSaveRef.current = true
    isDragHistoryPausedRef.current = true
  }, [])

  const handleDragHistoryStop = useCallback(() => {
    isDragHistoryPausedRef.current = false

    if (dragHistoryCommitFrameRef.current !== null) {
      window.cancelAnimationFrame(dragHistoryCommitFrameRef.current)
    }

    dragHistoryCommitScheduledRef.current = true
    dragHistoryCommitFrameRef.current = window.requestAnimationFrame(() => {
      dragHistoryCommitFrameRef.current = null
      dragHistoryCommitScheduledRef.current = false
      commitDragNodeEdgeSnapshot()

      if (hasPendingDragHistoryRef.current) {
        hasPendingDragHistoryRef.current = false
        pushHistory(latestNodesRef.current, latestEdgesRef.current)
      }

      flushPendingDragSave()
    })
  }, [commitDragNodeEdgeSnapshot, flushPendingDragSave, pushHistory])

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current <= 0) return
    isUndoRedoRef.current = true
    historyIndexRef.current--
    const entry = historyRef.current[historyIndexRef.current]
    setNodes(JSON.parse(JSON.stringify(entry.nodes)))
    setEdges(JSON.parse(JSON.stringify(entry.edges)))
    // Use setTimeout to reset flag after React state update
    setTimeout(() => {
      isUndoRedoRef.current = false
    }, 0)
  }, [setNodes, setEdges])

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return
    isUndoRedoRef.current = true
    historyIndexRef.current++
    const entry = historyRef.current[historyIndexRef.current]
    setNodes(JSON.parse(JSON.stringify(entry.nodes)))
    setEdges(JSON.parse(JSON.stringify(entry.edges)))
    setTimeout(() => {
      isUndoRedoRef.current = false
    }, 0)
  }, [setNodes, setEdges])

  // Keyboard shortcuts for undo/redo
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        if (e.shiftKey) {
          e.preventDefault()
          handleRedo()
        } else {
          e.preventDefault()
          handleUndo()
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
        e.preventDefault()
        handleRedo()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleUndo, handleRedo])

  // --- Auto-save (debounced) ---
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedSave = useCallback(
    debounce(
      async (
        mapId: string,
        n: Node<MindMapNodeData>[],
        e: Edge[],
        mbNodeId: string | null,
        chatMsgs: ModuleChatMessage[]
      ) => {
        try {
          const nodesJson = JSON.stringify(n)
          const edgesJson = JSON.stringify(e)
          const chatMessagesJson = chatMsgs.length > 0 ? JSON.stringify(chatMsgs) : undefined
          // Save to both Dexie and SQLite in parallel for reliability
          const dexieSave = db.idea_maps.update(mapId, {
            nodesJson,
            edgesJson,
            mainBranchNodeId: mbNodeId || undefined,
            chatMessagesJson
          })
          const sqliteSave = window.api.ideamap
            .update(mapId, {
              nodesJson,
              edgesJson,
              mainBranchNodeId: mbNodeId || null,
              chatMessagesJson: chatMessagesJson || null
            })
            .catch((ipcError: unknown) => {
              console.error('SQLite save failed:', ipcError)
            })
          await Promise.all([dexieSave, sqliteSave])
        } catch (error) {
          console.error('Auto-save failed:', error)
        }
      },
      500
    ),
    []
  )
  debouncedSaveRef.current = debouncedSave

  useEffect(() => {
    const handleProjectDataRestore = (event: Event) => {
      const detail = getProjectDataRestoreEventDetail(event)
      if (!detail) {
        return
      }

      const dataPathMatches =
        detail.dataPath &&
        project?.dataPath &&
        normalizeProjectDataPath(detail.dataPath) === normalizeProjectDataPath(project.dataPath)
      if (detail.projectId && detail.projectId !== id && !dataPathMatches) {
        return
      }
      if (!detail.projectId && !dataPathMatches) {
        return
      }

      debouncedSave.cancel()
      hasPendingDragSaveRef.current = false
      hasPendingDragHistoryRef.current = false
      if (detail.phase === 'completed') {
        setExternalRestoreTick((value) => value + 1)
      }
    }

    window.addEventListener(PROJECT_DATA_RESTORE_EVENT, handleProjectDataRestore)
    return () => window.removeEventListener(PROJECT_DATA_RESTORE_EVENT, handleProjectDataRestore)
  }, [debouncedSave, id, project?.dataPath])

  // Flush save on unmount and window close
  useEffect(() => {
    const handleBeforeUnload = () => {
      flushPendingDragSave()
      debouncedSave.flush()
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload)
      flushPendingDragSave()
      debouncedSave.flush()
    }
  }, [debouncedSave, flushPendingDragSave])

  useEffect(() => {
    return () => {
      if (dragHistoryCommitFrameRef.current !== null) {
        window.cancelAnimationFrame(dragHistoryCommitFrameRef.current)
      }
    }
  }, [])

  // Track nodes/edges changes for auto-save and history
  // Initialize prevRefs to match DEFAULT_NODES to prevent saving default state on mount
  const prevNodesRef = useRef<string>(JSON.stringify(DEFAULT_NODES))
  const prevEdgesRef = useRef<string>('[]')

  useEffect(() => {
    // Block auto-save before first load completes to prevent overwriting real data with DEFAULT_NODES
    if (!activeMapId || isLoadingMapRef.current || !hasInitialLoadRef.current) return

    if (isDragHistoryPausedRef.current || dragHistoryCommitScheduledRef.current) {
      hasPendingDragHistoryRef.current = true
      hasPendingDragSaveRef.current = true
      return
    }

    const nodesJson = JSON.stringify(nodes)
    const edgesJson = JSON.stringify(edges)
    if (nodesJson === prevNodesRef.current && edgesJson === prevEdgesRef.current) return
    prevNodesRef.current = nodesJson
    prevEdgesRef.current = edgesJson
    // Push to undo history
    pushHistory(nodes, edges)
    hasPendingDragSaveRef.current = false
    // Auto-save (include mainBranchNodeId and chatMessages)
    debouncedSave(activeMapId, nodes, edges, mainBranchNodeId, chatMessages)
  }, [nodes, edges, activeMapId, pushHistory, debouncedSave, mainBranchNodeId, chatMessages])

  // Also save when mainBranchNodeId or chatMessages change independently
  useEffect(() => {
    if (!activeMapId || isLoadingMapRef.current || !hasInitialLoadRef.current) return

    if (isDragHistoryPausedRef.current || dragHistoryCommitScheduledRef.current) {
      hasPendingDragSaveRef.current = true
      return
    }

    debouncedSave(activeMapId, nodes, edges, mainBranchNodeId, chatMessages)
  }, [mainBranchNodeId, chatMessages]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-select first map
  useEffect(() => {
    if (maps && maps.length > 0 && !activeMapId) {
      setActiveMapId(maps[0].id)
    }
  }, [maps, activeMapId])

  useEffect(() => {
    if (!activeMapId) {
      setIsActiveMapContentReady(false)
    }
  }, [activeMapId])

  // Sync between SQLite and Dexie on mount (ensures data persists across restarts)
  // SQLite (JSON files) is the source of truth — always prefer its data
  useEffect(() => {
    if (!id) {
      setInitialMapBootstrapState('empty')
      return
    }

    let cancelled = false

    const syncData = async () => {
      try {
        const sqliteMaps = await window.api.ideamap.list(id)
        const sqliteIds = new Set(sqliteMaps?.map((m: any) => m.id) || [])

        // Restore maps from SQLite to Dexie (always update from SQLite as source of truth)
        if (Array.isArray(sqliteMaps) && sqliteMaps.length > 0) {
          for (const sm of sqliteMaps) {
            const existing = await db.idea_maps.get(sm.id)
            if (!existing) {
              // Map missing in Dexie — restore from SQLite
              await db.idea_maps.put({
                id: sm.id,
                projectId: sm.projectId,
                title: sm.title,
                nodesJson: sm.nodesJson,
                edgesJson: sm.edgesJson,
                mode: sm.mode || 'normal',
                referenceId: sm.referenceId,
                mainBranchNodeId: sm.mainBranchNodeId,
                chatMessagesJson: sm.chatMessagesJson
              })
            } else {
              // Map exists in Dexie — check if SQLite has richer data (more nodes)
              const dexieNodes = JSON.parse(existing.nodesJson || '[]')
              const sqliteNodes = JSON.parse(sm.nodesJson || '[]')
              if (sqliteNodes.length > dexieNodes.length || (dexieNodes.length <= 1 && sqliteNodes.length > 1)) {
                await db.idea_maps.update(sm.id, {
                  nodesJson: sm.nodesJson,
                  edgesJson: sm.edgesJson,
                  referenceId: sm.referenceId,
                  mainBranchNodeId: sm.mainBranchNodeId,
                  chatMessagesJson: sm.chatMessagesJson
                })
              }
            }
          }
        }

        // Push Dexie maps to SQLite (if missing in SQLite)
        const dexieMaps = await db.idea_maps.where('projectId').equals(id).toArray()
        for (const dm of dexieMaps) {
          if (!sqliteIds.has(dm.id)) {
            try {
              await window.api.ideamap.create({
                id: dm.id,
                projectId: dm.projectId,
                title: dm.title,
                initialNodes: JSON.parse(dm.nodesJson || '[]'),
                initialEdges: JSON.parse(dm.edgesJson || '[]'),
                referenceId: dm.referenceId
              })
              // Also update extra fields that create doesn't cover
              await window.api.ideamap.update(dm.id, {
                referenceId: dm.referenceId,
                mainBranchNodeId: dm.mainBranchNodeId || null,
                chatMessagesJson: dm.chatMessagesJson || null
              })
            } catch {
              /* ignore individual map sync errors */
            }
          }
        }
      } catch (err) {
        console.warn('Data sync failed:', err)
      } finally {
        const finalMapCount = await db.idea_maps
          .where('projectId')
          .equals(id)
          .count()
          .catch(() => 0)
        if (!cancelled) {
          setInitialMapBootstrapState(finalMapCount > 0 ? 'hasMaps' : 'empty')
        }
      }
    }

    void syncData()

    return () => {
      cancelled = true
    }
  }, [id])

  useEffect(() => {
    if (initialMapBootstrapState === 'loading' && Array.isArray(maps) && maps.length > 0) {
      setInitialMapBootstrapState('hasMaps')
    }
  }, [initialMapBootstrapState, maps])

  // Load map data when active map changes or maps data is updated (e.g., after sync)
  // Use a ref to track the last loaded nodesJson to avoid reloading during normal editing
  const lastLoadedNodesJsonRef = useRef<string>('')
  const lastLoadedEdgesJsonRef = useRef<string>('[]')
  const lastLoadedMainBranchNodeIdRef = useRef<string | null>(null)
  const lastLoadedMapIdRef = useRef<string | null>(null)
  const lastHandledExternalRestoreTickRef = useRef(0)
  const currentNodesJsonRef = useRef<string>(JSON.stringify(DEFAULT_NODES))
  const currentEdgesJsonRef = useRef<string>('[]')
  const currentMainBranchNodeIdRef = useRef<string | null>(null)

  useEffect(() => {
    latestActiveMapIdRef.current = activeMapId
    latestChatMessagesRef.current = chatMessages
    latestNodesRef.current = nodes
    latestEdgesRef.current = edges
    latestMainBranchNodeIdRef.current = mainBranchNodeId || null

    if (isDragHistoryPausedRef.current || dragHistoryCommitScheduledRef.current) {
      return
    }

    flushCurrentEditorStateSnapshot()
  }, [activeMapId, chatMessages, edges, flushCurrentEditorStateSnapshot, mainBranchNodeId, nodes])

  useEffect(() => {
    if (!activeMapId || !maps) return
    const mapToLoad = maps.find((m) => m.id === activeMapId)
    if (!mapToLoad) return

    // Force reload if activeMapId changed (switching maps)
    const mapIdChanged = lastLoadedMapIdRef.current !== activeMapId
    const externalRestoreChanged = lastHandledExternalRestoreTickRef.current !== externalRestoreTick
    const mapNodesJson = mapToLoad.nodesJson || '[]'
    const mapEdgesJson = mapToLoad.edgesJson || '[]'
    let mapMainBranchNodeId = mapToLoad.mainBranchNodeId || null
    if (mapMainBranchNodeId) {
      try {
        const mapNodes = JSON.parse(mapNodesJson) as Node<MindMapNodeData>[]
        const validMainBranchNodeId = resolveValidMainBranchNodeId(mapNodes, mapMainBranchNodeId)
        if (!validMainBranchNodeId) {
          void db.idea_maps.update(activeMapId, { mainBranchNodeId: undefined })
          void window.api.ideamap.update(activeMapId, { mainBranchNodeId: null }).catch(() => undefined)
        }
        mapMainBranchNodeId = validMainBranchNodeId
      } catch {
        mapMainBranchNodeId = null
      }
    }

    // Skip reload if the data hasn't changed from what we last loaded AND map ID is the same
    // This prevents re-loading during normal editing (auto-save updates Dexie which triggers useLiveQuery)
    if (
      !mapIdChanged &&
      !externalRestoreChanged &&
      lastLoadedNodesJsonRef.current === mapNodesJson &&
      lastLoadedEdgesJsonRef.current === mapEdgesJson &&
      lastLoadedMainBranchNodeIdRef.current === mapMainBranchNodeId &&
      !isLoadingMapRef.current
    ) {
      return
    }

    if (!mapIdChanged && !externalRestoreChanged) {
      const sameAsCurrentEditorState =
        currentNodesJsonRef.current === mapNodesJson &&
        currentEdgesJsonRef.current === mapEdgesJson &&
        currentMainBranchNodeIdRef.current === mapMainBranchNodeId

      if (sameAsCurrentEditorState) {
        lastLoadedNodesJsonRef.current = mapNodesJson
        lastLoadedEdgesJsonRef.current = mapEdgesJson
        lastLoadedMainBranchNodeIdRef.current = mapMainBranchNodeId
        lastLoadedMapIdRef.current = activeMapId
        return
      }
    }

    // Cancel any pending debounced save to prevent overwriting with stale data
    debouncedSave.cancel()
    isLoadingMapRef.current = true
    setIsActiveMapContentReady(false)
    try {
      const parsedNodes = JSON.parse(mapToLoad.nodesJson || '[]')
      const parsedEdges = JSON.parse(mapToLoad.edgesJson || '[]')
      const loadedNodes = parsedNodes.length > 0 ? parsedNodes : DEFAULT_NODES
      const loadedEdges = parsedEdges
      const displayNodes = hasValidIdeaNodePositions(loadedNodes) ? loadedNodes : layoutTree(loadedNodes, loadedEdges)
      const restoredSelection = resolveIdeaNodeSelection(displayNodes)
      setNodes(restoredSelection.nodes)
      setEdges(loadedEdges)
      // Restore main branch
      setMainBranchNodeId(mapMainBranchNodeId)
      // Restore chat messages
      try {
        const savedChat = mapToLoad.chatMessagesJson ? JSON.parse(mapToLoad.chatMessagesJson) : []
        setChatMessages(savedChat)
      } catch {
        setChatMessages([])
      }
      // Reset history with initial state
      historyRef.current = [
        { nodes: JSON.parse(JSON.stringify(restoredSelection.nodes)), edges: JSON.parse(JSON.stringify(loadedEdges)) }
      ]
      historyIndexRef.current = 0
      prevNodesRef.current = JSON.stringify(restoredSelection.nodes)
      prevEdgesRef.current = JSON.stringify(loadedEdges)
      lastLoadedNodesJsonRef.current = mapToLoad.nodesJson || '[]'
      lastLoadedEdgesJsonRef.current = mapToLoad.edgesJson || '[]'
      lastLoadedMainBranchNodeIdRef.current = mapMainBranchNodeId
      lastLoadedMapIdRef.current = activeMapId
      lastHandledExternalRestoreTickRef.current = externalRestoreTick
      setSelectedNodeId(restoredSelection.selectedNodeId)
      setSelectedNodeIds(restoredSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget(
        restoredSelection.selectedNodeId ? { kind: 'node', nodeId: restoredSelection.selectedNodeId } : null
      )
    } catch {
      const fallbackSelection = resolveIdeaNodeSelection(DEFAULT_NODES, { preferredNodeId: 'root' })
      setNodes(fallbackSelection.nodes)
      setEdges([])
      setMainBranchNodeId(null)
      setChatMessages([])
      historyRef.current = [{ nodes: JSON.parse(JSON.stringify(fallbackSelection.nodes)), edges: [] }]
      historyIndexRef.current = 0
      prevNodesRef.current = JSON.stringify(fallbackSelection.nodes)
      prevEdgesRef.current = '[]'
      lastLoadedNodesJsonRef.current = ''
      lastLoadedEdgesJsonRef.current = '[]'
      lastLoadedMainBranchNodeIdRef.current = null
      lastHandledExternalRestoreTickRef.current = externalRestoreTick
      setSelectedNodeId(fallbackSelection.selectedNodeId)
      setSelectedNodeIds(fallbackSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget(
        fallbackSelection.selectedNodeId ? { kind: 'node', nodeId: fallbackSelection.selectedNodeId } : null
      )
    }
    // Delay resetting the flag to avoid the useEffect for auto-save picking up the load
    setTimeout(() => {
      isLoadingMapRef.current = false
      hasInitialLoadRef.current = true // Enable auto-save only after first load completes
      setIsActiveMapContentReady(true)
      // Fit view after nodes are rendered to ensure viewport centers on nodes
      reactFlowInstanceRef.current?.fitView({ duration: 300 })
    }, 100)
  }, [activeMapId, externalRestoreTick, maps]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (hasShownInitialIdeaContent) {
      return
    }

    if (projectLoading || maps === undefined || initialMapBootstrapState === 'loading') {
      return
    }

    if (initialMapBootstrapState === 'hasMaps') {
      if (activeMapId && isActiveMapContentReady) {
        setHasShownInitialIdeaContent(true)
      }
      return
    }

    setHasShownInitialIdeaContent(true)
  }, [activeMapId, hasShownInitialIdeaContent, initialMapBootstrapState, isActiveMapContentReady, maps, projectLoading])

  // Handle set main branch
  const handleSetMainBranch = useCallback(
    (nodeId: string) => {
      if (isMultiNodeSelection) return
      // Toggle: if same node, clear; otherwise set
      setMainBranchNodeId((prev) => (prev === nodeId ? null : nodeId))
    },
    [isMultiNodeSelection]
  )

  // Main branch warning modal state
  const [mainBranchWarningOpen, setMainBranchWarningOpen] = useState(false)
  const pendingNavigationRef = useRef<string | null>(null)
  const navigate = useNavigate()
  const isNavigationGuardOwnerActive =
    isRouteActive && Boolean(matchPath({ path: '/project/:id/idea', end: true }, location.pathname))

  // Check if should warn about main branch
  const shouldWarnMainBranch = useCallback(() => {
    // Only warn if:
    // 1. Has nodes (not empty map)
    // 2. No main branch set
    const hasNodes = nodes.length > 1 || (nodes.length === 1 && nodes[0].id !== 'root')
    return hasNodes && !mainBranchNodeId
  }, [nodes, mainBranchNodeId])

  // Register navigation guard on window for ProjectLayout to call
  useEffect(() => {
    if (!isNavigationGuardOwnerActive) {
      return
    }

    return registerNavigationGuard({
      moduleName: 'idea',
      shouldBlock: () => shouldWarnMainBranch(),
      showWarning: (targetPath: string) => {
        pendingNavigationRef.current = targetPath
        setMainBranchWarningOpen(true)
      }
    })
  }, [isNavigationGuardOwnerActive, shouldWarnMainBranch])

  useEffect(() => {
    if (isNavigationGuardOwnerActive) {
      return
    }

    setMainBranchWarningOpen(false)
    pendingNavigationRef.current = null
  }, [isNavigationGuardOwnerActive])

  // Handle main branch warning actions
  const handleMainBranchWarningProceed = useCallback(() => {
    setMainBranchWarningOpen(false)
    if (pendingNavigationRef.current) {
      // Check if this is a tab close action
      if (pendingNavigationRef.current.startsWith('__close_tab__:')) {
        const tabId = pendingNavigationRef.current.replace('__close_tab__:', '')
        tabsService.closeTab(tabId)
      } else {
        navigate(pendingNavigationRef.current)
      }
      pendingNavigationRef.current = null
    }
  }, [navigate])

  const handleMainBranchWarningCancel = useCallback(() => {
    setMainBranchWarningOpen(false)
    pendingNavigationRef.current = null
  }, [])

  // Handle annotation (open detail panel with annotation editing)
  const handleAnnotate = useCallback(
    (nodeId: string) => {
      if (isMultiNodeSelection) return
      setSelectedBlockIds([])
      setSelectedTarget({ kind: 'node', nodeId })
      setDetailNodeId(nodeId)
      setActiveTab('detail')
      setAutoEditAnnotation(true)
    },
    [isMultiNodeSelection]
  )

  // Handle view detail
  const handleViewDetail = useCallback((nodeId: string) => {
    setSelectedBlockIds([])
    setSelectedTarget({ kind: 'node', nodeId })
    setDetailNodeId(nodeId)
    setActiveTab('detail')
  }, [])

  // Save annotation
  const handleSaveAnnotation = useCallback(
    (nodeId: string, annotation: string) => {
      const normalizedAnnotation = normalizeIdeaText(annotation)
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            return {
              ...n,
              data: {
                ...n.data,
                annotation: normalizedAnnotation || undefined,
                hasAnnotation: !!normalizedAnnotation.trim()
              }
            }
          }
          return n
        })
      )
    },
    [setNodes]
  )

  const handleApplyAnnotationsWithAI = useCallback(() => {
    if (!id || !activeMapId) {
      message.warning(t('idea.toast.openMapFirst'))
      return
    }
    if (!hasNodeAnnotations) {
      message.warning(t('idea.toast.noAnnotations'))
      return
    }
    if (chatAssistantBusy || hasPendingModuleChatSend) {
      return
    }

    const taskPrompt = [
      '# 一秒灵感批注一键修改任务',
      `项目ID：${id}`,
      `导图ID：${activeMapId}`,
      activeMap?.title ? `导图标题：${activeMap.title}` : '',
      '',
      '## 执行要求',
      '请严格按内置 Skill 的“批注一键处理”执行。',
      '- 不要从本提示词获取批注正文；必须先调用 idea_get_annotations 获取当前导图所有有批注的节点。',
      '- 对每条批注，按需调用 idea_get_node_detail / idea_get_subtree 读取节点内容和上下文，再使用 idea_edit_node / idea_add_node / idea_delete_node 落实修改。',
      '- 每条批注处理成功后，必须调用 idea_edit_node 将该节点 annotation 置为空字符串，清除已处理批注。',
      '- 如果某条批注无法安全处理，保留该批注，并在最终回复中说明原因和需要用户补充的信息。',
      '- 最终聊天回复必须逐条列出每个批注对应的节点、采取的修改动作、是否已清除批注。'
    ]
      .filter(Boolean)
      .join('\n')

    setActiveTab('chat')
    setChatMode('vibe')
    queueModuleChatSend('请处理当前导图批注', {
      includeCurrentContext: true,
      internalSystemPrompt: taskPrompt,
      selectedSkills: [BUILTIN_IDEA_RESEARCH_GENERATION_SKILL]
    })
  }, [
    activeMap?.title,
    activeMapId,
    chatAssistantBusy,
    hasNodeAnnotations,
    hasPendingModuleChatSend,
    id,
    queueModuleChatSend
  ])

  // Handle node selection
  const handleSelectionChange = useCallback(
    (selection: { nodes: Node<MindMapNodeData>[]; edges: Edge[] }) => {
      const nextSelectedNodeIds = selection.nodes.map((node) => node.id)
      setSelectedNodeIds(nextSelectedNodeIds)
      setSelectedNodeId(nextSelectedNodeIds.at(-1) ?? null)
      if (
        selectedTarget?.kind === 'block' &&
        selectedBlockIds.length > 0 &&
        nextSelectedNodeIds.length === 1 &&
        nextSelectedNodeIds.includes(selectedTarget.nodeId)
      ) {
        return
      }
      setSelectedBlockIds([])
      setSelectedTarget(nextSelectedNodeIds.length > 0 ? { kind: 'node', nodeId: nextSelectedNodeIds.at(-1)! } : null)
      setDetailNodeId(null)
    },
    [selectedBlockIds.length, selectedTarget]
  )

  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      if (isMac ? event.metaKey : event.ctrlKey) {
        setSelectedBlockIds([])
        setDetailNodeId(null)
        return
      }

      selectIdeaTarget({ kind: 'node', nodeId: node.id })
      setDetailNodeId(null)
    },
    [selectIdeaTarget]
  )

  // Handle connection — detect non-parent-child connections for side connections
  const onConnect = useCallback(
    (params: Connection) => {
      connectStartRef.current = null
      setConnectCreateMenu(null)
      window.getSelection?.()?.removeAllRanges()
      if (!params.source || !params.target) return
      // Check if this is a parent-child connection (source→target already exists as tree edge)
      const isTreeConnection = edges.some(
        (e) => e.source === params.source && e.target === params.target && !e.data?.isSideConnection
      )
      // Check if target already has a parent (tree edge)
      const targetHasParent = edges.some((e) => e.target === params.target && !e.data?.isSideConnection)
      if (!isTreeConnection && targetHasParent) {
        // Non-parent-child connection → open side connection dialog
        setPendingConnection(params)
        setSideConnectionOpen(true)
      } else {
        // Normal tree connection
        setEdges((eds) => addEdge(params, eds))
      }
    },
    [edges, setEdges]
  )

  const onConnectStart = useCallback<OnConnectStart>((_, params) => {
    window.getSelection?.()?.removeAllRanges()
    if (!params.nodeId) return
    connectStartRef.current = {
      nodeId: params.nodeId,
      handleId: params.handleId,
      handleType: params.handleType
    }
    setConnectCreateMenu(null)
  }, [])

  const onConnectEnd = useCallback<OnConnectEnd>((event) => {
    const startedFrom = connectStartRef.current
    connectStartRef.current = null
    window.getSelection?.()?.removeAllRanges()
    if (!startedFrom) return

    const target = event.target as Partial<Element> | null
    const targetIsPane = target?.classList?.contains('react-flow__pane')
    const point = getConnectEventPoint(event)
    if (!targetIsPane || !point) return

    const flowPosition = reactFlowInstanceRef.current?.screenToFlowPosition(point)
    if (!flowPosition) return

    const sourceBlock = parseIdeaBlockHandleId(startedFrom.handleId)
    setConnectCreateMenu({
      x: point.x,
      y: point.y,
      flowPosition,
      sourceNodeId: startedFrom.nodeId,
      sourceHandle: startedFrom.handleId,
      sourceBlockId: sourceBlock?.blockId
    })
  }, [])

  const handlePaneClick = useCallback(() => {
    setConnectCreateMenu(null)
  }, [])

  const handleCreateFromConnection = useCallback(
    (kind: ConnectCreateKind) => {
      if (!connectCreateMenu || isLocked) return
      const sourceNode = nodes.find((node) => node.id === connectCreateMenu.sourceNodeId)
      if (!sourceNode) return

      if (kind === 'internalBlock') {
        const parentBlockId = connectCreateMenu.sourceBlockId
        const newBlock: IdeaNodeBlock = {
          id: createIdeaBlockId(),
          title: t('idea.blockEdit.defaultTitle'),
          summary: '',
          detail: '',
          color: IDEA_BLOCK_COLORS[(getIdeaNodeBlocks(sourceNode.data).length + 1) % IDEA_BLOCK_COLORS.length]
        }
        setNodes((nds) =>
          applyIdeaNodeSelection(
            nds.map((node) =>
              node.id === sourceNode.id
                ? {
                    ...node,
                    data: {
                      ...node.data,
                      blocks: appendIdeaBlockChild(node.data.blocks, parentBlockId, newBlock),
                      viewMode: 'detail'
                    }
                  }
                : node
            ),
            [sourceNode.id]
          )
        )
        setSelectedTarget({ kind: 'block', nodeId: sourceNode.id, blockId: newBlock.id })
        setSelectedNodeId(sourceNode.id)
        setSelectedNodeIds([sourceNode.id])
        setSelectedBlockIds([newBlock.id])
        setBlockEditState({ mode: 'edit', nodeId: sourceNode.id, blockId: newBlock.id })
        setConnectCreateMenu(null)
        return
      }

      const newNodeId = uuid()
      const isCompound = kind === 'compound' || kind === 'paper'
      const label =
        kind === 'paper'
          ? t('idea.newNode.paperAggregate')
          : isCompound
            ? t('idea.newNode.compound')
            : t('idea.newNode.default')
      const newNode: Node<MindMapNodeData> = {
        id: newNodeId,
        type: 'mindMapNode',
        position: connectCreateMenu.flowPosition,
        data: {
          label,
          description: kind === 'paper' ? t('idea.newNode.abstractPrefix') : '',
          ...(isCompound
            ? {
                blocks: createStarterIdeaBlocks(kind),
                viewMode: 'detail' as const
              }
            : {})
        }
      }
      const newEdge: Edge = {
        id: `e-${connectCreateMenu.sourceNodeId}-${newNodeId}-${Date.now()}`,
        source: connectCreateMenu.sourceNodeId,
        sourceHandle: connectCreateMenu.sourceHandle || undefined,
        target: newNodeId
      }

      const nextSelection = resolveIdeaNodeSelection([...nodes, newNode], { preferredNodeId: newNodeId })
      setNodes(nextSelection.nodes)
      setEdges((eds) => [...eds, newEdge])
      setSelectedNodeId(nextSelection.selectedNodeId)
      setSelectedNodeIds(nextSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget({ kind: 'node', nodeId: newNodeId })
      setEditingNodeId(newNodeId)
      setEditDialogOpen(true)
      setConnectCreateMenu(null)
    },
    [connectCreateMenu, isLocked, nodes, setEdges, setNodes]
  )

  // Handle side connection creation
  const handleSideConnectionConfirm = useCallback(
    (connectionType: string, label?: string) => {
      if (!pendingConnection?.source || !pendingConnection?.target) return
      const sideEdge: Edge = {
        id: `side-${pendingConnection.source}-${pendingConnection.target}`,
        source: pendingConnection.source,
        target: pendingConnection.target,
        type: 'sideConnection',
        data: {
          isSideConnection: true,
          connectionType,
          label
        }
      }
      setEdges((eds) => [...eds, sideEdge])
      setSideConnectionOpen(false)
      setPendingConnection(null)
    },
    [pendingConnection, setEdges]
  )

  const stopAIGeneration = useCallback(() => {
    setNodes((nds) =>
      nds.map((n) =>
        n.data.isGenerating || n.data.streamingText !== undefined
          ? {
              ...n,
              data: { ...n.data, isGenerating: false, streamingText: undefined }
            }
          : n
      )
    )
  }, [setNodes])

  // Create new map
  const handleCreateMap = useCallback(async () => {
    if (!id) return
    stopAIGeneration()
    const mapId = uuid()
    const title = `Map ${(maps?.length || 0) + 1}`
    const initialNodes = createDefaultNodes(project?.name)
    const initialSelection = resolveIdeaNodeSelection(initialNodes, { preferredNodeId: 'root' })
    const newMap: IdeaMap = {
      id: mapId,
      projectId: id,
      title,
      nodesJson: JSON.stringify(initialSelection.nodes),
      edgesJson: '[]',
      mode: 'mindmap'
    }
    await db.idea_maps.add(newMap)
    // Also create in SQLite with same ID
    try {
      await window.api.ideamap.create({
        id: mapId,
        projectId: id,
        title,
        initialNodes: initialSelection.nodes as any,
        initialEdges: []
      })
    } catch {
      /* ignore if IPC not ready */
    }
    setActiveMapId(mapId)
    setNodes(initialSelection.nodes)
    setEdges([])
    setSelectedNodeId(initialSelection.selectedNodeId)
    setSelectedNodeIds(initialSelection.selectedNodeIds)
    setSelectedBlockIds([])
    setSelectedTarget(
      initialSelection.selectedNodeId ? { kind: 'node', nodeId: initialSelection.selectedNodeId } : null
    )
  }, [id, maps?.length, project?.name, setNodes, setEdges, stopAIGeneration])

  const activateIdeaMap = useCallback(
    (map: IdeaMap) => {
      stopAIGeneration()
      const nextNodes = JSON.parse(map.nodesJson || '[]') as Node<MindMapNodeData>[]
      const nextEdges = JSON.parse(map.edgesJson || '[]') as Edge[]
      const restoredSelection = resolveIdeaNodeSelection(
        nextNodes.length > 0 ? nextNodes : createDefaultNodes(project?.name)
      )
      const validMainBranchNodeId = resolveValidMainBranchNodeId(restoredSelection.nodes, map.mainBranchNodeId)
      if (map.mainBranchNodeId && !validMainBranchNodeId) {
        void db.idea_maps.update(map.id, { mainBranchNodeId: undefined })
        void window.api.ideamap.update(map.id, { mainBranchNodeId: null }).catch(() => undefined)
      }
      setActiveMapId(map.id)
      setNodes(restoredSelection.nodes)
      setEdges(nextEdges)
      setSelectedNodeId(restoredSelection.selectedNodeId)
      setSelectedNodeIds(restoredSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget(
        restoredSelection.selectedNodeId ? { kind: 'node', nodeId: restoredSelection.selectedNodeId } : null
      )
      setMainBranchNodeId(validMainBranchNodeId)
    },
    [project?.name, setEdges, setNodes, stopAIGeneration]
  )

  const handleActiveMapChange = useCallback(
    (value: unknown) => {
      if (typeof value !== 'string') {
        return
      }

      if (value === activeMapId) {
        return
      }

      stopAIGeneration()
      setActiveMapId(value)
    },
    [activeMapId, stopAIGeneration]
  )

  const openLiteratureSelection = useCallback(() => {
    const defaultReferenceId =
      project?.source?.type === 'reference' &&
      availableReferences.some((item) => item.id === project.source?.referenceId)
        ? project.source.referenceId
        : availableReferences[0]?.id

    setSelectedLiteratureId(defaultReferenceId)
    setLiteratureSelectOpen(true)
  }, [availableReferences, project?.source])

  const startLiteratureInterpretation = useCallback(
    async (referenceId: string): Promise<boolean> => {
      if (!id || !project) {
        return false
      }

      const reference = availableReferences.find((item) => item.id === referenceId)
      if (!reference) {
        message.warning(t('idea.toast.referenceNotFound'))
        return false
      }

      setLiteratureStarting(true)
      try {
        const literatureMap = await createLiteratureIdeaMap({
          projectId: id,
          reference,
          projectName: project.name,
          existingMapCount: maps?.length || 0
        })
        activateIdeaMap(literatureMap)
        setLiteratureSelectOpen(false)
        setPendingLiteratureGeneration({ mapId: literatureMap.id, referenceId })
        return true
      } catch (error) {
        console.error('Failed to start literature interpretation:', error)
        message.error(t('idea.toast.createLiteratureMapFailed'))
        setLiteratureStarting(false)
        return false
      }
    },
    [activateIdeaMap, availableReferences, id, maps?.length, project]
  )

  const openReferenceGenerateSelection = useCallback(
    (targetMode: ReferenceBackedGenerateMode = 'interpret_literature') => {
      if (!activeMapId || !selectedNodeId) {
        message.warning(t('idea.toast.selectNodeForLiterature'))
        return
      }

      setReferenceGenerateMode(targetMode)
      setSelectedGenerateReferenceIds([])
      setReferenceGenerateSelectOpen(true)
    },
    [activeMapId, selectedNodeId]
  )

  // Delete map
  const handleDeleteMap = useCallback(async () => {
    if (!activeMapId) return
    Modal.confirm({
      className: 'idea-delete-map-confirm',
      rootClassName: 'idea-delete-map-confirm',
      title: t('idea.deleteMapConfirm.title', { title: activeMap?.title || t('idea.deleteMapConfirm.fallbackTitle') }),
      content: t('idea.deleteMapConfirm.content'),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      centered: true,
      onOk: async () => {
        stopAIGeneration()
        await db.idea_maps.delete(activeMapId)
        try {
          await window.api.ideamap.delete(activeMapId)
        } catch {
          /* ignore */
        }
        setActiveMapId(null)
        setNodes(DEFAULT_NODES)
        setEdges([])
        setSelectedNodeId(null)
        setSelectedNodeIds([])
        setSelectedBlockIds([])
        setSelectedTarget(null)
      }
    })
  }, [activeMap?.title, activeMapId, setEdges, setNodes, stopAIGeneration])

  const deleteNodeTree = useCallback(
    (nodeIds: string[]) => {
      if (isLocked) return

      const rootFilteredNodeIds = Array.from(new Set(nodeIds.filter((nodeId) => nodeId !== 'root')))
      if (rootFilteredNodeIds.length === 0) return

      const collectDescendants = (nodeId: string): string[] => {
        const childEdges = edges.filter((edge) => edge.source === nodeId)
        const children = childEdges.map((edge) => edge.target)
        return [nodeId, ...children.flatMap((childId) => collectDescendants(childId))]
      }

      const nodesToDelete = new Set(rootFilteredNodeIds.flatMap((nodeId) => collectDescendants(nodeId)))
      const remainingNodes = nodes.filter((node) => !nodesToDelete.has(node.id))
      const remainingEdges = edges.filter((edge) => !nodesToDelete.has(edge.source) && !nodesToDelete.has(edge.target))
      const layoutedNodes = layoutTree(remainingNodes, remainingEdges)

      setNodes(layoutedNodes)
      setEdges(remainingEdges)

      if (selectedNodeId && nodesToDelete.has(selectedNodeId)) {
        setSelectedNodeId(null)
      }

      const nextSelectedIds = effectiveSelectedNodeIds.filter((nodeId) => !nodesToDelete.has(nodeId))
      setSelectedNodeIds(nextSelectedIds)
      if (selectedTarget && nodesToDelete.has(selectedTarget.nodeId)) {
        setSelectedBlockIds([])
        setSelectedTarget(nextSelectedIds.length > 0 ? { kind: 'node', nodeId: nextSelectedIds.at(-1)! } : null)
      }
    },
    [edges, effectiveSelectedNodeIds, isLocked, nodes, selectedNodeId, selectedTarget, setEdges, setNodes]
  )

  // Delete node
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      deleteNodeTree([nodeId])
    },
    [deleteNodeTree]
  )

  const handleDeleteSelectedNodes = useCallback(() => {
    deleteNodeTree(deletableSelectedNodeIds)
  }, [deleteNodeTree, deletableSelectedNodeIds])

  // Edit node
  const handleEditNode = useCallback(
    (nodeId: string) => {
      if (isLocked || isMultiNodeSelection) return
      setEditingNodeId(nodeId)
      setEditDialogOpen(true)
    },
    [isLocked, isMultiNodeSelection]
  )

  // Save node edit
  const handleSaveNodeEdit = useCallback(
    (nodeId: string, label: string, description: string) => {
      const normalizedLabel = normalizeIdeaText(label)
      const normalizedDescription = normalizeIdeaText(description)
      setEditDialogOpen(false)
      setEditingNodeId(null)

      requestAnimationFrame(() => {
        setNodes((nds) =>
          nds.map((n) => {
            if (n.id === nodeId) {
              const originalLabel = n.data.originalLabel ?? n.data.label
              const originalDescription = n.data.originalDescription ?? n.data.description
              return {
                ...n,
                data: {
                  ...n.data,
                  label: normalizedLabel,
                  description: normalizedDescription,
                  originalLabel,
                  originalDescription
                }
              }
            }
            return n
          })
        )
      })
    },
    [setNodes]
  )

  const handleToggleNodeViewMode = useCallback(
    (nodeId: string) => {
      setNodes((nds) =>
        nds.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  viewMode: (node.data.viewMode || 'detail') === 'detail' ? 'summary' : 'detail'
                }
              }
            : node
        )
      )
    },
    [setNodes]
  )

  const handleSelectBlock = useCallback(
    (nodeId: string, blockId: string, options?: { additive?: boolean }) => {
      if (options?.additive) {
        const isSameBlockNode = selectedTarget?.kind === 'block' && selectedTarget.nodeId === nodeId
        const baseBlockIds = isSameBlockNode ? selectedBlockIds : []
        const nextBlockIds = baseBlockIds.includes(blockId)
          ? baseBlockIds.filter((candidate) => candidate !== blockId)
          : [...baseBlockIds, blockId]

        setSelectedNodeId(nodeId)
        setSelectedNodeIds([nodeId])
        setNodes((currentNodes) => applyIdeaNodeSelection(currentNodes, [nodeId]))
        setSelectedBlockIds(nextBlockIds)
        setSelectedTarget(
          nextBlockIds.length > 0 ? { kind: 'block', nodeId, blockId: nextBlockIds.at(-1)! } : { kind: 'node', nodeId }
        )
        setDetailNodeId(nodeId)
        setActiveTab('detail')
        return
      }

      selectIdeaTarget({ kind: 'block', nodeId, blockId }, { openDetail: true })
    },
    [selectIdeaTarget, selectedBlockIds, selectedTarget, setNodes]
  )

  const handleAddBlock = useCallback((nodeId: string, parentBlockId?: string) => {
    setBlockEditState({ mode: 'add', nodeId, parentBlockId })
  }, [])

  const handleEditBlock = useCallback((nodeId: string, blockId: string) => {
    setBlockEditState({ mode: 'edit', nodeId, blockId })
  }, [])

  const handleDeleteBlock = useCallback(
    (nodeId: string, blockId: string) => {
      if (isLocked) return
      const node = nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return

      const result = removeIdeaBlockFromTree(node.data.blocks, blockId)
      if (!result.removed) {
        message.warning(t('idea.toast.internalChildMissing'))
        return
      }

      const removedBlockIds = collectIdeaBlockIds(result.removed)
      Modal.confirm({
        title: t('idea.deleteBlockConfirm.title'),
        content: t('idea.deleteBlockConfirm.content', { title: result.removed.title }),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { danger: true },
        onOk: () => {
          setNodes((nds) =>
            nds.map((candidate) =>
              candidate.id === nodeId
                ? {
                    ...candidate,
                    data: {
                      ...candidate.data,
                      blocks: result.blocks,
                      viewMode: result.blocks?.length ? candidate.data.viewMode || 'detail' : undefined
                    }
                  }
                : candidate
            )
          )
          setEdges((eds) =>
            eds.filter((edge) => {
              const sourceHandle = parseIdeaBlockHandleId(edge.sourceHandle)
              const targetHandle = parseIdeaBlockHandleId(edge.targetHandle)
              return !(
                (edge.source === nodeId && sourceHandle && removedBlockIds.has(sourceHandle.blockId)) ||
                (edge.target === nodeId && targetHandle && removedBlockIds.has(targetHandle.blockId))
              )
            })
          )

          if (selectedTarget?.kind === 'block' && selectedTarget.nodeId === nodeId) {
            setSelectedBlockIds((current) => current.filter((selectedBlockId) => !removedBlockIds.has(selectedBlockId)))
            if (removedBlockIds.has(selectedTarget.blockId)) {
              setSelectedTarget({ kind: 'node', nodeId })
              setDetailNodeId(nodeId)
            }
          }
          if (
            blockEditState?.nodeId === nodeId &&
            blockEditState.blockId &&
            removedBlockIds.has(blockEditState.blockId)
          ) {
            setBlockEditState(null)
          }
          message.success(t('idea.toast.internalChildDeleted'))
        }
      })
    },
    [blockEditState, isLocked, nodes, selectedTarget, setEdges, setNodes]
  )

  const handleSaveBlockEdit = useCallback(
    (block: IdeaNodeBlock) => {
      if (!blockEditState) return
      const normalizedBlock: IdeaNodeBlock = {
        ...block,
        id: block.id || createIdeaBlockId(),
        title: normalizeIdeaText(block.title),
        summary: normalizeIdeaText(block.summary),
        detail: normalizeIdeaText(block.detail),
        annotation: normalizeIdeaText(block.annotation) || undefined
      }

      setNodes((nds) =>
        nds.map((node) => {
          if (node.id !== blockEditState.nodeId) return node
          const currentBlocks = node.data.blocks || []
          const nextBlocks =
            blockEditState.mode === 'edit' && blockEditState.blockId
              ? updateIdeaBlockTree(currentBlocks, blockEditState.blockId, () => normalizedBlock) || currentBlocks
              : appendIdeaBlockChild(currentBlocks, blockEditState.parentBlockId, normalizedBlock)
          return {
            ...node,
            data: {
              ...node.data,
              blocks: nextBlocks,
              viewMode: 'detail'
            }
          }
        })
      )
      setSelectedTarget({ kind: 'block', nodeId: blockEditState.nodeId, blockId: normalizedBlock.id })
      setSelectedBlockIds([normalizedBlock.id])
      setBlockEditState(null)
    },
    [blockEditState, setNodes]
  )

  const handleSaveBlockAnnotation = useCallback(
    (nodeId: string, blockId: string, annotation: string) => {
      setNodes((nds) =>
        nds.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  blocks: updateIdeaBlockTree(node.data.blocks, blockId, (block) => ({
                    ...block,
                    annotation: normalizeIdeaText(annotation) || undefined
                  }))
                }
              }
            : node
        )
      )
    },
    [setNodes]
  )

  const handleMoveBlock = useCallback(
    (nodeId: string, blockId: string, position: { x: number; y: number }) => {
      setNodes((nds) =>
        nds.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  blocks: updateIdeaBlockTree(node.data.blocks, blockId, (block) => ({
                    ...block,
                    position
                  }))
                }
              }
            : node
        )
      )
    },
    [setNodes]
  )

  const handleSplitBlock = useCallback(
    (nodeId: string, blockId: string) => {
      const result = splitIdeaBlockIntoNodes({ nodes, edges, nodeId, blockId, createId: uuid })
      if (!result.newNodeId) {
        message.warning(t('idea.toast.blockNotPersisted'))
        return
      }
      const layoutedNodes = layoutTree(result.nodes, result.edges)
      const nextSelection = resolveIdeaNodeSelection(layoutedNodes, { preferredNodeId: result.newNodeId })
      setNodes(nextSelection.nodes)
      setEdges(result.edges)
      setSelectedNodeId(nextSelection.selectedNodeId)
      setSelectedNodeIds(nextSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget({ kind: 'node', nodeId: result.newNodeId })
      message.success(t('idea.toast.blockSplit'))
    },
    [edges, nodes, setEdges, setNodes]
  )

  const buildMarkdownForTarget = useCallback(
    (nodeId: string, blockId?: string) =>
      serializeIdeaTargetToMarkdown({
        nodes,
        edges,
        mapTitle: activeMap?.title,
        target: blockId ? { kind: 'block', nodeId, blockId } : { kind: 'node', nodeId }
      }),
    [activeMap?.title, edges, nodes]
  )

  const handlePreviewMarkdown = useCallback(
    (nodeId: string, blockId?: string) => {
      const markdown = buildMarkdownForTarget(nodeId, blockId)
      if (!markdown.trim()) {
        message.warning(t('idea.toast.noReadableContent'))
        return
      }
      const node = nodes.find((candidate) => candidate.id === nodeId)
      const block = blockId ? findIdeaBlock(getIdeaNodeBlocks(node?.data), blockId) : null
      void MarkdownPreviewPopup.show(
        markdown,
        blockId ? t('idea.markdownTitle.block') : t('idea.markdownTitle.node'),
        sanitizeMarkdownFileName(block?.title || node?.data.label || activeMap?.title || 'idea-node')
      )
    },
    [activeMap?.title, buildMarkdownForTarget, nodes]
  )

  const handleExportMarkdown = useCallback(
    async (nodeId: string, blockId?: string) => {
      const markdown = buildMarkdownForTarget(nodeId, blockId)
      if (!markdown.trim()) {
        message.warning(t('idea.toast.noExportableContent'))
        return
      }
      const node = nodes.find((candidate) => candidate.id === nodeId)
      const block = blockId ? findIdeaBlock(getIdeaNodeBlocks(node?.data), blockId) : null
      const fileName = sanitizeMarkdownFileName(block?.title || node?.data.label || activeMap?.title || 'idea-node')
      try {
        await window.api.file.save(fileName, markdown, {
          filters: [{ name: 'Markdown', extensions: ['md'] }]
        })
        message.success(t('idea.toast.markdownExported'))
      } catch {
        /* user cancelled */
      }
    },
    [activeMap?.title, buildMarkdownForTarget, nodes]
  )

  // Rollback node
  const handleRollbackNode = useCallback(
    (nodeId: string) => {
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId && n.data.originalLabel !== undefined) {
            return {
              ...n,
              data: {
                ...n.data,
                label: n.data.originalLabel,
                description: n.data.originalDescription || '',
                originalLabel: undefined,
                originalDescription: undefined
              }
            }
          }
          return n
        })
      )
    },
    [setNodes]
  )

  // Re-layout all nodes using dagre
  const handleRelayout = useCallback(() => {
    const layoutedNodes = layoutTree(nodes, edges)
    setNodes(layoutedNodes)
  }, [nodes, edges, setNodes])

  // Add child node manually
  const handleAddChildNode = useCallback(
    (parentId: string, sourceHandle?: string) => {
      if (isLocked) return
      const parentNode = nodes.find((n) => n.id === parentId)
      if (!parentNode) return

      const newNodeId = uuid()
      const newNode: Node<MindMapNodeData> = {
        id: newNodeId,
        type: 'mindMapNode',
        position: { x: 0, y: 0 }, // Will be set by layout
        data: { label: t('idea.newNode.default'), description: '' }
      }

      const newEdge: Edge = {
        id: `e-${parentId}-${newNodeId}`,
        source: parentId,
        sourceHandle: sourceHandle || IDEA_NODE_SOURCE_HANDLE_ID,
        target: newNodeId,
        targetHandle: IDEA_NODE_TARGET_HANDLE_ID
      }
      const updatedNodes = [...nodes, newNode]
      const updatedEdges = [...edges, newEdge]
      const layoutedNodes = layoutTree(updatedNodes, updatedEdges)
      const nextSelection = resolveIdeaNodeSelection(layoutedNodes, { preferredNodeId: newNodeId })
      setNodes(nextSelection.nodes)
      setEdges(updatedEdges)
      setSelectedNodeId(nextSelection.selectedNodeId)
      setSelectedNodeIds(nextSelection.selectedNodeIds)
      setSelectedBlockIds([])
      setSelectedTarget({ kind: 'node', nodeId: newNodeId })
      setEditingNodeId(newNodeId)
      setEditDialogOpen(true)
    },
    [nodes, edges, isLocked, setNodes, setEdges]
  )

  // Set node context for callbacks (must be after all handlers are defined)
  useEffect(() => {
    setNodeContext({
      onDeleteNode: handleDeleteNode,
      onEditNode: handleEditNode,
      onAddChild: handleAddChildNode,
      onRollback: handleRollbackNode,
      onSetMainBranch: handleSetMainBranch,
      onAnnotate: handleAnnotate,
      onViewDetail: handleViewDetail,
      onToggleNodeViewMode: handleToggleNodeViewMode,
      onSelectBlock: handleSelectBlock,
      onAddBlock: handleAddBlock,
      onEditBlock: handleEditBlock,
      onDeleteBlock: handleDeleteBlock,
      onSplitBlock: handleSplitBlock,
      onMoveBlock: handleMoveBlock,
      onPreviewMarkdown: handlePreviewMarkdown,
      onExportMarkdown: handleExportMarkdown,
      isLocked,
      disableSingleNodeActions: isMultiNodeSelection
    })
  }, [
    isMultiNodeSelection,
    isLocked,
    handleDeleteNode,
    handleEditNode,
    handleAddChildNode,
    handleRollbackNode,
    handleSetMainBranch,
    handleAnnotate,
    handleViewDetail,
    handleToggleNodeViewMode,
    handleSelectBlock,
    handleAddBlock,
    handleEditBlock,
    handleDeleteBlock,
    handleSplitBlock,
    handleMoveBlock,
    handlePreviewMarkdown,
    handleExportMarkdown
  ])

  // Get node context path
  const getNodeContextPath = useCallback(
    (nodeId: string): string => {
      const path: string[] = []
      let currentId: string | null = nodeId
      while (currentId) {
        const node = nodes.find((n) => n.id === currentId)
        if (node) {
          path.unshift(node.data.label)
        }
        const parentEdge = edges.find((e) => e.target === currentId)
        currentId = parentEdge?.source || null
      }
      return path.join(' → ')
    },
    [nodes, edges]
  )

  // AI Generate panel now delegates execution to the general module chat assistant.
  const handleAIGenerate = useCallback(
    async (options: GenerateOptions): Promise<boolean> => {
      if (!selectedNodeId || !activeMapId) {
        return false
      }

      const modeName: Record<GenerateOptions['mode'], string> = {
        expand: '研究方向 / 扩展方向',
        brainstorm: '研究方向 / 头脑风暴',
        paper_create: '发掘创新点 / 论文创造',
        deep_research: '发掘创新点 / 深入研究',
        combine_nodes: '多节点 / 组合多个节点创新',
        compare_nodes: '多节点 / 比较不同节点优劣',
        restructure: '最终生成 / 整理当前导图',
        plan: '最终生成 / 生成研究方案',
        revise: '最终生成 / 修改当前节点内容',
        interpret_literature: '文献 / 选择文献生成导图'
      }
      const visibleTaskTitle: Record<GenerateOptions['mode'], string> = {
        expand: '请扩展当前研究方向',
        brainstorm: '请围绕当前节点头脑风暴',
        paper_create: '请创造可验证的新论文分支',
        deep_research: '请深入研究当前节点',
        combine_nodes: '请组合所选节点形成创新方向',
        compare_nodes: '请比较所选节点优劣',
        restructure: '请整理当前导图',
        plan: '请生成研究方案',
        revise: '请修改当前节点内容',
        interpret_literature: '请从所选文献生成导图'
      }

      const selectedNodeLines = selectedNodes
        .map((node, index) => `${index + 1}. ${node.label}（nodeId: ${node.id}）`)
        .join('\n')
      const targetNodeLabel = selectedNode?.data.label || selectedNodeId
      const targetNodeDescription = selectedNode?.data.description?.trim()
      const contextPath = getNodeContextPath(selectedNodeId)
      const selectedBlock = selectedTarget?.kind === 'block' ? selectedBlockPath.at(-1) : undefined
      const selectedBlockIdList =
        selectedTarget?.kind === 'block'
          ? selectedBlockIds.length > 0
            ? selectedBlockIds
            : [selectedTarget.blockId]
          : []
      const selectedBlockPromptLines =
        selectedTarget?.kind === 'block'
          ? selectedBlockIdList
              .map((blockId, index) => {
                const blockPath = findIdeaBlockPath(getIdeaNodeBlocks(selectedNode?.data), blockId)
                const block = blockPath.at(-1)
                if (!block) return ''
                return [
                  `${index + 1}. ${block.title}（blockId: ${block.id}；路径：${blockPath.map((item) => item.title).join(' → ')}）`,
                  block.summary ? `   - 概要：${block.summary}` : '',
                  block.detail ? `   - 详情：${block.detail}` : ''
                ]
                  .filter(Boolean)
                  .join('\n')
              })
              .filter(Boolean)
              .join('\n')
          : ''
      const mainBranchNode = mainBranchNodeId ? nodes.find((node) => node.id === mainBranchNodeId) : undefined
      const isMultiNodeTask = selectedNodes.length > 1
      const selectedReferenceIds = Array.from(
        new Set(
          [...(options.referenceIds || []), options.referenceId]
            .map((referenceId) => String(referenceId || '').trim())
            .filter(Boolean)
        )
      )
      const referenceLookup = new Map(availableReferences.map((reference) => [reference.id, reference]))
      const selectedReferenceLines = selectedReferenceIds.map((referenceId, index) => {
        const reference = referenceLookup.get(referenceId)
        const title = reference?.title?.trim() || '未命名文献'
        const year = String(reference?.year || '').trim()
        const doi = String(reference?.doi || '').trim()
        return `${index + 1}. ${title}（referenceId: ${referenceId}${year ? `，year: ${year}` : ''}${doi ? `，doi: ${doi}` : ''}）`
      })
      const hasPanelExtraContext = selectedReferenceLines.length > 0 || !!options.context
      const selectedReferenceInstruction =
        selectedReferenceLines.length > 0
          ? options.mode === 'interpret_literature'
            ? '- 本轮已在面板中指定文献：必须优先调用 references_get_item / references_get_markdown / references_read_markdown 读取这些文献；如果缺少可读 Markdown，请先进入文献解读页准备正文后再生成导图。'
            : '- 本轮已在面板中指定文献：必须先把这些文献作为重要参考，读取其正文、方法、实验与局限，再继续执行当前模式；这些文献应进入证据台账，但不能替代后续按 Skill 要求检索和细读更多真实论文。'
          : ''

      const taskInstruction: Record<GenerateOptions['mode'], string> = {
        expand:
          '请严格按内置 Skill 的“研究方向 / 扩展方向”执行：只生成 3 个第一层方向；每个方向都必须是带 blocks 的聚合节点，在 blocks 内写入问题背景/可发表问题、核心方法/技术路线、其它应用场景结合、逐点列出的潜在改进点、关键验证实验、代表论文依据和风险；不要继续为每个方向创建 3-5 个外部子节点。',
        brainstorm:
          '请严格按内置 Skill 的“研究方向 / 头脑风暴”执行：只生成 3 个更大胆但可验证的方向；每个方向都必须是带 blocks 的聚合节点，在 blocks 内写入跨领域组合依据、应用场景迁移、逐点列出的潜在改进点、最低成本验证和失败风险；不要把这些内容铺成外部子节点。',
        paper_create:
          '请严格按内置 Skill 的“发掘创新点 / 论文创造”执行：支持当前单节点或多节点输入；先联网补充细节，再以审稿专家标准循环检索、细读、验证、修订。节点结构必须先创建 1 个聚合论文节点（label=论文题目，description 第一段写“摘要：...”并概括方法、创新点、验收状态），然后优先用 blocks 字段把完整方法结构、实验设置、至少 3 个创新点、参考文献校正/证据台账、审稿验收写成聚合节点内部块；禁止把这些内容节点平铺到用户选中的目标父节点下。每轮至少按 max(8, 2 + 2 × 创新点数) 检索真实论文：2 篇完全按拟定论文方向检索，每个创新点至少 2 篇不同角度论文（同类最新对照 + 可借鉴方法）。凡有价值论文必须通过 references_get_markdown / references_read_markdown 细读正文方法/实验/局限，不能只看摘要、搜索结果或 references 元数据；PDF 下载受阻或没有可读 Markdown 时，先调用 references_fetch_web_markdown 尝试从来源网页、DOI、arXiv HTML 或出版商 HTML 抓取 Markdown；若 webFullTextLikely=false、没有 Markdown 或未读正文，必须换可读论文补证。最终生成的不是“论文思路”，而是可直接开工实验的论文核心内容；方法结构和实验设置必须在内部块中完整叙述，不得省略关键模块、输入输出、训练目标、损失函数、数据集、基线、指标和消融实验。审稿验收只要有正文证据不足或仍需补直接对照，就不得写“通过/初审通过/有条件通过”。',
        deep_research:
          '请严格按内置 Skill 的“发掘创新点 / 深入研究”执行：支持当前单节点或多节点输入，按论文创造的轻量流程研究目标支路或节点组合；每个潜在思路也要按方向对照和创新点对照/借鉴分层检索，最低不少于 8 篇候选，凡有价值论文必须细读正文。生成 2-3 个潜在论文思路，每个思路必须先创建聚合节点（label=暂定题目，description 写摘要/总览与取舍理由），再优先用 blocks 字段把核心创新、具体构造雏形、最小实验、风险和补读论文写成该聚合节点内部块；未读正文的论文只能写成待补读证据，不能作为强结论。',
        combine_nodes:
          '请严格按内置 Skill 的“多节点 / 组合多个节点创新”执行：读取所有选中节点及必要子树，建立互补矩阵，避免机械拼接。默认只创建 1 个组合创新聚合节点，label 写组合题目，description 写总览与父节点选择理由，再用 blocks 写入互补矩阵、融合假设、组合机制、最小可行实验、潜在论文题目和主要风险；禁止把这些内容平铺成多个同级画布节点。',
        compare_nodes:
          '请严格按内置 Skill 的“多节点 / 比较不同节点优劣”执行：读取所有选中节点及必要子树，从创新性、可行性、实验成本、数据可得性、论文风险和短期推进价值比较，写出证据和不确定性。默认只创建 1 个节点优劣比较聚合节点，再用 blocks 写入评分维度、逐节点优缺点、推荐优先级、最低成本验证实验、放弃条件和需要补证据；禁止把每个维度平铺成多个同级画布节点。',
        restructure:
          '请整理当前导图：先读取主支路和全节点概要，再调整结构、合并冗余、补齐缺失逻辑。不要删除用户内容，除非节点明显重复或用户批注明确要求。',
        plan: '请生成完整研究方案：围绕当前目标支路组织问题定义、创新点、技术路线、实验计划、数据/代码、论文结构和时间安排。默认先创建 1 个研究方案聚合节点，description 写方案总览，再用 blocks 写入问题定义、技术路线、实验计划、数据与代码、论文结构、时间安排、风险与补救；只有用户明确要求拆分时才生成大量外部子节点。',
        revise:
          '请根据当前节点和导图中的批注修改节点内容：先读取批注，再使用 edit_node 或 add_node 落库，保留可回溯的研究意图。',
        interpret_literature:
          '请从指定项目文献生成导图：先调用 references_get_item / references_get_markdown / references_read_markdown 读取所选文献正文或关键章节，不要只根据标题、摘要或元数据生成。默认只在当前目标父节点下创建 1 个“文献解读聚合节点”（label 用论文题目或概括题名，description 写摘要式总览与证据来源），并优先用 blocks 写入研究问题定义、核心方法、关键实验、主要结论、局限性、可延展研究点和可迁移应用；若选择了多篇文献，再用 blocks 比较共性问题、方法差异、实验设置和互补创新点。禁止把这些栏目直接平铺成多个一级子节点，除非用户明确要求拆分。'
      }

      const taskPrompt = [
        '# 一秒灵感 AI 生成任务',
        `模式：${modeName[options.mode]}`,
        `项目ID：${id}`,
        `导图ID：${activeMapId}`,
        activeMap?.title ? `导图标题：${activeMap.title}` : '',
        mainBranchNode
          ? `当前主支路节点：${mainBranchNode.data.label || mainBranchNodeId}（nodeId: ${mainBranchNodeId}）`
          : '当前主支路节点：未设置',
        '',
        '## 当前目标父节点',
        `- 标题：${targetNodeLabel}`,
        `- nodeId：${selectedNodeId}`,
        `- 路径：${contextPath}`,
        targetNodeDescription ? `- 描述：${targetNodeDescription}` : '',
        selectedBlockPromptLines ? '## 当前选中内部块' : '',
        selectedBlockPromptLines,
        '',
        '## 当前选中节点',
        selectedNodeLines || `1. ${targetNodeLabel}（nodeId: ${selectedNodeId}）`,
        hasPanelExtraContext ? '' : '',
        hasPanelExtraContext ? '## 面板提供的额外上下文' : '',
        selectedReferenceLines.length > 0 ? '### 指定文献' : '',
        ...selectedReferenceLines,
        options.context ? options.context : '',
        '',
        '## 执行要求',
        taskInstruction[options.mode],
        selectedReferenceInstruction,
        '- 请调用真实 EasyIdea 工具读取上下文并写回导图，不要只输出建议。',
        '- 默认优先生成聚合节点：研究方向/头脑风暴模式应创建 3 个带 blocks 的方向聚合节点；文献解读、研究方案、论文创造、深入研究、多节点组合/比较等结构化结果，应优先在 idea_add_node / idea_edit_node 的 blocks 字段写入内部块，减少画布节点数量；只有用户明确要求拆分，或确实需要让某个内部块成为独立研究支路时，才大量新增画布子节点。',
        '- 聚合节点 blocks 只能是一层同级内部块，禁止写 block.children 或嵌套 blocks；内部块需要继续展开时，请更新该块 detail 或创建真实外部画布节点。',
        selectedBlock
          ? '- 当前目标是聚合节点内部块：禁止在该块下继续创建 block.children 子块；若要丰富内部块，请直接改写该块 summary/detail；若要拆出可见分支，请创建真实外部画布节点或使用 idea_split_block，不要把新内容藏进 children。'
          : '',
        options.mode === 'expand' || options.mode === 'brainstorm'
          ? '- 本轮是研究方向生成：只创建 3 个直接挂到选定父节点下的方向聚合节点；每个节点必须带 blocks，应用场景、潜在改进点、关键实验/最低成本验证、论文依据和风险都写入 blocks，不得继续为方向创建 3-5 个外部子节点。'
          : options.mode === 'paper_create'
            ? '- 本轮是论文创造：只能把 1 个聚合论文节点直接挂到选定父节点下；“摘要、完整方法结构、实验设置、创新点、证据台账、审稿验收”等优先写入该节点 blocks 内部块。'
            : options.mode === 'deep_research'
              ? '- 本轮是深入研究：每个潜在论文思路都必须先有聚合节点，核心创新/构造/实验/风险等内容优先写入对应聚合节点 blocks 内部块。'
              : options.mode === 'interpret_literature'
                ? '- 本轮是文献解读：默认只创建 1 个文献解读聚合节点，研究问题、核心方法、关键实验、结论、局限和延展方向必须优先写入该节点 blocks 内部块，不要在目标父节点下平铺 6-10 个一级节点。'
                : options.mode === 'plan'
                  ? '- 本轮是研究方案：默认先创建 1 个研究方案聚合节点，把问题定义、技术路线、实验计划、数据代码、论文结构、时间安排和风险写入 blocks 内部块。'
                  : options.mode === 'combine_nodes' || options.mode === 'compare_nodes'
                    ? '- 当前是多选节点任务。默认创建 1 个综合/比较聚合节点，并在结果说明中解释父节点选择原因；互补矩阵、评分维度、风险和下一步验证优先写入 blocks。'
                    : isMultiNodeTask
                      ? '- 当前是多选节点任务。你可以自行决定在哪个选中节点下生成，或新建一个综合/比较/论文分支；必须在结果说明中解释父节点选择原因，不要强制挂到当前目标父节点。'
                      : '- 新增第一层节点时，默认挂到“当前目标父节点”的 nodeId 下。',
        '- 如果本轮需要文献依据，必须先检索真实论文；不得编造引用。',
        '- 文献判断不得只基于搜索摘要；对有价值、相似度高、可能撞车或可借鉴的方法论文，要加入/更新参考文献，并用 references_download_pdf 挂接可用 PDF；如果 PDF 下载受阻或没有可读 Markdown，要调用 references_fetch_web_markdown 尝试来源网页/DOI/arXiv HTML/出版商 HTML 兜底，然后继续调用 references_get_markdown / references_read_markdown 读取正文或关键章节再下结论；若 webFullTextLikely=false、没有 Markdown 或未实际读取正文，要换可读文献补证。',
        '- 写入论文依据时，请把真实论文作为 relatedPapers 元数据传给 idea_add_node / idea_edit_node；每条包含 title、authors、year、venue、abstract、sourceUrl/url、pdfUrl、doi，便于节点详情渲染为可点击文献卡片和一键加入参考文献。',
        '- 节点中的公式必须写成 Markdown 数学格式：行内 `$...$`，独立公式 `$$...$$`。',
        '- 完成后用简短文字说明新增/修改了哪些节点。'
      ]
        .filter(Boolean)
        .join('\n')
      const visiblePrompt = [
        visibleTaskTitle[options.mode],
        `目标父节点：${targetNodeLabel}`,
        selectedBlockIdList.length > 1 ? `已选择 ${selectedBlockIdList.length} 个内部块` : '',
        selectedReferenceIds.length > 0 ? `已选择 ${selectedReferenceIds.length} 篇文献` : '',
        isMultiNodeTask ? `已选择 ${selectedNodes.length} 个节点` : ''
      ]
        .filter(Boolean)
        .join('\n')

      setActiveTab('chat')
      setChatMode('vibe')
      queueModuleChatSend(visiblePrompt, {
        includeCurrentContext: true,
        internalSystemPrompt: taskPrompt,
        selectedSkills: [BUILTIN_IDEA_RESEARCH_GENERATION_SKILL]
      })
      return true
    },
    [
      activeMapId,
      activeMap?.title,
      availableReferences,
      getNodeContextPath,
      id,
      mainBranchNodeId,
      nodes,
      queueModuleChatSend,
      selectedNode?.data,
      selectedNodeId,
      selectedNodes,
      selectedBlockIds,
      selectedTarget,
      selectedBlockPath
    ]
  )

  const handleGenerateFromSelectedReferences = useCallback(async () => {
    const referenceIds = Array.from(new Set(selectedGenerateReferenceIds.map((item) => item.trim()).filter(Boolean)))
    if (referenceIds.length === 0) {
      message.warning(t('idea.toast.selectAtLeastOneReference'))
      return
    }

    if (!project) {
      message.warning(t('idea.toast.projectLoading'))
      return
    }

    const selectedReferences = referenceIds
      .map((referenceId) => availableReferences.find((reference) => reference.id === referenceId))
      .filter(Boolean) as Reference[]
    if (selectedReferences.length !== referenceIds.length) {
      message.warning(t('idea.toast.someReferencesLoading'))
      return
    }

    setReferenceGeneratePreparing(true)
    try {
      const prepared = await prepareReferenceBackedIdeaContext({
        references: selectedReferences,
        projectDataPath: project.dataPath,
        mode: referenceGenerateMode
      })
      const preparedReferenceIds = prepared.references.map((reference) => reference.id)
      const generated = await handleAIGenerate({
        mode: referenceGenerateMode,
        depth: 1,
        count: referenceGenerateMode === 'interpret_literature' ? 6 : 0,
        context: prepared.context,
        autoMode: true,
        referenceIds: preparedReferenceIds
      })
      if (generated !== false) {
        setReferenceGenerateSelectOpen(false)
        message.success(
          referenceGenerateMode === 'paper_create'
            ? t('idea.toast.sentRefPaperCreate')
            : referenceGenerateMode === 'deep_research'
              ? t('idea.toast.sentRefDeepResearch')
              : t('idea.toast.sentRefInterpret')
        )
      }
    } catch {
      message.error(t('idea.toast.prepareReferenceContextFailed'))
    } finally {
      setReferenceGeneratePreparing(false)
    }
  }, [availableReferences, handleAIGenerate, project, referenceGenerateMode, selectedGenerateReferenceIds])

  useEffect(() => {
    if (
      !pendingLiteratureGeneration ||
      !project ||
      activeMapId !== pendingLiteratureGeneration.mapId ||
      selectedNodeId !== 'root'
    ) {
      return
    }

    const targetReference = availableReferences.find((item) => item.id === pendingLiteratureGeneration.referenceId)
    if (!targetReference) {
      setPendingLiteratureGeneration(null)
      setLiteratureStarting(false)
      return
    }

    const pendingTask = pendingLiteratureGeneration
    setPendingLiteratureGeneration(null)

    void (async () => {
      try {
        const prepared = await prepareLiteratureInterpretationContext({
          reference: targetReference,
          projectDataPath: project.dataPath
        })
        const generated = await handleAIGenerate({
          mode: 'interpret_literature',
          depth: 1,
          count: 6,
          context: prepared.context,
          autoMode: true,
          referenceId: pendingTask.referenceId
        })
        if (generated !== false) {
          message.success(t('idea.toast.sentLiteratureInterpret'))
        }
      } catch (error) {
        console.error('Failed to generate literature interpretation map:', error)
        message.error(t('idea.toast.literatureMapFailed'))
      } finally {
        setLiteratureStarting(false)
      }
    })()
  }, [activeMapId, availableReferences, handleAIGenerate, pendingLiteratureGeneration, project, selectedNodeId])

  useEffect(() => {
    const searchParams = new URLSearchParams(location.search)
    const action = searchParams.get('action')
    const referenceId = searchParams.get('referenceId')

    if (!id || !referenceId || action !== 'interpret-literature' || availableReferences.length === 0) {
      return
    }

    const marker = `${id}:${referenceId}:${location.search}`
    if (autoInterpretHandledRef.current === marker) {
      return
    }
    autoInterpretHandledRef.current = marker

    void startLiteratureInterpretation(referenceId)
    navigate(`/project/${id}/idea`, { replace: true })
  }, [availableReferences.length, id, location.search, navigate, startLiteratureInterpretation])

  // Handle chat action execution
  const handleChatActions = useCallback(
    (actions: MindMapAction[]) => {
      const existingNodeIds = new Set(nodes.map((n) => n.id))
      const result = executeActions(nodes, edges, actions)
      setNodes(result.nodes)
      setEdges(result.edges)
      message.success(t('idea.toast.actionsApplied', { count: actions.length }))

      // Focus camera on the first newly created node
      const firstNewNode = result.nodes.find((n) => !existingNodeIds.has(n.id))
      if (firstNewNode && reactFlowInstanceRef.current) {
        setSelectedBlockIds([])
        setSelectedTarget({ kind: 'node', nodeId: firstNewNode.id })
        setTimeout(() => {
          reactFlowInstanceRef.current?.setCenter(firstNewNode.position.x + 140, firstNewNode.position.y + 40, {
            zoom: 1,
            duration: 500
          })
        }, 100)
      }
    },
    [nodes, edges, setNodes, setEdges]
  )

  // Cross-module generate → 自动切换到 Plan 模式
  const handleCrossGenerate = useCallback(
    async (request: CrossGeneratePromptRequest) => {
      if (!id || !project) return
      queueModuleChatSend(request.visiblePrompt, { mode: 'plan', internalSystemPrompt: request.internalSystemPrompt })
    },
    [id, project, queueModuleChatSend]
  )

  const buildSelectionContext = useCallback((payload: NodeSelectionActionPayload) => {
    const node = payload.nodeTitle
      ? `【节点】${payload.nodeTitle}${payload.nodeId ? `（id: ${payload.nodeId}）` : ''}`
      : ''
    const paragraph =
      payload.paragraph && payload.paragraph.trim() && payload.paragraph.trim() !== payload.selected.trim()
        ? `【整段上下文】${payload.paragraph.trim()}`
        : ''
    return [node, paragraph, `【我选中的部分】${payload.selected.trim()}`].filter(Boolean).join('\n')
  }, [])

  // 节点详情里选中文字 → 「AI 解释」：切到对话，发给通用 AI 助手（带节点ID + 整段 + 选中部分）
  const handleAiExplainSelection = useCallback(
    (payload: NodeSelectionActionPayload) => {
      if (!payload.selected.trim()) return
      queueModuleChatSend(
        `请解释下面这段内容里「我选中的部分」，讲清它的含义、原理，以及为什么重要（整段上下文供你理解）：\n\n${buildSelectionContext(payload)}`,
        { includeCurrentContext: false }
      )
    },
    [queueModuleChatSend, buildSelectionContext]
  )

  // 节点详情里选中文字 → 「整理成笔记」：独立会话里让 AI 结构化整理并存入 EasyIdea 笔记
  const handleOrganizeSelectionNote = useCallback(
    (payload: NodeSelectionActionPayload) => {
      if (!payload.selected.trim()) return
      queueModuleChatSend(
        `请把下面这段内容整理成一则结构化研究笔记并保存到 EasyIdea 笔记，以「我选中的部分」为核心（整段上下文供理解）：\n\n${buildSelectionContext(payload)}`,
        { requireFreshSession: true, internalSystemPrompt: NODE_NOTE_ORGANIZE_PROMPT }
      )
    },
    [queueModuleChatSend, buildSelectionContext]
  )

  const handleStartFullProcessResearch = useCallback(async () => {
    if (!id || !project) {
      message.warning(t('idea.toast.openOrCreateProject'))
      return
    }

    const selectedContext = buildSelectedNodeContextPrompt()
    const selectedNodeText = selectedNodes.length
      ? selectedNodes.map((node) => `- ${node.label || node.id}（nodeId: ${node.id}）`).join('\n')
      : '- 未选中节点，请以当前项目整体作为研究起点。'
    const visiblePrompt = selectedNodes.length
      ? `请围绕项目「${project.name || '未命名项目'}」继续全流程研究，先从当前导图/选中节点梳理研究思路。`
      : `请围绕项目「${project.name || '未命名项目'}」继续全流程研究，先从当前导图梳理研究思路。`
    const hiddenContext = [
      '## Idea 入口上下文',
      `- 项目ID：${id}`,
      `- 项目名称：${project.name || '未命名项目'}`,
      project.dataPath ? `- 项目数据目录：${project.dataPath}` : '- 项目数据目录：未设置',
      `- 当前页面：/project/${id}/idea`,
      activeMapId ? `- 当前导图ID：${activeMapId}` : '- 当前导图：未选择',
      activeMap?.title ? `- 当前导图标题：${activeMap.title}` : '',
      '',
      '## 当前选中节点',
      selectedNodeText,
      selectedContext,
      '',
      '## 全流程工作方式',
      '- 当前入口只负责开启全流程研究能力，不代表进入 EasyIdea Plan 模式。',
      '- 先恢复或创建项目内 plans/researchclaw-full-process.md 作为工作留痕。',
      '- 默认先读当前项目、当前导图、已选节点和轻量索引；没有稳定研究框架时不要直接跳到 Coding。'
    ]
      .filter(Boolean)
      .join('\n')

    try {
      await window.api.researchClaw.showDialogWindow()
      await window.api.researchClaw.startLocalTask({
        autoSubmit: false,
        contextLabel: activeMap?.title ? `一秒灵感 · ${activeMap.title}` : '一秒灵感',
        hiddenContext,
        projectId: id,
        projectName: project.name,
        projectDataPath: project.dataPath,
        route: `/project/${id}/idea`,
        text: visiblePrompt,
        topicName: `${project.name || '未命名项目'} · 全流程研究`,
        skillMode: 'full_process_research',
        workflowMode: 'managed_research'
      })
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('idea.toast.openResearchClawFailed'))
    }
  }, [activeMap?.title, activeMapId, buildSelectedNodeContextPrompt, id, project, selectedNodes])

  // Get editing node data
  const editingNode = editingNodeId ? nodes.find((n) => n.id === editingNodeId) : null
  const editingBlock = useMemo(() => {
    if (!blockEditState?.blockId) return null
    const node = nodes.find((candidate) => candidate.id === blockEditState.nodeId)
    return findIdeaBlock(getIdeaNodeBlocks(node?.data), blockEditState.blockId)
  }, [blockEditState, nodes])
  const emptyStateTabGuides = useMemo(
    () => [
      {
        key: 'ai',
        icon: <Star size={16} weight="fill" />,
        title: t('idea.emptyStateTabAiTitle', 'AI生成'),
        description: t('idea.emptyStateTabAiDescription', '围绕当前节点补充分支、研究方案和执行路径'),
        tone: 'ai' as const
      },
      {
        key: 'detail',
        icon: <FileText size={16} />,
        title: t('idea.emptyStateTabDetailTitle', '节点详情'),
        description: t('idea.emptyStateTabDetailDescription', '查看并编辑节点标题、说明和批注，整理这一支的关键信息'),
        tone: 'detail' as const
      },
      {
        key: 'chat',
        icon: <ChatCircle size={16} />,
        title: t('idea.emptyStateTabChatTitle', '对话'),
        description: t('idea.emptyStateTabChatDescription', '围绕当前节点继续提问、比较方案、拆任务或补充下一步'),
        tone: 'chat' as const
      }
    ],
    [t]
  )

  const shouldShowInitialIdeaLoading =
    !hasShownInitialIdeaContent &&
    (projectLoading ||
      maps === undefined ||
      initialMapBootstrapState === 'loading' ||
      (initialMapBootstrapState === 'hasMaps' && (!activeMapId || !isActiveMapContentReady)))
  const isSideChatCollapsed = activeTab === 'chat' && chatPanelCollapsed

  if (shouldShowInitialIdeaLoading) {
    return <PageLoading />
  }

  return (
    <Container>
      <IdeaPageOverlayTheme />
      <Splitter>
        <Splitter.Panel defaultSize="70%" min="50%">
          <MainPanel>
            <Toolbar>
              <ToolbarLeft>
                <ToolbarMapSelect
                  size="small"
                  classNames={{ popup: { root: 'idea-map-select-dropdown' } }}
                  placeholder={t('idea.selectMap', '选择思维导图')}
                  value={activeMapId}
                  onChange={handleActiveMapChange}
                  options={maps?.map((m) => ({ label: m.title, value: m.id })) || []}
                />
                <Tooltip title={t('idea.newMap', '新建导图')}>
                  <Button type="text" size="small" icon={<Plus size={14} />} onClick={handleCreateMap} />
                </Tooltip>
                <Tooltip title={t('idea.interpretLiterature', '解读文献')}>
                  <Button
                    type="text"
                    size="small"
                    icon={<BookOpen size={14} />}
                    onClick={openLiteratureSelection}
                    disabled={literatureStarting || referencePdfImporting}
                  />
                </Tooltip>
                {activeMapId && (
                  <Tooltip title={t('idea.deleteMap', '删除导图')}>
                    <Button type="text" size="small" icon={<Trash size={14} />} onClick={handleDeleteMap} />
                  </Tooltip>
                )}
              </ToolbarLeft>
              <ToolbarRight>
                <Tooltip title={t('idea.applyAnnotationsWithAI', '一键修改批注')}>
                  <Button
                    size="small"
                    type="default"
                    icon={<NotePencil size={14} />}
                    onClick={handleApplyAnnotationsWithAI}
                    disabled={!activeMapId || !hasNodeAnnotations || chatAssistantBusy || hasPendingModuleChatSend}>
                    {t('idea.applyAnnotations', '应用批注')}
                  </Button>
                </Tooltip>
                <Tooltip title={t('common.undo', '撤销') + ' (Ctrl+Z)'}>
                  <Button
                    size="small"
                    type="text"
                    icon={<ArrowCounterClockwise size={14} />}
                    onClick={handleUndo}
                    disabled={!canUndo}
                  />
                </Tooltip>
                <Tooltip title={t('common.redo', '重做') + ' (Ctrl+Shift+Z)'}>
                  <Button
                    size="small"
                    type="text"
                    icon={<ArrowClockwise size={14} />}
                    onClick={handleRedo}
                    disabled={!canRedo}
                  />
                </Tooltip>
                <Tooltip title={t('idea.relayout', '重新排列')}>
                  <Button size="small" type="text" icon={<GridFour size={14} />} onClick={handleRelayout} />
                </Tooltip>
                {selectedNodes.length > 0 && (
                  <NodeSelectionActions>
                    <SelectionBadge>
                      {isMultiNodeSelection
                        ? t('idea.selectedMultipleNodes', {
                            count: selectedNodes.length,
                            defaultValue: '已选 {{count}} 个节点'
                          })
                        : t('idea.selectedSingleNode', '已选 1 个节点')}
                    </SelectionBadge>
                    <ToolbarActionButton
                      size="middle"
                      icon={<PencilSimple size={16} />}
                      onClick={() => selectedNodeId && handleEditNode(selectedNodeId)}
                      disabled={!selectedNodeId || isMultiNodeSelection}>
                      {t('common.edit')}
                    </ToolbarActionButton>
                    <ToolbarActionButton
                      size="middle"
                      icon={<FileText size={16} />}
                      onClick={() => selectedNodeId && handleAnnotate(selectedNodeId)}
                      disabled={!selectedNodeId || isMultiNodeSelection}>
                      {t('idea.detailPanelAnnotation', '批注')}
                    </ToolbarActionButton>
                    <ToolbarActionButton
                      size="middle"
                      danger
                      icon={<Trash size={16} />}
                      onClick={handleDeleteSelectedNodes}
                      disabled={deletableSelectedNodeIds.length === 0}>
                      {t('common.delete')}
                    </ToolbarActionButton>
                    <ToolbarMainBranchButton
                      size="middle"
                      type="default"
                      data-tour="idea-main-branch"
                      icon={<Star size={16} weight={mainBranchNodeId === selectedNodeId ? 'fill' : 'regular'} />}
                      onClick={() => selectedNodeId && handleSetMainBranch(selectedNodeId)}
                      disabled={!selectedNodeId || isMultiNodeSelection}
                      $active={!!selectedNodeId && mainBranchNodeId === selectedNodeId}>
                      {mainBranchNodeId === selectedNodeId
                        ? t('idea.clearMainBranch', '取消主支路')
                        : t('idea.setMainBranch', '设为主支路')}
                    </ToolbarMainBranchButton>
                  </NodeSelectionActions>
                )}
              </ToolbarRight>
            </Toolbar>
            <FlowContainer>
              {activeMapId ? (
                <ReactFlow
                  nodes={flowNodes}
                  edges={styledEdges}
                  onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange}
                  onConnect={onConnect}
                  onConnectStart={onConnectStart}
                  onConnectEnd={onConnectEnd}
                  onNodeClick={onNodeClick}
                  onPaneClick={handlePaneClick}
                  onNodeDragStart={handleDragHistoryStart}
                  onNodeDragStop={handleDragHistoryStop}
                  onSelectionDragStart={handleDragHistoryStart}
                  onSelectionDragStop={handleDragHistoryStop}
                  selectionOnDrag
                  selectionMode={SelectionMode.Partial}
                  multiSelectionKeyCode={IDEA_MULTI_SELECTION_KEY_CODE}
                  noDragClassName="nodrag"
                  noPanClassName="nopan"
                  proOptions={{ hideAttribution: true }}
                  onInit={(instance) => {
                    reactFlowInstanceRef.current = instance
                  }}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  fitView>
                  <IdeaSelectionSync onChange={handleSelectionChange} />
                  <Controls />
                  <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
                </ReactFlow>
              ) : (
                <EmptyState>
                  <EmptyStatePanel>
                    <EmptyStateContent>
                      <EmptyStateBadge>
                        <Brain size={24} />
                      </EmptyStateBadge>
                      <EmptyStateTitle>
                        {t('idea.emptyStateTitle', '从一个研究问题开始，搭出第一张思维导图')}
                      </EmptyStateTitle>
                      <EmptyStateGuideList>
                        <EmptyStateGuideItem>
                          <EmptyStateGuideIndex>1</EmptyStateGuideIndex>
                          <span>
                            {t('idea.emptyStateStepCreate', '先点击“创建第一张导图”，从空白开始搭出研究框架')}
                          </span>
                        </EmptyStateGuideItem>
                        <EmptyStateGuideItem>
                          <EmptyStateGuideIndex>2</EmptyStateGuideIndex>
                          <span>{t('idea.emptyStateStepContinue', '创建后点击任意节点，再到右侧继续完善')}</span>
                        </EmptyStateGuideItem>
                      </EmptyStateGuideList>
                    </EmptyStateContent>
                    <EmptyStateActionRow>
                      <Button type="primary" onClick={handleCreateMap}>
                        {t('idea.emptyStateCreateAction', '创建第一张导图')}
                      </Button>
                      <Button onClick={openLiteratureSelection} disabled={literatureStarting || referencePdfImporting}>
                        {t('idea.emptyStateLiteratureAction', '选择文献生成导图')}
                      </Button>
                    </EmptyStateActionRow>
                    {availableReferences.length === 0 ? (
                      <EmptyStateHint>
                        <span>
                          {t(
                            'idea.emptyStateLiteratureDisabled',
                            '当前项目暂无文献，可以在弹窗里选择 PDF 加入参考文献。'
                          )}
                        </span>
                        {id && (
                          <Button type="link" size="small" onClick={() => navigate(`/project/${id}/references`)}>
                            {t('idea.emptyStateGoReferences', '去文献模块添加')}
                          </Button>
                        )}
                      </EmptyStateHint>
                    ) : (
                      <EmptyStateHint>
                        <span>{t('idea.emptyStateLiteratureReady', '也可以直接选择文献生成导图。')}</span>
                      </EmptyStateHint>
                    )}
                    <EmptyStateDivider />
                    <EmptyStateSectionTitle>{t('idea.emptyStateTabsTitle', '右侧这样用')}</EmptyStateSectionTitle>
                    <EmptyStateTabGrid>
                      {emptyStateTabGuides.map((item) => (
                        <EmptyStateTabCard key={item.key}>
                          <EmptyStateTabIcon $tone={item.tone}>{item.icon}</EmptyStateTabIcon>
                          <EmptyStateTabText>
                            <EmptyStateTabTitle>{item.title}</EmptyStateTabTitle>
                            <EmptyStateTabDescription>{item.description}</EmptyStateTabDescription>
                          </EmptyStateTabText>
                        </EmptyStateTabCard>
                      ))}
                    </EmptyStateTabGrid>
                  </EmptyStatePanel>
                </EmptyState>
              )}
              {connectCreateMenu && (
                <ConnectCreateMenu
                  style={{ left: connectCreateMenu.x, top: connectCreateMenu.y }}
                  className="nodrag nopan"
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}>
                  <ConnectCreateMenuTitle>{t('idea.connectMenu.title')}</ConnectCreateMenuTitle>
                  <ConnectCreateMenuButton type="button" onClick={() => handleCreateFromConnection('normal')}>
                    {t('idea.connectMenu.normalChild')}
                  </ConnectCreateMenuButton>
                  <ConnectCreateMenuButton type="button" onClick={() => handleCreateFromConnection('compound')}>
                    {t('idea.connectMenu.compound')}
                  </ConnectCreateMenuButton>
                  <ConnectCreateMenuButton type="button" onClick={() => handleCreateFromConnection('paper')}>
                    {t('idea.connectMenu.paperAggregate')}
                  </ConnectCreateMenuButton>
                  {connectCreateMenu.sourceBlockId && (
                    <ConnectCreateMenuButton type="button" onClick={() => handleCreateFromConnection('internalBlock')}>
                      {t('idea.connectMenu.internalBlock')}
                    </ConnectCreateMenuButton>
                  )}
                </ConnectCreateMenu>
              )}
              {activeMapId && (
                <IdeaOutlinePanel
                  nodes={nodes}
                  edges={edges}
                  selectedTarget={selectedTarget}
                  onSelect={(target) => selectIdeaTarget(target, { center: true, openDetail: true })}
                />
              )}
              <CanvasHint>{multiSelectionHint}</CanvasHint>
            </FlowContainer>
          </MainPanel>
        </Splitter.Panel>
        <Splitter.Panel
          key={isSideChatCollapsed ? 'chat-collapsed' : 'side-expanded'}
          defaultSize={isSideChatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : '30%'}
          min={isSideChatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : '300px'}
          max={isSideChatCollapsed ? MODULE_CHAT_COLLAPSED_WIDTH : '45%'}
          resizable={!isSideChatCollapsed}>
          <SidePanel $collapsed={isSideChatCollapsed}>
            <Tabs
              activeKey={activeTab}
              onChange={setActiveTab}
              size="small"
              style={{ height: '100%' }}
              items={[
                {
                  key: 'ai',
                  label: (
                    <SideTabLabel>
                      <SideTabIcon $tone="ai">
                        <Star size={12} weight="fill" />
                      </SideTabIcon>
                      <span>{t('idea.aiGenerate', 'AI生成')}</span>
                    </SideTabLabel>
                  ),
                  children: (
                    <TabContent>
                      <AIGeneratePanel
                        selectedNodeLabel={
                          selectedTarget?.kind === 'block'
                            ? selectedBlockPath.at(-1)?.title || selectedNode?.data.label
                            : selectedNode?.data.label
                        }
                        selectedNodeId={selectedNodeId || undefined}
                        selectedNodeCount={selectedNodes.length}
                        onGenerate={handleAIGenerate}
                        onGenerateFromReferences={openReferenceGenerateSelection}
                        onStartFullProcessResearch={handleStartFullProcessResearch}
                        generating={chatAssistantBusy || hasPendingModuleChatSend}
                        hasAnnotations={hasNodeAnnotations}
                        hasMainBranch={!!mainBranchNodeId}
                        hasReferences={availableReferences.length > 0}
                      />
                    </TabContent>
                  )
                },
                {
                  key: 'detail',
                  label: (
                    <SideTabLabel>
                      <SideTabIcon $tone="detail">
                        <FileText size={12} />
                      </SideTabIcon>
                      <span>{t('idea.emptyStateTabDetailTitle', '节点详情')}</span>
                    </SideTabLabel>
                  ),
                  children: (
                    <TabContent>
                      <NodeDetailPanel
                        nodeId={detailNodeId || selectedNodeId}
                        nodeData={
                          (detailNodeId
                            ? nodes.find((n) => n.id === detailNodeId)?.data
                            : selectedNode?.data) as MindMapNodeData | null
                        }
                        selectedBlockPath={selectedTarget?.kind === 'block' ? selectedBlockPath : undefined}
                        onClose={() => setActiveTab('ai')}
                        onSaveAnnotation={handleSaveAnnotation}
                        onSaveBlockAnnotation={handleSaveBlockAnnotation}
                        onEditNode={handleEditNode}
                        onEditBlock={handleEditBlock}
                        onPreviewMarkdown={handlePreviewMarkdown}
                        onExportMarkdown={handleExportMarkdown}
                        onAddPaperReference={handleAddPaperReference}
                        isPaperReferenceAdded={isPaperReferenceAdded}
                        autoEditAnnotation={autoEditAnnotation}
                        onAutoEditAnnotationHandled={() => setAutoEditAnnotation(false)}
                        onAiExplainSelection={handleAiExplainSelection}
                        onOrganizeSelectionNote={handleOrganizeSelectionNote}
                      />
                    </TabContent>
                  )
                },
                {
                  key: 'chat',
                  label: (
                    <SideTabLabel>
                      <SideTabIcon $tone="chat">
                        <ChatCircle size={12} />
                      </SideTabIcon>
                      <span>{t('idea.chat', '对话')}</span>
                    </SideTabLabel>
                  ),
                  children: (
                    <TabContent style={{ padding: 0 }}>
                      {id && (
                        <ModuleChatPanel
                          ref={chatPanelRef}
                          onActiveSessionIdChange={(sessionId) => {
                            activeChatSessionIdRef.current = sessionId
                          }}
                          onBusyChange={setChatAssistantBusy}
                          projectId={id}
                          moduleType="idea"
                          collapsed={isSideChatCollapsed}
                          onCollapsedChange={setChatPanelCollapsed}
                          onClose={() => setActiveTab('ai')}
                          selectedContext={
                            selectedTarget?.kind === 'block'
                              ? (() => {
                                  const node = nodes.find((candidate) => candidate.id === selectedTarget.nodeId)
                                  if (!node) return undefined
                                  const blockIds =
                                    selectedBlockIds.length > 0 ? selectedBlockIds : [selectedTarget.blockId]
                                  const blockContexts = blockIds
                                    .map((blockId) => {
                                      const blockPath = findIdeaBlockPath(getIdeaNodeBlocks(node.data), blockId)
                                      const block = blockPath.at(-1)
                                      if (!block) return null
                                      return {
                                        id: block.id,
                                        kind: 'node' as const,
                                        label: block.title,
                                        description: block.detail || block.summary,
                                        comment: `所属节点：${node.data.label || node.id}`,
                                        metadata: {
                                          mapId: activeMapId,
                                          mapTitle: activeMap?.title,
                                          nodeId: node.id,
                                          blockId: block.id,
                                          blockPath: blockPath.map((item) => item.title).join(' / ')
                                        },
                                        moduleKey: 'idea' as const,
                                        projectId: id,
                                        type: 'node' as const
                                      }
                                    })
                                    .filter((item): item is NonNullable<typeof item> => !!item)
                                  return blockContexts.length > 0 ? blockContexts : undefined
                                })()
                              : selectedNodes.length > 0
                                ? selectedNodes.map((n) => {
                                    const node = nodes.find((candidate) => candidate.id === n.id)
                                    const parentEdge = edges.find(
                                      (edge) => edge.target === n.id && !edge.data?.isSideConnection
                                    )
                                    const parentNode = parentEdge
                                      ? nodes.find((candidate) => candidate.id === parentEdge.source)
                                      : undefined
                                    const childLabels = edges
                                      .filter((edge) => edge.source === n.id && !edge.data?.isSideConnection)
                                      .map((edge) => nodes.find((candidate) => candidate.id === edge.target))
                                      .filter((item): item is Node<MindMapNodeData> => !!item)
                                      .map((item) => item.data.label || item.id)

                                    return {
                                      id: n.id,
                                      kind: 'node' as const,
                                      label: n.label,
                                      description: node?.data.description,
                                      preview:
                                        childLabels.length > 0 ? `直接子节点：${childLabels.join('；')}` : undefined,
                                      comment: parentNode
                                        ? `父节点：${parentNode.data.label || parentNode.id}`
                                        : undefined,
                                      metadata: {
                                        mapId: activeMapId,
                                        mapTitle: activeMap?.title,
                                        nodeId: n.id
                                      },
                                      moduleKey: 'idea' as const,
                                      projectId: id,
                                      type: 'node' as const
                                    }
                                  })
                                : undefined
                          }
                          selectedContextTitle={
                            selectedTarget?.kind === 'block'
                              ? t('idea.selectedBlock', '选中块')
                              : t('idea.selectedNode', '选中节点')
                          }
                          contextPromptBuilder={buildSelectedNodeContextPrompt}
                          extractActions={extractActionsFromChat}
                          onExecuteActions={(actions) => handleChatActions(actions as MindMapAction[])}
                          chatMode={chatMode}
                          onChatModeChange={setChatMode}
                          crossGenerateSlot={
                            selectedNodes.length === 0 ? (
                              <CrossGenerateButton
                                targetModule="idea"
                                projectId={id}
                                onGenerate={handleCrossGenerate}
                                disabled={chatAssistantBusy || hasPendingModuleChatSend}
                              />
                            ) : null
                          }
                        />
                      )}
                    </TabContent>
                  )
                }
              ]}
            />
          </SidePanel>
        </Splitter.Panel>
      </Splitter>

      <NodeEditDialog
        open={editDialogOpen}
        nodeId={editingNodeId}
        initialLabel={normalizeIdeaText(editingNode?.data.label)}
        initialDescription={normalizeIdeaText(editingNode?.data.description)}
        onSave={handleSaveNodeEdit}
        onCancel={() => {
          setEditDialogOpen(false)
          setEditingNodeId(null)
        }}
      />

      <BlockEditDialog
        open={!!blockEditState}
        title={blockEditState?.mode === 'edit' ? t('idea.blockEdit.editTitle') : t('idea.blockEdit.addTitle')}
        initialBlock={editingBlock}
        onSave={handleSaveBlockEdit}
        onCancel={() => setBlockEditState(null)}
      />

      <SideConnectionDialog
        open={sideConnectionOpen}
        onConfirm={handleSideConnectionConfirm}
        onCancel={() => {
          setSideConnectionOpen(false)
          setPendingConnection(null)
        }}
      />

      <Modal
        open={referenceGenerateSelectOpen}
        title={
          referenceGenerateMode === 'paper_create'
            ? t('idea.selectReferencesForPaperCreateTitle', '选择用于创造新论文的文献')
            : referenceGenerateMode === 'deep_research'
              ? t('idea.selectReferencesForDeepResearchTitle', '选择用于深入研究的文献')
              : t('idea.selectReferencesForMindMapTitle', '选择用于生成导图的文献')
        }
        onCancel={() => setReferenceGenerateSelectOpen(false)}
        onOk={handleGenerateFromSelectedReferences}
        okText={t('idea.selectReferencesForMindMapConfirm', '发送给AI助手')}
        cancelText={t('common.cancel', '取消')}
        confirmLoading={referenceGeneratePreparing || chatAssistantBusy || hasPendingModuleChatSend}
        okButtonProps={{ disabled: selectedGenerateReferenceIds.length === 0 || referencePdfImporting }}>
        <ReferenceDialogBody>
          <Select
            mode="multiple"
            style={{ width: '100%' }}
            maxTagCount="responsive"
            optionFilterProp="label"
            placeholder={t('idea.selectReferencesForMindMapPlaceholder', '可多选项目中的文献')}
            value={selectedGenerateReferenceIds}
            onChange={setSelectedGenerateReferenceIds}
            notFoundContent={t('idea.noReferencesInProject', '暂无项目文献，可先选择 PDF 导入')}
            options={availableReferences
              .slice()
              .sort((left, right) => right.importance - left.importance)
              .map((reference) => {
                const title = reference.title || t('idea.unnamedReference', '未命名文献')
                const year = String(reference.year || '').trim()
                return {
                  label: `${title}${year ? `（${year}）` : ''}（ID: ${reference.id}）`,
                  value: reference.id
                }
              })}
          />
          <ReferenceDialogActionRow>
            <Button
              icon={<UploadSimple size={14} />}
              onClick={handleImportPdfForReferenceGenerate}
              loading={referencePdfImporting}
              disabled={referenceGeneratePreparing || chatAssistantBusy || hasPendingModuleChatSend}>
              {t('idea.selectPdfForReference', '选择 PDF')}
            </Button>
            <ReferenceDialogHint>
              {t('idea.selectPdfForReferenceHint', '选择 PDF 后会加入参考文献模块，完成后自动选中该文献。')}
            </ReferenceDialogHint>
          </ReferenceDialogActionRow>
          {referencePdfImporting && <Progress percent={referencePdfImportProgress} size="small" />}
        </ReferenceDialogBody>
      </Modal>

      {/* 文献选择弹窗 */}
      <Modal
        open={literatureSelectOpen}
        title={t('idea.selectLiteratureDialogTitle', '选择要解读的文献')}
        onCancel={() => setLiteratureSelectOpen(false)}
        onOk={() => selectedLiteratureId && startLiteratureInterpretation(selectedLiteratureId)}
        okText={t('idea.selectLiteratureDialogConfirm', '开始生成')}
        cancelText={t('common.cancel', '取消')}
        confirmLoading={literatureStarting}
        okButtonProps={{ disabled: !selectedLiteratureId || referencePdfImporting }}>
        <ReferenceDialogBody>
          <Select
            style={{ width: '100%' }}
            placeholder={t('idea.selectLiteratureDialogPlaceholder', '选择项目中的文献')}
            value={selectedLiteratureId}
            onChange={setSelectedLiteratureId}
            notFoundContent={t('idea.noReferencesInProject', '暂无项目文献，可先选择 PDF 导入')}
            options={availableReferences
              .slice()
              .sort((left, right) => right.importance - left.importance)
              .map((reference) => ({
                label: `${reference.title || t('idea.unnamedReference', '未命名文献')}（ID: ${reference.id}）`,
                value: reference.id
              }))}
          />
          <ReferenceDialogActionRow>
            <Button
              icon={<UploadSimple size={14} />}
              onClick={handleImportPdfForLiteratureDialog}
              loading={referencePdfImporting}
              disabled={literatureStarting}>
              {t('idea.selectPdfForReference', '选择 PDF')}
            </Button>
            <ReferenceDialogHint>
              {t('idea.selectPdfForReferenceHint', '选择 PDF 后会加入参考文献模块，完成后自动选中该文献。')}
            </ReferenceDialogHint>
          </ReferenceDialogActionRow>
          {referencePdfImporting && <Progress percent={referencePdfImportProgress} size="small" />}
        </ReferenceDialogBody>
      </Modal>

      <Modal
        open={mainBranchWarningOpen}
        title={
          <MainBranchWarningTitle>
            <Star size={20} weight="fill" color="#f59e0b" />
            <span>{t('idea.mainBranchWarning.title', '未设置主支路')}</span>
          </MainBranchWarningTitle>
        }
        onCancel={handleMainBranchWarningCancel}
        footer={
          <MainBranchWarningFooter>
            <Button onClick={handleMainBranchWarningProceed}>{t('idea.mainBranchWarning.proceed', '仍然离开')}</Button>
            <Button type="primary" onClick={handleMainBranchWarningCancel}>
              {t('idea.mainBranchWarning.stay', '返回设置')}
            </Button>
          </MainBranchWarningFooter>
        }
        width={480}>
        <MainBranchWarningContent>
          <WarningMessage>{t('idea.mainBranchWarning.message', '您还未设置主支路，确认要离开吗？')}</WarningMessage>
          <ExplanationBox>
            <ExplanationTitle>{t('idea.mainBranchWarning.whatIs', '什么是主支路？')}</ExplanationTitle>
            <ExplanationText>
              {t(
                'idea.mainBranchWarning.explanation',
                '主支路是您思维导图中最重要的分支路径，代表核心研究方向。设置主支路后，该路径会被高亮显示，并且在其他模块的「一秒生成」功能中会优先使用主支路内容。'
              )}
            </ExplanationText>
            <ExplanationTitle>{t('idea.mainBranchWarning.howToSet', '如何设置主支路？')}</ExplanationTitle>
            <HowToSetBox>
              <HowToSetStep>
                <span>1.</span> {t('idea.mainBranchWarning.step1', '选中您想要设为主支路的节点')}
              </HowToSetStep>
              <HowToSetStep>
                <span>2.</span>
                {t('idea.mainBranchWarning.step2', '点击工具栏中的')}
                <MainBranchIcon>
                  <Star size={14} weight="fill" />
                </MainBranchIcon>
                {t('idea.mainBranchWarning.step2b', '按钮')}
              </HowToSetStep>
              <HowToSetStep>
                <span>3.</span>
                {t('idea.mainBranchWarning.step3', '从根节点到该节点及其所有子节点将被标记为主支路（金色高亮）')}
              </HowToSetStep>
            </HowToSetBox>
          </ExplanationBox>
        </MainBranchWarningContent>
      </Modal>
    </Container>
  )
}

const Container = styled.div`
  display: flex;
  flex: 1;
  height: 100%;
  overflow: hidden;
`

const MainPanel = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  overflow: hidden;
`

const Toolbar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  border-bottom: 0.5px solid var(--color-border);
  background: var(--color-background);
  container-type: inline-size;
`

const IdeaPageOverlayTheme = createGlobalStyle`
  .idea-map-select-dropdown {
    padding: 6px;
    border: 1px solid var(--color-border) !important;
    border-radius: 12px !important;
    background: var(--color-background) !important;
    box-shadow: 0 12px 28px rgba(15, 23, 42, 0.16) !important;
  }

  .idea-map-select-dropdown .ant-select-item {
    border-radius: 8px;
    color: var(--color-text-2);
  }

  .idea-map-select-dropdown .ant-select-item-option-active:not(.ant-select-item-option-disabled) {
    background: var(--color-background-soft) !important;
  }

  .idea-map-select-dropdown .ant-select-item-option-selected:not(.ant-select-item-option-disabled) {
    background: var(--color-primary-bg) !important;
    color: var(--color-primary) !important;
    font-weight: 600;
  }

  body[theme-mode='dark'] .idea-map-select-dropdown {
    box-shadow: 0 16px 36px rgba(0, 0, 0, 0.38) !important;
  }

  body[theme-mode='dark'] .idea-delete-map-confirm.ant-modal-confirm .ant-modal-content,
  body[theme-mode='dark'] .idea-delete-map-confirm .ant-modal-confirm .ant-modal-content {
    border: 1px solid rgba(148, 163, 184, 0.18);
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 90%, rgba(255, 255, 255, 0.04) 10%) 0%,
        color-mix(in srgb, var(--color-background) 88%, rgba(255, 255, 255, 0.03) 12%) 100%
      ) !important;
    box-shadow:
      0 24px 64px rgba(0, 0, 0, 0.42),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] .idea-delete-map-confirm.ant-modal-confirm .ant-modal-confirm-title,
  body[theme-mode='dark'] .idea-delete-map-confirm .ant-modal-confirm .ant-modal-confirm-title {
    color: rgba(248, 250, 252, 0.96);
  }

  body[theme-mode='dark'] .idea-delete-map-confirm.ant-modal-confirm .ant-modal-confirm-content,
  body[theme-mode='dark'] .idea-delete-map-confirm .ant-modal-confirm .ant-modal-confirm-content {
    color: rgba(203, 213, 225, 0.84);
  }

  body[theme-mode='dark'] .idea-delete-map-confirm.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary),
  body[theme-mode='dark'] .idea-delete-map-confirm .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary) {
    color: rgba(226, 232, 240, 0.88);
    border-color: rgba(148, 163, 184, 0.22);
    background: rgba(15, 23, 42, 0.84);
  }

  body[theme-mode='dark'] .idea-delete-map-confirm.ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover,
  body[theme-mode='dark'] .idea-delete-map-confirm .ant-modal-confirm .ant-modal-confirm-btns .ant-btn:not(.ant-btn-primary):hover {
    color: #f8fafc;
    border-color: rgba(148, 163, 184, 0.3);
    background: rgba(20, 29, 45, 0.96);
  }

  body[theme-mode='dark'] .react-flow__controls {
    overflow: hidden;
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 12px;
    background: rgba(15, 23, 42, 0.88);
    box-shadow:
      0 12px 28px rgba(0, 0, 0, 0.32),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  body[theme-mode='dark'] .react-flow__controls-button {
    border-bottom: 1px solid rgba(148, 163, 184, 0.16);
    background: transparent;
    color: rgba(226, 232, 240, 0.88);
  }

  body[theme-mode='dark'] .react-flow__controls-button:hover {
    background: rgba(30, 41, 59, 0.86);
    color: #f8fafc;
  }

  body[theme-mode='dark'] .react-flow__controls-button:last-child {
    border-bottom: none;
  }

  body[theme-mode='dark'] .react-flow__controls-button svg {
    fill: currentColor;
  }
`

const ToolbarLeft = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
`

const ToolbarMapSelect = styled(Select)`
  min-width: 180px;

  &&& .ant-select-selector {
    border-radius: 9px !important;
    border-color: var(--color-border) !important;
    background: var(--color-background-soft) !important;
    box-shadow: none !important;
  }

  &&& .ant-select-selection-item {
    color: var(--color-text) !important;
    font-weight: 500;
  }

  &&& .ant-select-selection-placeholder {
    color: var(--color-text-3) !important;
  }

  &&& .ant-select-arrow {
    color: var(--color-text-3) !important;
  }

  body[theme-mode='dark'] &&& .ant-select-selector {
    border-color: rgba(148, 163, 184, 0.2) !important;
    background: rgba(15, 23, 42, 0.92) !important;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04) !important;
  }

  body[theme-mode='dark'] &&& .ant-select-selection-item {
    color: rgba(248, 250, 252, 0.96) !important;
  }

  body[theme-mode='dark'] &&& .ant-select-selection-placeholder,
  body[theme-mode='dark'] &&& .ant-select-arrow {
    color: rgba(148, 163, 184, 0.74) !important;
  }
`

const ToolbarRight = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
`

const ReferenceDialogBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
`

const ReferenceDialogActionRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`

const ReferenceDialogHint = styled.div`
  flex: 1;
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.5;
`

const NodeSelectionActions = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 8px;
  margin-left: 4px;
  border-left: 1px solid var(--color-border);
`

const SelectionBadge = styled.span`
  display: none;
`

const ToolbarActionButton = styled(Button)`
  height: 34px;
  padding-inline: 12px;
  border-radius: 9px;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
`

const ToolbarMainBranchButton = styled(Button)<{ $active?: boolean }>`
  height: 34px;
  padding-inline: 12px;
  border-radius: 9px;
  font-weight: 600;
  color: ${({ $active }) => ($active ? '#b45309' : 'inherit')};
  border-color: ${({ $active }) => ($active ? 'rgba(245, 158, 11, 0.45)' : 'var(--color-border)')};
  background: ${({ $active }) => ($active ? 'rgba(245, 158, 11, 0.14)' : 'var(--color-background)')};

  &:hover,
  &:focus {
    color: #b45309 !important;
    border-color: rgba(245, 158, 11, 0.55) !important;
    background: rgba(245, 158, 11, 0.18) !important;
  }
`

const FlowContainer = styled.div`
  position: relative;
  flex: 1;
  user-select: none;
  .react-flow {
    background: var(--color-background-soft);
  }
`

const ConnectCreateMenu = styled.div`
  position: fixed;
  z-index: 1000;
  min-width: 190px;
  padding: 8px;
  border: 1px solid rgba(148, 163, 184, 0.32);
  border-radius: 10px;
  background: var(--color-background);
  box-shadow: 0 16px 36px rgba(15, 23, 42, 0.18);
  transform: translate(8px, 8px);
  user-select: none;
`

const ConnectCreateMenuTitle = styled.div`
  padding: 4px 8px 7px;
  color: var(--color-text-3);
  font-size: 11px;
  font-weight: 800;
`

const ConnectCreateMenuButton = styled.button`
  display: block;
  width: 100%;
  min-height: 32px;
  padding: 7px 9px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--color-text);
  font-size: 12px;
  font-weight: 650;
  text-align: left;
  cursor: pointer;

  &:hover {
    color: var(--color-primary);
    background: var(--color-background-soft);
  }
`

const CanvasHint = styled.div`
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 5;
  pointer-events: none;
  padding: 7px 12px;
  border-radius: 10px;
  background: rgba(34, 197, 94, 0.14);
  border: 1px solid rgba(34, 197, 94, 0.28);
  color: #15803d;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  box-shadow: 0 4px 12px rgba(21, 128, 61, 0.12);
  backdrop-filter: blur(6px);
`

const EmptyState = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 24px;
`

const EmptyStatePanel = styled.div`
  position: relative;
  width: min(720px, 100%);
  padding: 34px 34px 28px;
  border-radius: 28px;
  border: 1px solid rgba(255, 255, 255, 0.78);
  background:
    radial-gradient(circle at 0% 0%, rgba(134, 239, 172, 0.2) 0%, transparent 30%),
    radial-gradient(circle at 100% 0%, rgba(191, 219, 254, 0.2) 0%, transparent 26%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.96) 0%, rgba(247, 250, 252, 0.92) 100%);
  box-shadow:
    0 24px 60px rgba(15, 23, 42, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(12px);

  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-primary) 18%, rgba(255, 255, 255, 0.08) 82%);
    background:
      radial-gradient(circle at 0% 0%, rgba(34, 197, 94, 0.16) 0%, transparent 32%),
      radial-gradient(circle at 100% 0%, rgba(59, 130, 246, 0.16) 0%, transparent 28%),
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 88%, rgba(255, 255, 255, 0.04) 12%) 0%,
        color-mix(in srgb, var(--color-background) 82%, var(--color-background-soft) 18%) 100%
      );
    box-shadow:
      0 24px 60px rgba(0, 0, 0, 0.34),
      inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  @media (max-width: 640px) {
    padding: 24px 18px 20px;
    border-radius: 22px;
  }
`

const EmptyStateBadge = styled.div`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 18px;
  color: #15803d;
  background: linear-gradient(180deg, rgba(220, 252, 231, 0.96) 0%, rgba(187, 247, 208, 0.72) 100%);
  border: 1px solid rgba(134, 239, 172, 0.72);
  box-shadow:
    0 18px 32px rgba(34, 197, 94, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.82);

  body[theme-mode='dark'] & {
    color: #86efac;
    background: linear-gradient(180deg, rgba(21, 128, 61, 0.3) 0%, rgba(21, 128, 61, 0.18) 100%);
    border-color: rgba(74, 222, 128, 0.28);
    box-shadow:
      0 16px 30px rgba(0, 0, 0, 0.26),
      inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
`

const EmptyStateContent = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 560px;
  margin: 0 auto 18px;
`

const EmptyStateTitle = styled.div`
  font-size: 24px;
  font-weight: 800;
  line-height: 1.5;
  color: var(--color-text);
  text-align: center;

  @media (max-width: 640px) {
    font-size: 20px;
  }
`

const EmptyStateGuideList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  margin-top: 4px;
`

const EmptyStateGuideItem = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 14px;
  border: 1px solid rgba(187, 247, 208, 0.88);
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(248, 255, 250, 0.98) 0%, rgba(240, 253, 244, 0.88) 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.78);
  font-size: 13px;
  line-height: 1.6;
  color: var(--color-text-2);
  text-align: left;

  body[theme-mode='dark'] & {
    border-color: rgba(74, 222, 128, 0.2);
    background: linear-gradient(180deg, rgba(21, 35, 27, 0.92) 0%, rgba(16, 26, 20, 0.9) 100%);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
    color: var(--color-text-2);
  }
`

const EmptyStateGuideIndex = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.16);
  color: #15803d;
  font-size: 12px;
  font-weight: 700;

  body[theme-mode='dark'] & {
    background: rgba(34, 197, 94, 0.2);
    color: #86efac;
  }
`

const EmptyStateActionRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  flex-wrap: wrap;

  .ant-btn {
    min-width: 138px;
    height: 42px;
    padding: 0 18px;
    border-radius: 12px;
    font-size: 14px;
    font-weight: 700;
  }

  body[theme-mode='dark'] & {
    .ant-btn-default {
      border-color: rgba(255, 255, 255, 0.14);
      background: color-mix(in srgb, var(--color-background-soft) 84%, rgba(255, 255, 255, 0.03) 16%);
      color: var(--color-text);
    }

    .ant-btn-default:not(:disabled):hover {
      border-color: color-mix(in srgb, var(--color-primary) 52%, rgba(255, 255, 255, 0.18) 48%);
      color: var(--color-primary);
      background: color-mix(in srgb, var(--color-background-soft) 70%, var(--color-primary) 30%);
    }

    .ant-btn-default:disabled {
      border-color: rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.03);
      color: rgba(255, 255, 255, 0.28);
    }
  }
`

const EmptyStateHint = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-3);
  text-align: center;
  flex-wrap: wrap;

  body[theme-mode='dark'] & {
    color: var(--color-text-2);
  }
`

const EmptyStateDivider = styled.div`
  width: 100%;
  height: 1px;
  margin: 18px 0 16px;
  background: linear-gradient(90deg, rgba(226, 232, 240, 0) 0%, rgba(203, 213, 225, 0.92) 50%, rgba(226, 232, 240, 0) 100%);

  body[theme-mode='dark'] & {
    background: linear-gradient(90deg, rgba(148, 163, 184, 0) 0%, rgba(148, 163, 184, 0.22) 50%, rgba(148, 163, 184, 0) 100%);
  }
`

const EmptyStateSectionTitle = styled.div`
  margin-bottom: 12px;
  font-size: 14px;
  font-weight: 700;
  color: var(--color-text);
  text-align: center;
`

const EmptyStateTabGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;

  @media (max-width: 720px) {
    grid-template-columns: 1fr;
  }
`

const EmptyStateTabCard = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 14px 14px 13px;
  border-radius: 16px;
  border: 1px solid rgba(226, 232, 240, 0.88);
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(248, 250, 252, 0.94) 100%);
  box-shadow:
    0 10px 22px rgba(15, 23, 42, 0.05),
    inset 0 1px 0 rgba(255, 255, 255, 0.84);

  body[theme-mode='dark'] & {
    border-color: rgba(255, 255, 255, 0.08);
    background: linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background-soft) 92%, rgba(255, 255, 255, 0.03) 8%) 0%,
      color-mix(in srgb, var(--color-background) 84%, var(--color-background-soft) 16%) 100%
    );
    box-shadow:
      0 14px 24px rgba(0, 0, 0, 0.24),
      inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }
`

const EmptyStateTabIcon = styled.div<{ $tone: 'ai' | 'detail' | 'chat' }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 12px;
  flex: 0 0 34px;
  color: ${({ $tone }) => ($tone === 'ai' ? '#15803d' : $tone === 'detail' ? '#0369a1' : '#7c3aed')};
  background:
    ${({ $tone }) =>
      $tone === 'ai'
        ? 'rgba(220, 252, 231, 0.96)'
        : $tone === 'detail'
          ? 'rgba(224, 242, 254, 0.96)'
          : 'rgba(243, 232, 255, 0.96)'};
  border: 1px solid
    ${({ $tone }) =>
      $tone === 'ai'
        ? 'rgba(134, 239, 172, 0.7)'
        : $tone === 'detail'
          ? 'rgba(125, 211, 252, 0.7)'
          : 'rgba(216, 180, 254, 0.72)'};

  body[theme-mode='dark'] & {
    color: ${({ $tone }) => ($tone === 'ai' ? '#86efac' : $tone === 'detail' ? '#7dd3fc' : '#d8b4fe')};
    background:
      ${({ $tone }) =>
        $tone === 'ai'
          ? 'rgba(21, 128, 61, 0.24)'
          : $tone === 'detail'
            ? 'rgba(3, 105, 161, 0.22)'
            : 'rgba(124, 58, 237, 0.2)'};
    border-color:
      ${({ $tone }) =>
        $tone === 'ai'
          ? 'rgba(74, 222, 128, 0.26)'
          : $tone === 'detail'
            ? 'rgba(125, 211, 252, 0.24)'
            : 'rgba(216, 180, 254, 0.26)'};
  }
`

const EmptyStateTabText = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
`

const EmptyStateTabTitle = styled.div`
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text);
`

const EmptyStateTabDescription = styled.div`
  font-size: 12px;
  line-height: 1.65;
  color: var(--color-text-3);

  body[theme-mode='dark'] & {
    color: var(--color-text-2);
  }
`

const SideTabLabel = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
`

const SideTabIcon = styled.span<{ $tone: 'ai' | 'detail' | 'chat' }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 8px;
  color: ${({ $tone }) => ($tone === 'ai' ? '#15803d' : $tone === 'detail' ? '#0369a1' : '#7c3aed')};
  background:
    ${({ $tone }) =>
      $tone === 'ai'
        ? 'rgba(220, 252, 231, 0.96)'
        : $tone === 'detail'
          ? 'rgba(224, 242, 254, 0.96)'
          : 'rgba(243, 232, 255, 0.96)'};
  border: 1px solid
    ${({ $tone }) =>
      $tone === 'ai'
        ? 'rgba(134, 239, 172, 0.7)'
        : $tone === 'detail'
          ? 'rgba(125, 211, 252, 0.7)'
          : 'rgba(216, 180, 254, 0.72)'};
`

const SidePanel = styled.div<{ $collapsed?: boolean }>`
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--color-background);
  border-left: 0.5px solid var(--color-border);
  .ant-tabs {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
  .ant-tabs-content-holder {
    flex: 1;
    overflow: hidden;
  }
  .ant-tabs-content {
    height: 100%;
    overflow: hidden;
  }
  .ant-tabs-tabpane {
    height: 100%;
  }
  .ant-tabs-tabpane-active {
    display: flex;
    flex-direction: column;
  }
  .ant-tabs-nav {
    display: ${({ $collapsed }) => ($collapsed ? 'none' : 'flex')};
    margin: 0;
    padding: 0 12px;
  }
`

const TabContent = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
`

// 主支路警告弹窗样式
const MainBranchWarningTitle = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 600;
`

const MainBranchWarningFooter = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
`

const MainBranchWarningContent = styled.div`
  display: flex;
  flex-direction: column;
  gap: 16px;
`

const WarningMessage = styled.div`
  font-size: 14px;
  color: var(--color-text);
`

const ExplanationBox = styled.div`
  background: var(--color-background-soft);
  border-radius: 8px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
`

const ExplanationTitle = styled.div`
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text);
`

const ExplanationText = styled.div`
  font-size: 13px;
  color: var(--color-text-2);
  line-height: 1.6;
`

const HowToSetBox = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-left: 4px;
`

const HowToSetStep = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--color-text-2);
  span:first-child {
    font-weight: 600;
    color: var(--color-primary);
  }
`

const MainBranchIcon = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: rgba(245, 158, 11, 0.15);
  border-radius: 4px;
  color: #f59e0b;
  margin: 0 4px;
`

export default IdeaPage
