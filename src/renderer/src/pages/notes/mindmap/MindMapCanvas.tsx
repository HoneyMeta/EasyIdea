/**
 * The mind map canvas (shared by the daily map and the user's maps): the laid-out forest on an
 * xyflow pane with keyboard editing (Enter sibling, Tab child, F2 or double-click rename, Delete,
 * Space fold, arrows to move around, Ctrl/⌘+Z undo), drag onto a node to re-parent, a context menu,
 * search hits and focusing a node from outside. Only what is on screen is rendered.
 */
import '@xyflow/react/dist/style.css'

import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import {
  addSiblingTopic,
  addTopic,
  deleteNode,
  moveNode,
  renameNode,
  setFolded
} from '@renderer/services/mindMap/editing'
import { canOpenConversation, openConversation } from '@renderer/services/mindMap/navigation'
import {
  ancestorIdsOf,
  ancestorsOf,
  childrenOf,
  isWithin,
  type MindMapIndex,
  parentOf,
  rootsOf,
  searchNodes
} from '@renderer/services/mindMap/tree'
import type { MindMapNodeRecord, MindMapQuestionRecord } from '@renderer/types/mindMap'
import {
  Background,
  BackgroundVariant,
  type Edge,
  type Node,
  type NodeMouseHandler,
  ReactFlow,
  useNodesState,
  useReactFlow
} from '@xyflow/react'
import type { MenuProps } from 'antd'
import { Button, Dropdown, message, Modal, Popover } from 'antd'
import type { KeyboardEvent } from 'react'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { renderMindMapPng } from './exportMindMap'
import { focusView } from './focusView'
import { layoutMindMap } from './layout'
import { type MindMapView, MindMapViewContext, nodeTypes, QuestionDetails } from './nodes'
import * as S from './styles'

const logger = loggerService.withContext('MindMapCanvas')

export interface MindMapCanvasHandle {
  fitView: () => void
  addRoot: () => void
  /** the whole map as a PNG data URL; null when there is nothing to draw */
  exportPng: () => Promise<string | null>
}

interface Props {
  mapId: string
  index: MindMapIndex
  /** lock marks are shown on the daily map, where they tell the AI's nodes from the user's */
  showLocks: boolean
  searchQuery: string
  /** bumped to step to the next search hit */
  searchStep: number
  focusRequest?: { nodeId: string; nonce: number }
  onUndo: () => void
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

type Menu = { x: number; y: number; nodeId: string }
type QuestionCardState = { x: number; y: number; question: MindMapQuestionRecord }

const MindMapCanvas = forwardRef<MindMapCanvasHandle, Props>(function MindMapCanvas(props, ref) {
  const { mapId, index, searchQuery, searchStep, focusRequest } = props
  const { t } = useTranslation()
  const flow = useReactFlow()
  const frame = useRef<HTMLDivElement>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
  const [menu, setMenu] = useState<Menu | null>(null)
  const [questionCard, setQuestionCard] = useState<QuestionCardState | null>(null)
  const [exporting, setExporting] = useState(false)

  const matchList = useMemo(() => searchNodes(index, searchQuery), [index, searchQuery])
  const matches = useMemo(() => new Set(matchList), [matchList])
  const forcedOpen = useMemo(() => {
    const open = ancestorIdsOf(index, matchList)
    for (const id of revealed) open.add(id)
    return open
  }, [index, matchList, revealed])
  const layout = useMemo(() => layoutMindMap(index, forcedOpen, props.showLocks), [index, forcedOpen, props.showLocks])
  const placed = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout])

  const builtNodes = useMemo<Node[]>(() => {
    const areas: Node[] = layout.areas.map((area) => ({
      id: `area:${area.rootId}`,
      type: 'mindArea',
      position: { x: area.x, y: area.y },
      width: area.width,
      height: area.height,
      style: { width: area.width, height: area.height },
      data: { tree: area.tree },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1
    }))
    const nodes: Node[] = layout.nodes.map((node) => ({
      id: node.id,
      type: 'mindNode',
      position: { x: node.x, y: node.y },
      width: node.width,
      height: node.height,
      style: { width: node.width, height: node.height },
      data: {
        record: index.byId.get(node.id)!,
        tree: node.tree,
        depth: node.depth,
        hidden: node.hidden,
        childCount: childrenOf(index, node.id).length
      },
      selectable: false,
      focusable: false
    }))
    return [...areas, ...nodes]
  }, [index, layout])

  const edges = useMemo<Edge[]>(
    () =>
      layout.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        selectable: false,
        focusable: false,
        style: { stroke: `${S.treeColour(edge.tree)}99`, strokeWidth: 1.6 }
      })),
    [layout]
  )

  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>(builtNodes)
  useEffect(() => setFlowNodes(builtNodes), [builtNodes, setFlowNodes])

  const focusFrame = () => frame.current?.focus({ preventScroll: true })

  const centreOn = useCallback(
    (id: string) => {
      const node = placed.get(id)
      if (!node) return false
      const rootId = ancestorsOf(index, id).find((ancestor) => !ancestor.parentId)?.id
      const root = rootId ? placed.get(rootId) : undefined
      const view = focusView(node, root, frame.current?.clientWidth ?? 0, flow.getZoom())
      void flow.setCenter(view.x, view.y, { zoom: view.zoom, duration: 300 })
      return true
    },
    [flow, index, placed]
  )

  // fit the map once per map, unless a node is to be focused
  const fittedMap = useRef<string | null>(null)
  useEffect(() => {
    if (fittedMap.current === mapId || layout.nodes.length === 0) return
    fittedMap.current = mapId
    if (focusRequest) return
    requestAnimationFrame(() => void flow.fitView({ padding: 0.12, maxZoom: 1.1 }))
  }, [flow, focusRequest, layout.nodes.length, mapId])

  // a node to focus (the notice link): select it; once the map has loaded, open its ancestors and centre it
  const pendingFocus = useRef<string | null>(null)
  useEffect(() => {
    if (!focusRequest) return
    pendingFocus.current = focusRequest.nodeId
    setSelectedId(focusRequest.nodeId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.nonce])
  useEffect(() => {
    const wanted = pendingFocus.current
    if (!wanted || !index.byId.has(wanted)) return
    if (!placed.has(wanted)) {
      const ancestors = ancestorsOf(index, wanted).map((node) => node.id)
      if (ancestors.some((id) => !forcedOpen.has(id))) setRevealed(new Set(ancestors))
      return
    }
    pendingFocus.current = null
    requestAnimationFrame(() => centreOn(wanted))
  }, [centreOn, forcedOpen, index, placed])

  // stepping through search hits
  useEffect(() => {
    if (!searchStep || matchList.length === 0) return
    const id = matchList[(searchStep - 1) % matchList.length]
    setSelectedId(id)
    requestAnimationFrame(() => centreOn(id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchStep])

  // forget a selection whose node is gone; a node just added or still to be focused has not arrived yet
  const seenSelected = useRef<string | null>(null)
  useEffect(() => {
    if (!selectedId) return
    if (index.byId.has(selectedId)) seenSelected.current = selectedId
    else if (seenSelected.current === selectedId) setSelectedId(null)
  }, [index, selectedId])

  const newTitle = t('mindMap.editor.newTopic')

  const startEditing = useCallback((id: string | null) => {
    if (!id) return
    setSelectedId(id)
    setEditingId(id)
  }, [])

  const addChild = useCallback(
    async (parentId: string) => {
      if (index.byId.get(parentId)?.kind === 'question') return
      setRevealed((current) => new Set(current).add(parentId))
      startEditing(await addTopic(mapId, parentId, newTitle))
    },
    [index, mapId, newTitle, startEditing]
  )

  const addSibling = useCallback(
    async (id: string) => startEditing(await addSiblingTopic(mapId, id, newTitle)),
    [mapId, newTitle, startEditing]
  )

  const addRoot = useCallback(async () => {
    const roots = rootsOf(index)
    startEditing(await addTopic(mapId, '', newTitle, roots[roots.length - 1]?.id))
  }, [index, mapId, newTitle, startEditing])

  const remove = useCallback(
    (id: string) => {
      const node = index.byId.get(id)
      if (!node) return
      const parentId = parentOf(index, id)
      const run = async () => {
        await deleteNode(mapId, id)
        setSelectedId(parentId || null)
        focusFrame()
      }
      if (childrenOf(index, id).length === 0) {
        void run()
        return
      }
      Modal.confirm({
        title: t('mindMap.editor.deleteConfirmTitle', { title: node.title }),
        content: t('mindMap.editor.deleteConfirmContent'),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { danger: true },
        onOk: run
      })
    },
    [index, mapId, t]
  )

  const toggleFold = useCallback(
    (id: string) => {
      const open = (placed.get(id)?.hidden ?? 0) === 0
      setRevealed((current) => {
        const next = new Set(current)
        if (open) next.delete(id)
        else next.add(id)
        return next
      })
      void setFolded(mapId, id, open)
    },
    [mapId, placed]
  )

  const openQuestion = useCallback(async (node: MindMapNodeRecord, anchor: HTMLElement) => {
    const question = node.questionId ? await db.mind_map_questions.get(node.questionId) : undefined
    if (!question) return
    if (canOpenConversation(question) && openConversation(question)) return
    const box = frame.current?.getBoundingClientRect()
    const at = anchor.getBoundingClientRect()
    setQuestionCard({ x: at.left - (box?.left ?? 0), y: at.bottom - (box?.top ?? 0), question })
  }, [])

  const view = useMemo<MindMapView>(
    () => ({
      selectedId,
      editingId,
      matches,
      dropTargetId,
      showLocks: props.showLocks,
      exporting,
      select: setSelectedId,
      startEdit: (id) => startEditing(id),
      commitTitle: (id, title) => {
        setEditingId(null)
        focusFrame()
        if (title.trim()) void renameNode(mapId, id, title)
      },
      cancelEdit: () => {
        setEditingId(null)
        focusFrame()
      },
      toggleFold,
      openQuestion: (node, anchor) => void openQuestion(node, anchor)
    }),
    [
      dropTargetId,
      editingId,
      exporting,
      mapId,
      matches,
      openQuestion,
      props.showLocks,
      selectedId,
      startEditing,
      toggleFold
    ]
  )

  const moveSelection = (id: string | undefined) => {
    if (!id) return
    setSelectedId(id)
    if (!placed.has(id)) return
    centreIfHidden(id)
  }

  const centreIfHidden = (id: string) => {
    const node = placed.get(id)
    const box = frame.current?.getBoundingClientRect()
    if (!node || !box) return
    const viewport = flow.getViewport()
    const left = node.x * viewport.zoom + viewport.x
    const top = node.y * viewport.zoom + viewport.y
    const outside =
      left < 0 ||
      top < 0 ||
      left + node.width * viewport.zoom > box.width ||
      top + node.height * viewport.zoom > box.height
    if (outside) centreOn(id)
  }

  const visibleChildren = (id: string) => ((placed.get(id)?.hidden ?? 0) > 0 ? [] : childrenOf(index, id))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (editingId || event.nativeEvent.isComposing) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
      event.preventDefault()
      props.onUndo()
      return
    }
    const node = selectedId ? index.byId.get(selectedId) : undefined
    if (!node) {
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const first = rootsOf(index)[0]
        if (first) setSelectedId(first.id)
        else void addRoot()
      }
      return
    }
    const siblings = childrenOf(index, parentOf(index, node.id))
    const at = siblings.findIndex((sibling) => sibling.id === node.id)
    switch (event.key) {
      case 'Enter':
        event.preventDefault()
        void addSibling(node.id)
        break
      case 'Tab':
        event.preventDefault()
        void addChild(node.id)
        break
      case 'F2':
        event.preventDefault()
        startEditing(node.id)
        break
      case 'Delete':
      case 'Backspace':
        event.preventDefault()
        remove(node.id)
        break
      case ' ':
        event.preventDefault()
        if (childrenOf(index, node.id).length) toggleFold(node.id)
        break
      case 'Escape':
        setSelectedId(null)
        break
      case 'ArrowUp':
        event.preventDefault()
        moveSelection(siblings[at - 1]?.id)
        break
      case 'ArrowDown':
        event.preventDefault()
        moveSelection(siblings[at + 1]?.id)
        break
      case 'ArrowLeft':
        event.preventDefault()
        moveSelection(parentOf(index, node.id) || undefined)
        break
      case 'ArrowRight': {
        event.preventDefault()
        if ((placed.get(node.id)?.hidden ?? 0) > 0) toggleFold(node.id)
        else moveSelection(visibleChildren(node.id)[0]?.id)
        break
      }
    }
  }

  // drag a node onto another to re-parent it
  const dropTarget = useCallback(
    (dragged: Node): string | null => {
      for (const hit of flow.getIntersectingNodes(dragged)) {
        if (hit.type !== 'mindNode' || hit.id === dragged.id) continue
        const record = index.byId.get(hit.id)
        if (!record || record.kind === 'question' || isWithin(index, dragged.id, hit.id)) continue
        if (parentOf(index, dragged.id) === hit.id) continue
        return hit.id
      }
      return null
    },
    [flow, index]
  )

  const onNodeDrag: NodeMouseHandler = useCallback(
    (_event, node) => {
      if (node.type === 'mindNode') setDropTargetId(dropTarget(node))
    },
    [dropTarget]
  )

  const onNodeDragStop: NodeMouseHandler = useCallback(
    (_event, node) => {
      const target = node.type === 'mindNode' ? dropTarget(node) : null
      setDropTargetId(null)
      setFlowNodes(builtNodes)
      if (target) {
        setRevealed((current) => new Set(current).add(target))
        void moveNode(mapId, node.id, target)
      }
    },
    [builtNodes, dropTarget, mapId, setFlowNodes]
  )

  const onNodeClick: NodeMouseHandler = useCallback((_event, node) => {
    setMenu(null)
    setQuestionCard(null)
    if (node.type === 'mindNode') setSelectedId(node.id)
    focusFrame()
  }, [])

  const onNodeContextMenu: NodeMouseHandler = useCallback((event, node) => {
    if (node.type !== 'mindNode') return
    event.preventDefault()
    const box = frame.current?.getBoundingClientRect()
    setSelectedId(node.id)
    setQuestionCard(null)
    setMenu({ x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0), nodeId: node.id })
  }, [])

  const menuNode = menu ? index.byId.get(menu.nodeId) : undefined
  const menuProps: MenuProps | null = menuNode
    ? {
        items:
          menuNode.kind === 'question'
            ? [
                { key: 'open', label: t('mindMap.question.open') },
                { key: 'copy', label: t('mindMap.question.copy') },
                { key: 'rename', label: t('mindMap.editor.rename'), extra: 'F2' },
                { type: 'divider' },
                { key: 'delete', label: t('common.delete'), danger: true, extra: 'Delete' }
              ]
            : [
                { key: 'child', label: t('mindMap.editor.addChild'), extra: 'Tab' },
                { key: 'sibling', label: t('mindMap.editor.addSibling'), extra: 'Enter' },
                { key: 'rename', label: t('mindMap.editor.rename'), extra: 'F2' },
                ...(parentOf(index, menuNode.id) ? [{ key: 'root', label: t('mindMap.editor.makeRoot') }] : []),
                { type: 'divider' as const },
                { key: 'delete', label: t('common.delete'), danger: true, extra: 'Delete' }
              ],
        onClick: ({ key }) => {
          const id = menuNode.id
          setMenu(null)
          if (key === 'child') void addChild(id)
          else if (key === 'sibling') void addSibling(id)
          else if (key === 'rename') startEditing(id)
          else if (key === 'root') void moveNode(mapId, id, '')
          else if (key === 'delete') remove(id)
          else if (key === 'open' || key === 'copy') void questionAction(key, menuNode)
        }
      }
    : null

  const questionAction = async (key: 'open' | 'copy', node: MindMapNodeRecord) => {
    const question = node.questionId ? await db.mind_map_questions.get(node.questionId) : undefined
    if (!question) return
    if (key === 'copy') {
      await copyQuestion(question.text)
      return
    }
    if (!openConversation(question)) message.info(t('mindMap.question.cannotOpen'))
  }

  const copyQuestion = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      message.success(t('common.copied'))
    } catch (error) {
      logger.warn('Copying a question failed', error as Error)
      message.error(t('common.copyFailed'))
    }
  }

  useImperativeHandle(
    ref,
    () => ({
      fitView: () => void flow.fitView({ padding: 0.12, maxZoom: 1.1, duration: 250 }),
      addRoot: () => void addRoot(),
      exportPng: async () => {
        const viewportElement = frame.current?.querySelector<HTMLElement>('.react-flow__viewport')
        if (!viewportElement || layout.nodes.length === 0) return null
        setExporting(true)
        try {
          // let xyflow render the nodes outside the view too
          await nextFrame()
          await nextFrame()
          const background = getComputedStyle(frame.current!).backgroundColor || '#ffffff'
          const opaque = /rgba\(.*,\s*0\)$/.test(background) || background === 'transparent' ? '#ffffff' : background
          return await renderMindMapPng(viewportElement, flow.getNodes(), opaque)
        } finally {
          setExporting(false)
        }
      }
    }),
    [addRoot, flow, layout.nodes.length]
  )

  return (
    <MindMapViewContext value={view}>
      <S.CanvasFrame
        ref={frame}
        tabIndex={0}
        onKeyDown={onKeyDown}
        data-testid="mindmap-canvas"
        aria-label={t('mindMap.editor.canvasLabel')}>
        <ReactFlow
          nodes={flowNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={onNodeClick}
          onNodeDrag={onNodeDrag}
          onNodeDragStop={onNodeDragStop}
          onNodeContextMenu={onNodeContextMenu}
          onPaneClick={() => {
            setSelectedId(null)
            setMenu(null)
            setQuestionCard(null)
            focusFrame()
          }}
          nodesConnectable={false}
          elementsSelectable={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          onlyRenderVisibleElements={!exporting}
          minZoom={0.1}
          maxZoom={2}
          noDragClassName="nodrag"
          noPanClassName="nopan"
          proOptions={{ hideAttribution: true }}>
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        </ReactFlow>
        {menu && menuProps ? (
          <Dropdown open menu={menuProps} onOpenChange={(open) => !open && setMenu(null)} trigger={['contextMenu']}>
            <S.ContextAnchor style={{ left: menu.x, top: menu.y }} />
          </Dropdown>
        ) : null}
        {questionCard ? (
          <Popover
            open
            placement="bottomLeft"
            onOpenChange={(open) => !open && setQuestionCard(null)}
            trigger={['click']}
            content={
              <S.QuestionCard>
                <QuestionDetails question={questionCard.question} />
                <small>{t('mindMap.question.cannotOpen')}</small>
                <div>
                  <Button size="small" onClick={() => void copyQuestion(questionCard.question.text)}>
                    {t('mindMap.question.copy')}
                  </Button>
                </div>
              </S.QuestionCard>
            }>
            <S.ContextAnchor style={{ left: questionCard.x, top: questionCard.y }} />
          </Popover>
        ) : null}
      </S.CanvasFrame>
    </MindMapViewContext>
  )
})

export default MindMapCanvas
