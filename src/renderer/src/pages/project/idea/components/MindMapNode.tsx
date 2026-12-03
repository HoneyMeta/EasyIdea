/**
 * Mind Map Node Components - 思维导图节点组件
 */
import {
  ArrowSquareOut,
  Eye,
  FileText,
  PencilSimple,
  Plus,
  Sparkle,
  SpinnerGap,
  Star,
  Trash
} from '@phosphor-icons/react'
import { Handle, type NodeProps, NodeToolbar, Position, useUpdateNodeInternals } from '@xyflow/react'
import { Tooltip } from 'antd'
import MarkdownIt from 'markdown-it'
import type { FC, MouseEvent, PointerEvent, ReactNode, WheelEvent } from 'react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { renderMarkdownWithKatex } from '../../shared/renderMarkdownWithKatex'
import type { IdeaNodeBlock, IdeaNodeViewMode, IdeaRelatedPaper } from '../types/ideaBlocks'
import { buildIdeaBlockHandleId, normalizeIdeaBlocks, summarizeIdeaBlockText } from '../utils/ideaBlocks'
import { normalizeIdeaText } from '../utils/normalizeIdeaText'

const md = new MarkdownIt({
  html: true,
  breaks: true,
  linkify: true
})

export interface MindMapNodeData extends Record<string, unknown> {
  label: string
  description?: string
  blocks?: IdeaNodeBlock[]
  viewMode?: IdeaNodeViewMode
  aiExplanation?: string
  relatedPapers?: Array<string | IdeaRelatedPaper>
  activeBlockId?: string
  activeBlockIds?: string[]
  activeTargetKind?: 'node' | 'block'
  isSelected?: boolean
  hasAnnotation?: boolean
  annotation?: string
  isGenerating?: boolean
  streamingText?: string
  originalLabel?: string // For rollback
  originalDescription?: string // For rollback
  isMainBranch?: boolean
}

export type { IdeaNodeBlock, IdeaNodeViewMode, IdeaRelatedPaper }

// Node context for callbacks
interface NodeContextType {
  onDeleteNode?: (nodeId: string) => void
  onEditNode?: (nodeId: string) => void
  onAddChild?: (nodeId: string, sourceHandle?: string) => void
  onRollback?: (nodeId: string) => void
  onSetMainBranch?: (nodeId: string) => void
  onAnnotate?: (nodeId: string) => void
  onViewDetail?: (nodeId: string) => void
  onToggleNodeViewMode?: (nodeId: string) => void
  onSelectBlock?: (nodeId: string, blockId: string, options?: { additive?: boolean }) => void
  onAddBlock?: (nodeId: string, parentBlockId?: string) => void
  onEditBlock?: (nodeId: string, blockId: string) => void
  onDeleteBlock?: (nodeId: string, blockId: string) => void
  onSplitBlock?: (nodeId: string, blockId: string) => void
  onMoveBlock?: (nodeId: string, blockId: string, position: { x: number; y: number }) => void
  onPreviewMarkdown?: (nodeId: string, blockId?: string) => void
  onExportMarkdown?: (nodeId: string, blockId?: string) => void
  isLocked?: boolean
  disableSingleNodeActions?: boolean
}

let nodeContext: NodeContextType = {}

export function setNodeContext(ctx: NodeContextType) {
  nodeContext = ctx
}

const DETAIL_BLOCK_WIDTH = 240
const DETAIL_BLOCK_HEIGHT = 128
const DETAIL_BLOCK_GAP_X = 34
const DETAIL_BLOCK_GAP_Y = 34
const DETAIL_GRAPH_COLUMNS = 4
const DETAIL_GRAPH_PADDING_X = 38
const DETAIL_GRAPH_MIN_Y = 52
const DETAIL_GRAPH_PADDING_TOP = 96
const DETAIL_PRIMARY_WIDTH = 520

export const IDEA_NODE_TARGET_HANDLE_ID = 'idea-node-target'
export const IDEA_NODE_SOURCE_HANDLE_ID = 'idea-node-source'

// Markdown content renderer
function MarkdownContent({ content, className = '' }: { content: string; className?: string }) {
  const normalizedContent = useMemo(() => normalizeIdeaText(content), [content])
  const html = useMemo(() => renderMarkdownWithKatex(md, normalizedContent), [normalizedContent])
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
}

function NodeAction(props: {
  title: string
  disabled?: boolean
  danger?: boolean
  highlight?: boolean
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  const { title, disabled, danger, highlight, onClick, children } = props

  return (
    <Tooltip title={title} mouseEnterDelay={0.15}>
      <span>
        <ActionButton type="button" disabled={disabled} $danger={danger} $highlight={highlight} onClick={onClick}>
          {children}
        </ActionButton>
      </span>
    </Tooltip>
  )
}

function NodeActionGlyph({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ActionGlyph>
      {children}
      <ActionGlyphBadge>{label}</ActionGlyphBadge>
    </ActionGlyph>
  )
}

function stopNodeEvent(event: MouseEvent<HTMLElement>) {
  event.stopPropagation()
  clearTextSelection()
}

function clearTextSelection() {
  window.getSelection?.()?.removeAllRanges()
}

function handleScrollableWheel(event: WheelEvent<HTMLElement>) {
  const element = event.currentTarget
  if (element.scrollHeight <= element.clientHeight) return
  const canScrollUp = element.scrollTop > 0
  const canScrollDown = element.scrollTop + element.clientHeight < element.scrollHeight - 1
  if ((event.deltaY < 0 && canScrollUp) || (event.deltaY > 0 && canScrollDown)) {
    event.stopPropagation()
  }
}

function getDefaultBlockPosition(index: number): { x: number; y: number } {
  const column = index % DETAIL_GRAPH_COLUMNS
  const row = Math.floor(index / DETAIL_GRAPH_COLUMNS)
  return {
    x: DETAIL_GRAPH_PADDING_X + column * (DETAIL_BLOCK_WIDTH + DETAIL_BLOCK_GAP_X),
    y: DETAIL_GRAPH_PADDING_TOP + row * (DETAIL_BLOCK_HEIGHT + DETAIL_BLOCK_GAP_Y)
  }
}

function getBlockPosition(block: IdeaNodeBlock, index: number): { x: number; y: number } {
  const x = Number(block.position?.x)
  const y = Number(block.position?.y)
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
  return getDefaultBlockPosition(index)
}

function getDetailGraphSize(blocks: IdeaNodeBlock[]): { width: number; height: number } {
  const positions = blocks.map(getBlockPosition)
  const maxX = positions.reduce((max, position) => Math.max(max, position.x + DETAIL_BLOCK_WIDTH), 0)
  const maxY = positions.reduce((max, position) => Math.max(max, position.y + DETAIL_BLOCK_HEIGHT), 0)
  return {
    width: Math.max(1120, maxX + DETAIL_GRAPH_PADDING_X),
    height: Math.max(360, maxY + 44)
  }
}

const BlockChildrenPreview: FC<{ block: IdeaNodeBlock }> = ({ block }) => {
  const { t } = useTranslation()
  if (!block.children?.length) return null
  return (
    <BlockChildList>
      {block.children.slice(0, 4).map((child) => (
        <BlockChildItem key={child.id} $color={child.color || block.color || '#64748b'}>
          <span>{child.title}</span>
          {(child.summary || child.detail) && (
            <small>{child.summary || summarizeIdeaBlockText(child.detail, 64)}</small>
          )}
        </BlockChildItem>
      ))}
      {block.children.length > 4 && (
        <BlockChildMore>{t('idea.node.moreChildBlocks', { count: block.children.length - 4 })}</BlockChildMore>
      )}
    </BlockChildList>
  )
}

const BlockNodeTile: FC<{
  nodeId: string
  block: IdeaNodeBlock
  selected?: boolean
  compact?: boolean
  dragging?: boolean
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void
  onPointerMove?: (event: PointerEvent<HTMLDivElement>) => void
  onPointerUp?: (event: PointerEvent<HTMLDivElement>) => void
  onSelect: (blockId: string, event: MouseEvent<HTMLDivElement>) => void
}> = memo(({ nodeId, block, selected, compact, dragging, onPointerDown, onPointerMove, onPointerUp, onSelect }) => {
  const { t } = useTranslation()
  const color = block.color || '#64748b'
  const isSynthetic = !!block.synthetic
  // Show the block's real content on the tile (CSS line-clamped to 3 lines). AI-generated
  // blocks (科研Claw 一秒灵感) inconsistently put the content in `detail` OR `summary`, so
  // pick whichever carries more text. And when that text just repeats the block title
  // (placeholder/label-only blocks), hide it so the tile isn't a redundant title echo.
  const blockTitle = (block.title || '').trim()
  const detailText = summarizeIdeaBlockText(block.detail, 200)
  const summaryText = summarizeIdeaBlockText(block.summary, 200)
  const richestText = detailText.length >= summaryText.length ? detailText : summaryText
  const detail = richestText.trim() && richestText.trim() !== blockTitle ? richestText : ''

  return (
    <BlockTile
      $color={color}
      $selected={selected}
      $compact={compact}
      $dragging={dragging}
      className="nodrag nopan"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={(event) => {
        stopNodeEvent(event)
        onSelect(block.id, event)
      }}>
      {!isSynthetic && (
        <>
          <Handle
            id={buildIdeaBlockHandleId(block.id, 'target')}
            type="target"
            position={Position.Left}
            className="nodrag nopan"
            onPointerDown={clearTextSelection}
            style={{ background: color, borderColor: '#ffffff', width: 10, height: 10 }}
          />
          <Handle
            id={buildIdeaBlockHandleId(block.id, 'source')}
            type="source"
            position={Position.Right}
            className="nodrag nopan"
            onPointerDown={clearTextSelection}
            style={{ background: color, borderColor: '#ffffff', width: 10, height: 10 }}
          />
        </>
      )}
      <BlockTileHeader>
        <BlockColorDot $color={color} />
        <BlockTileTitle>{block.title}</BlockTileTitle>
        {!nodeContext.isLocked && !isSynthetic && (
          <BlockActions>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.viewBlockDetail')}
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onSelectBlock?.(nodeId, block.id)
              }}>
              <Eye size={12} />
            </BlockAction>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.addExternalChild')}
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onAddChild?.(nodeId, buildIdeaBlockHandleId(block.id, 'source'))
              }}>
              <Plus size={12} />
            </BlockAction>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.editBlock')}
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onEditBlock?.(nodeId, block.id)
              }}>
              <PencilSimple size={12} />
            </BlockAction>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.readMarkdown')}
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onPreviewMarkdown?.(nodeId, block.id)
              }}>
              <FileText size={12} />
            </BlockAction>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.deleteInternalChild')}
              $danger
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onDeleteBlock?.(nodeId, block.id)
              }}>
              <Trash size={12} />
            </BlockAction>
            <BlockAction
              type="button"
              className="nodrag nopan"
              title={t('idea.node.splitIntoChild')}
              onClick={(event) => {
                stopNodeEvent(event)
                nodeContext.onSplitBlock?.(nodeId, block.id)
              }}>
              {t('idea.node.splitGlyph')}
            </BlockAction>
          </BlockActions>
        )}
      </BlockTileHeader>
      {detail && <BlockTileSummary>{detail}</BlockTileSummary>}
      {!block.collapsed && <BlockChildrenPreview block={block} />}
    </BlockTile>
  )
})
BlockNodeTile.displayName = 'BlockNodeTile'

const DetailTreeConnectors: FC<{
  blocks: IdeaNodeBlock[]
  width: number
  height: number
}> = memo(({ blocks, width, height }) => {
  const startX = width / 2
  const startY = 0

  return (
    <FanoutSvg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
      {blocks.map((block, index) => {
        const position = getBlockPosition(block, index)
        const targetX = position.x + DETAIL_BLOCK_WIDTH / 2
        const targetY = position.y
        const controlOffset = (targetX - startX) * 0.28
        return (
          <path
            key={block.id}
            d={`M ${startX} ${startY} C ${startX + controlOffset} ${startY + 32}, ${targetX - controlOffset * 0.35} ${targetY - 30}, ${targetX} ${targetY}`}
            style={{ animationDelay: `${index * 0.03}s` }}
          />
        )
      })}
    </FanoutSvg>
  )
})
DetailTreeConnectors.displayName = 'DetailTreeConnectors'

// Regular mind map node
export const MindMapNode: FC<NodeProps> = ({ id, data, selected }) => {
  const { t } = useTranslation()
  const nodeData = data as MindMapNodeData
  const [showActions, setShowActions] = useState(false)
  const [draggingBlockId, setDraggingBlockId] = useState<string | null>(null)
  const hideActionsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const blockDragRef = useRef<{
    blockId: string
    pointerId: number
    originX: number
    originY: number
    startX: number
    startY: number
  } | null>(null)
  const updateNodeInternals = useUpdateNodeInternals()
  const isLocked = nodeContext.isLocked
  const disableSingleNodeActions = !!nodeContext.disableSingleNodeActions
  const hasChanges = nodeData.originalLabel !== undefined || nodeData.originalDescription !== undefined
  const normalizedAnnotation = normalizeIdeaText(nodeData.annotation)
  const hasAnnotation = !!normalizedAnnotation.trim()
  const viewMode = nodeData.viewMode || 'detail'
  const blocks = useMemo(() => normalizeIdeaBlocks(nodeData.blocks) || [], [nodeData.blocks])
  const activeBlockId = typeof nodeData.activeBlockId === 'string' ? nodeData.activeBlockId : undefined
  const activeBlockIds = useMemo(() => {
    if (Array.isArray(nodeData.activeBlockIds)) {
      return nodeData.activeBlockIds.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      )
    }
    return activeBlockId ? [activeBlockId] : []
  }, [activeBlockId, nodeData.activeBlockIds])
  const activeBlockIdSet = useMemo(() => new Set(activeBlockIds), [activeBlockIds])
  const detailGraphSize = useMemo(() => getDetailGraphSize(blocks), [blocks])

  useEffect(() => {
    updateNodeInternals(id)
  }, [blocks.length, id, updateNodeInternals, viewMode, activeBlockId])

  const handleSelectBlock = (blockId: string, event: MouseEvent<HTMLDivElement>) => {
    nodeContext.onSelectBlock?.(id, blockId, { additive: event.ctrlKey || event.metaKey })
  }

  const handleBlockPointerDown = (block: IdeaNodeBlock, index: number) => (event: PointerEvent<HTMLDivElement>) => {
    if (isLocked || block.synthetic || event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, .react-flow__handle')) return
    if (event.ctrlKey || event.metaKey) {
      stopNodeEvent(event)
      return
    }
    stopNodeEvent(event)
    const position = getBlockPosition(block, index)
    blockDragRef.current = {
      blockId: block.id,
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      startX: position.x,
      startY: position.y
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraggingBlockId(block.id)
    nodeContext.onSelectBlock?.(id, block.id)
  }

  const handleBlockPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = blockDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    stopNodeEvent(event)
    const maxX = Math.max(DETAIL_GRAPH_PADDING_X, detailGraphSize.width - DETAIL_BLOCK_WIDTH - DETAIL_GRAPH_PADDING_X)
    const maxY = Math.max(DETAIL_GRAPH_MIN_Y, detailGraphSize.height - DETAIL_BLOCK_HEIGHT - 24)
    const nextPosition = {
      x: Math.max(DETAIL_GRAPH_PADDING_X, Math.min(maxX, drag.startX + event.clientX - drag.originX)),
      y: Math.max(DETAIL_GRAPH_MIN_Y, Math.min(maxY, drag.startY + event.clientY - drag.originY))
    }
    nodeContext.onMoveBlock?.(id, drag.blockId, nextPosition)
  }

  const handleBlockPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const drag = blockDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    stopNodeEvent(event)
    blockDragRef.current = null
    setDraggingBlockId(null)
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* pointer capture may already be released */
    }
  }

  const revealActions = () => {
    if (hideActionsTimerRef.current) {
      clearTimeout(hideActionsTimerRef.current)
      hideActionsTimerRef.current = null
    }
    if (!isLocked) setShowActions(true)
  }

  const scheduleHideActions = () => {
    if (hideActionsTimerRef.current) clearTimeout(hideActionsTimerRef.current)
    hideActionsTimerRef.current = setTimeout(() => {
      setShowActions(false)
      hideActionsTimerRef.current = null
    }, 260)
  }

  useEffect(
    () => () => {
      if (hideActionsTimerRef.current) clearTimeout(hideActionsTimerRef.current)
    },
    []
  )

  const renderPrimaryCard = () => (
    <CompoundPrimaryCard $selected={selected}>
      <CompoundPrimaryHeader>
        <CompoundPrimaryTitle>
          <MarkdownContent content={nodeData.label} />
        </CompoundPrimaryTitle>
        <CompoundPrimaryActions className="nodrag nopan">
          <ModeSegment aria-label={t('idea.node.displayMode')}>
            <ModeSegmentButton
              type="button"
              $active={viewMode === 'detail'}
              onClick={(event) => {
                stopNodeEvent(event)
                if (viewMode !== 'detail') nodeContext.onToggleNodeViewMode?.(id)
              }}>
              {t('idea.node.modeDetail')}
            </ModeSegmentButton>
            <ModeSegmentButton
              type="button"
              $active={viewMode === 'summary'}
              onClick={(event) => {
                stopNodeEvent(event)
                if (viewMode !== 'summary') nodeContext.onToggleNodeViewMode?.(id)
              }}>
              {t('idea.node.modeSummary')}
            </ModeSegmentButton>
          </ModeSegment>
          <NodeAction
            onClick={(e) => {
              e.stopPropagation()
              nodeContext.onViewDetail?.(id)
            }}
            title={t('idea.node.viewDetail')}>
            <Eye size={14} />
          </NodeAction>
        </CompoundPrimaryActions>
      </CompoundPrimaryHeader>
      {nodeData.description && (
        <CompoundPrimaryDesc>
          <MarkdownContent content={nodeData.description} />
        </CompoundPrimaryDesc>
      )}
    </CompoundPrimaryCard>
  )

  return (
    <NodeWrapper
      className="idea-node-card"
      $selected={selected}
      $generating={nodeData.isGenerating}
      $mainBranch={nodeData.isMainBranch}
      $hasBlocks={blocks.length > 0}
      $viewMode={viewMode}
      onMouseEnter={revealActions}
      onMouseLeave={scheduleHideActions}>
      <Handle
        id={IDEA_NODE_TARGET_HANDLE_ID}
        type="target"
        position={Position.Top}
        className="nodrag nopan"
        onPointerDown={clearTextSelection}
        style={{ width: 9, height: 9 }}
      />

      {(showActions || selected) && !isLocked && (
        <NodeToolbar isVisible position={Position.Top} offset={12} className="nodrag nopan">
          <ActionBar onMouseEnter={revealActions} onMouseLeave={scheduleHideActions}>
            <NodeAction
              onClick={(e) => {
                stopNodeEvent(e)
                nodeContext.onAddChild?.(id)
              }}
              title={t('idea.node.addExternalChild')}>
              {blocks.length > 0 ? (
                <NodeActionGlyph label={t('idea.node.externalGlyph')}>
                  <Plus size={14} />
                </NodeActionGlyph>
              ) : (
                <Plus size={14} />
              )}
            </NodeAction>
            {blocks.length > 0 && (
              <NodeAction
                onClick={(e) => {
                  stopNodeEvent(e)
                  nodeContext.onAddBlock?.(id)
                }}
                title={t('idea.node.addInternalChild')}>
                <NodeActionGlyph label={t('idea.node.internalGlyph')}>
                  <Plus size={14} />
                </NodeActionGlyph>
              </NodeAction>
            )}
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onEditNode?.(id)
              }}
              disabled={disableSingleNodeActions}
              title={disableSingleNodeActions ? t('idea.node.editNodeDisabled') : t('idea.node.editNode')}>
              <PencilSimple size={14} />
            </NodeAction>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onAnnotate?.(id)
              }}
              disabled={disableSingleNodeActions}
              title={disableSingleNodeActions ? t('idea.node.annotateDisabled') : t('idea.node.annotate')}
              highlight={hasAnnotation}>
              <FileText size={14} />
            </NodeAction>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onViewDetail?.(id)
              }}
              title={t('idea.node.viewDetail')}>
              <Eye size={14} />
            </NodeAction>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onPreviewMarkdown?.(id)
              }}
              title={t('idea.node.readMarkdown')}>
              <ArrowSquareOut size={14} />
            </NodeAction>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onSetMainBranch?.(id)
              }}
              disabled={disableSingleNodeActions}
              title={disableSingleNodeActions ? t('idea.node.setMainBranchDisabled') : t('idea.node.setMainBranch')}
              highlight={nodeData.isMainBranch}>
              <Star size={14} />
            </NodeAction>
            {hasChanges && (
              <NodeAction
                onClick={(e) => {
                  e.stopPropagation()
                  nodeContext.onRollback?.(id)
                }}
                title={t('idea.node.rollback')}>
                ↩
              </NodeAction>
            )}
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onDeleteNode?.(id)
              }}
              title={t('idea.node.deleteNode')}
              danger>
              <Trash size={14} />
            </NodeAction>
          </ActionBar>
        </NodeToolbar>
      )}

      {blocks.length > 0 ? (
        <CompoundNodeCanvas $mode={viewMode}>
          {renderPrimaryCard()}
          {viewMode === 'detail' ? (
            <CompoundDetailGraph style={{ width: detailGraphSize.width, height: detailGraphSize.height }}>
              <DetailTreeConnectors blocks={blocks} width={detailGraphSize.width} height={detailGraphSize.height} />
              <BlockGraphDeck>
                {blocks.map((block, index) => (
                  <BlockGraphItem
                    key={block.id}
                    style={{
                      left: getBlockPosition(block, index).x,
                      top: getBlockPosition(block, index).y
                    }}>
                    <BlockNodeTile
                      nodeId={id}
                      block={block}
                      selected={activeBlockIdSet.has(block.id)}
                      dragging={draggingBlockId === block.id}
                      onPointerDown={handleBlockPointerDown(block, index)}
                      onPointerMove={handleBlockPointerMove}
                      onPointerUp={handleBlockPointerUp}
                      onSelect={handleSelectBlock}
                    />
                  </BlockGraphItem>
                ))}
              </BlockGraphDeck>
            </CompoundDetailGraph>
          ) : (
            <CompoundSummaryShell $selected={selected}>
              <CompoundShellHeader>
                <CompoundShellTitle>
                  <CompoundShellIcon>
                    <Sparkle size={13} weight="fill" />
                  </CompoundShellIcon>
                  <span>{t('idea.node.compoundSummary')}</span>
                </CompoundShellTitle>
                <CompoundShellMeta>
                  <CompoundColorRail aria-hidden>
                    {blocks.slice(0, 6).map((block) => (
                      <CompoundColorChip key={block.id} $color={block.color || '#64748b'} title={block.title} />
                    ))}
                  </CompoundColorRail>
                  <CompoundShellMetaPill>
                    {t('idea.node.internalBlockCount', { count: blocks.length })}
                  </CompoundShellMetaPill>
                </CompoundShellMeta>
              </CompoundShellHeader>
              <BlockNodeTileGrid>
                {blocks.map((block) => (
                  <BlockNodeTile
                    key={block.id}
                    nodeId={id}
                    block={block}
                    selected={activeBlockIdSet.has(block.id)}
                    compact
                    onSelect={handleSelectBlock}
                  />
                ))}
              </BlockNodeTileGrid>
            </CompoundSummaryShell>
          )}
          {nodeData.streamingText && (
            <StreamingText>
              <SpinnerGap size={10} className="spin" />
              {nodeData.streamingText}
            </StreamingText>
          )}
        </CompoundNodeCanvas>
      ) : (
        <NodeContent>
          <NodeMain>
            <NodeHeaderLine>
              <NodeLabel>
                <MarkdownContent content={nodeData.label} />
              </NodeLabel>
            </NodeHeaderLine>
            {nodeData.description && (
              <NodeDesc onWheelCapture={handleScrollableWheel}>
                <MarkdownContent content={nodeData.description} />
              </NodeDesc>
            )}
            {nodeData.streamingText && (
              <StreamingText>
                <SpinnerGap size={10} className="spin" />
                {nodeData.streamingText}
              </StreamingText>
            )}
          </NodeMain>

          <NodeIcons>
            {nodeData.relatedPapers && nodeData.relatedPapers.length > 0 && (
              <ArrowSquareOut size={12} color="#3b82f6" />
            )}
            {nodeData.isGenerating && <SpinnerGap size={12} className="spin" />}
          </NodeIcons>
        </NodeContent>
      )}

      {nodeData.relatedPapers && nodeData.relatedPapers.length > 0 && (
        <PapersCount
          onClick={(e) => {
            e.stopPropagation()
            nodeContext.onViewDetail?.(id)
          }}>
          <ArrowSquareOut size={10} />
          <span>{t('idea.node.relatedPapersCount', { count: nodeData.relatedPapers.length })}</span>
        </PapersCount>
      )}

      {hasAnnotation && (
        <AnnotationBlock
          onClick={(e) => {
            e.stopPropagation()
            nodeContext.onAnnotate?.(id)
          }}>
          <FileText size={10} />
          <span>
            {normalizedAnnotation.length > 30 ? normalizedAnnotation.slice(0, 30) + '...' : normalizedAnnotation}
          </span>
        </AnnotationBlock>
      )}

      <Handle
        id={IDEA_NODE_SOURCE_HANDLE_ID}
        type="source"
        position={Position.Bottom}
        className="nodrag nopan"
        onPointerDown={clearTextSelection}
        style={{ width: 9, height: 9 }}
      />
    </NodeWrapper>
  )
}

// Root node with special styling
export const RootNode: FC<NodeProps> = ({ id, data, selected }) => {
  const { t } = useTranslation()
  const nodeData = data as MindMapNodeData
  const [showActions, setShowActions] = useState(false)
  const hideActionsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isLocked = nodeContext.isLocked
  const disableSingleNodeActions = !!nodeContext.disableSingleNodeActions

  const revealActions = () => {
    if (hideActionsTimerRef.current) {
      clearTimeout(hideActionsTimerRef.current)
      hideActionsTimerRef.current = null
    }
    if (!isLocked) setShowActions(true)
  }

  const scheduleHideActions = () => {
    if (hideActionsTimerRef.current) clearTimeout(hideActionsTimerRef.current)
    hideActionsTimerRef.current = setTimeout(() => {
      setShowActions(false)
      hideActionsTimerRef.current = null
    }, 260)
  }

  useEffect(
    () => () => {
      if (hideActionsTimerRef.current) clearTimeout(hideActionsTimerRef.current)
    },
    []
  )

  return (
    <RootWrapper
      className="idea-node-card"
      $selected={selected}
      $generating={nodeData.isGenerating}
      onMouseEnter={revealActions}
      onMouseLeave={scheduleHideActions}>
      {(showActions || selected) && !isLocked && (
        <NodeToolbar isVisible position={Position.Top} offset={12} className="nodrag nopan">
          <ActionBar onMouseEnter={revealActions} onMouseLeave={scheduleHideActions}>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onAddChild?.(id)
              }}
              title={t('idea.node.addChild')}>
              <Plus size={14} />
            </NodeAction>
            <NodeAction
              onClick={(e) => {
                e.stopPropagation()
                nodeContext.onEditNode?.(id)
              }}
              disabled={disableSingleNodeActions}
              title={disableSingleNodeActions ? t('idea.node.editNodeDisabled') : t('idea.node.editNode')}>
              <PencilSimple size={14} />
            </NodeAction>
          </ActionBar>
        </NodeToolbar>
      )}

      <RootContent>
        <Sparkle size={16} />
        <RootLabel>
          <MarkdownContent content={nodeData.label} />
        </RootLabel>
        {nodeData.isGenerating && <SpinnerGap size={14} className="spin" />}
      </RootContent>

      {nodeData.description && (
        <RootDesc>
          <MarkdownContent content={nodeData.description} />
        </RootDesc>
      )}

      {nodeData.streamingText && (
        <StreamingText>
          <SpinnerGap size={10} className="spin" />
          {nodeData.streamingText}
        </StreamingText>
      )}

      <Handle
        id={IDEA_NODE_SOURCE_HANDLE_ID}
        type="source"
        position={Position.Bottom}
        className="nodrag nopan"
        onPointerDown={clearTextSelection}
        style={{ width: 12, height: 12 }}
      />
    </RootWrapper>
  )
}

export const nodeTypes = {
  mindMapNode: MindMapNode,
  rootNode: RootNode
}

// Styled components
const NodeWrapper = styled.div<{
  $selected?: boolean
  $generating?: boolean
  $mainBranch?: boolean
  $hasBlocks?: boolean
  $viewMode?: IdeaNodeViewMode
}>`
  position: relative;
  padding: ${({ $hasBlocks, $viewMode }) =>
    $hasBlocks ? ($viewMode === 'detail' ? '18px 20px' : '16px') : '12px 14px'};
  border-radius: ${({ $hasBlocks, $viewMode }) => ($hasBlocks ? ($viewMode === 'detail' ? '18px' : '8px') : '8px')};
  border-width: ${({ $hasBlocks, $viewMode }) => ($hasBlocks && $viewMode === 'detail' ? '2px' : '1.5px')};
  border-style: ${({ $hasBlocks, $viewMode }) => ($hasBlocks && $viewMode === 'detail' ? 'dashed' : 'solid')};
  border-color: ${({ $selected, $mainBranch }) =>
    $selected ? '#2563eb' : $mainBranch ? '#f59e0b' : 'rgba(148, 163, 184, 0.34)'};
  outline: ${({ $selected }) => ($selected ? '4px solid rgba(37, 99, 235, 0.24)' : '0 solid transparent')};
  outline-offset: 4px;
  background:
    ${({ $hasBlocks, $viewMode }) =>
      $hasBlocks && $viewMode === 'detail'
        ? 'rgba(255, 255, 255, 0.48)'
        : 'linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(248, 250, 252, 0.94))'},
    var(--color-background);
  color: var(--color-text);
  width: ${({ $hasBlocks, $viewMode }) => ($hasBlocks ? ($viewMode === 'detail' ? '1120px' : '680px') : 'auto')};
  min-width: ${({ $hasBlocks, $viewMode }) => ($hasBlocks ? ($viewMode === 'detail' ? '980px' : '560px') : '230px')};
  max-width: ${({ $hasBlocks, $viewMode }) => ($hasBlocks ? ($viewMode === 'detail' ? '1240px' : '760px') : '430px')};
  user-select: none;
  box-shadow: ${({ $selected, $mainBranch }) =>
    $selected
      ? '0 0 0 1px rgba(37, 99, 235, 0.68), 0 0 0 8px rgba(37, 99, 235, 0.12), 0 20px 46px rgba(37, 99, 235, 0.24)'
      : $mainBranch
        ? '0 4px 18px rgba(245, 158, 11, 0.24)'
        : '0 14px 34px rgba(15, 23, 42, 0.08)'};
  transition: all 0.2s;
  ${({ $generating }) => $generating && 'animation: pulse 1.5s ease-in-out infinite;'}

  &:hover {
    box-shadow: ${({ $selected, $mainBranch }) =>
      $selected
        ? '0 0 0 1px rgba(37, 99, 235, 0.72), 0 0 0 9px rgba(37, 99, 235, 0.14), 0 24px 52px rgba(37, 99, 235, 0.28)'
        : $mainBranch
          ? '0 8px 24px rgba(245, 158, 11, 0.26)'
          : '0 16px 34px rgba(15, 23, 42, 0.12)'};
  }

  body[theme-mode='dark'] & {
    border-color: ${({ $selected, $mainBranch, $hasBlocks, $viewMode }) =>
      $selected
        ? 'rgba(96, 165, 250, 0.9)'
        : $mainBranch
          ? 'rgba(245, 158, 11, 0.72)'
          : $hasBlocks && $viewMode === 'summary'
            ? 'rgba(74, 222, 128, 0.2)'
            : 'rgba(148, 163, 184, 0.22)'};
    background:
      ${({ $hasBlocks, $viewMode }) =>
        $hasBlocks && $viewMode === 'detail'
          ? 'rgba(15, 23, 42, 0.42)'
          : $hasBlocks && $viewMode === 'summary'
            ? 'linear-gradient(180deg, rgba(15, 23, 42, 0.94), rgba(17, 24, 39, 0.9))'
            : 'linear-gradient(180deg, rgba(15, 23, 42, 0.96), rgba(17, 24, 39, 0.92))'},
      var(--color-background);
    box-shadow: ${({ $selected, $mainBranch }) =>
      $selected
        ? '0 0 0 1px rgba(96, 165, 250, 0.62), 0 0 0 8px rgba(59, 130, 246, 0.2), 0 20px 46px rgba(0, 0, 0, 0.42)'
        : $mainBranch
          ? '0 12px 30px rgba(0, 0, 0, 0.32), 0 0 0 1px rgba(245, 158, 11, 0.16)'
          : '0 16px 36px rgba(0, 0, 0, 0.32)'};
  }

  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.7; }
  }

  .spin { animation: spin 1s linear infinite; }

  @keyframes spin {
    from { transform: rotate(0deg); }
    to { transform: rotate(360deg); }
  }
`

const RootWrapper = styled(NodeWrapper)`
  padding: 12px 20px; border-radius: 12px; min-width: 180px; max-width: 320px; width: auto;
  text-align: center;
  border-color: ${({ $selected }) => ($selected ? '#2563eb' : 'var(--color-primary)')};
  background: var(--color-background);

  body[theme-mode='dark'] & {
    border-color: ${({ $selected }) => ($selected ? 'rgba(96, 165, 250, 0.9)' : 'var(--color-primary)')};
  }
`

const ActionBar = styled.div`
  display: flex; align-items: center; gap: 6px; padding: 6px 8px; background: var(--color-background);
  border: 1px solid var(--color-border); border-radius: 9px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.14);
  z-index: 10; user-select: none;

  body[theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.24);
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.96), rgba(2, 6, 23, 0.92)), var(--color-background);
    box-shadow: 0 16px 32px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
`

const ModeSegment = styled.div`
  display: inline-flex; align-items: center; gap: 2px; padding: 2px; border-radius: 8px;
  background: var(--color-background-soft); border: 1px solid rgba(148, 163, 184, 0.24);
`

const ModeSegmentButton = styled.button<{ $active?: boolean }>`
  height: 26px; padding: 0 9px; border: none; border-radius: 6px;
  background: ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
  color: ${({ $active }) => ($active ? '#ffffff' : 'var(--color-text-2)')};
  font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap;

  &:hover {
    color: ${({ $active }) => ($active ? '#ffffff' : 'var(--color-primary)')};
    background: ${({ $active }) => ($active ? 'var(--color-primary)' : 'rgba(37, 99, 235, 0.08)')};
  }
`

const ActionButton = styled.button<{ $danger?: boolean; $highlight?: boolean }>`
  position: relative; display: flex; align-items: center; justify-content: center; width: 30px; height: 30px;
  border: none; border-radius: 8px;
  background: ${({ $highlight }) => ($highlight ? 'rgba(245, 158, 11, 0.15)' : 'transparent')};
  color: ${({ $highlight }) => ($highlight ? '#f59e0b' : 'var(--color-text)')};
  cursor: pointer; user-select: none; transition: all 0.18s ease;

  &:disabled { opacity: 0.45; cursor: not-allowed; }

  &:hover {
    background: ${({ $danger, $highlight }) =>
      $danger ? 'var(--color-error)' : $highlight ? 'rgba(245, 158, 11, 0.3)' : 'var(--color-background-soft)'};
    color: ${({ $danger }) => ($danger ? 'white' : 'var(--color-text)')};
  }

  &:hover:disabled {
    background: ${({ $highlight }) => ($highlight ? 'rgba(245, 158, 11, 0.15)' : 'transparent')};
    color: ${({ $highlight }) => ($highlight ? '#f59e0b' : 'var(--color-text)')};
  }

  body[theme-mode='dark'] & {
    color: ${({ $danger, $highlight }) => ($danger ? '#f87171' : $highlight ? '#fbbf24' : 'rgba(226, 232, 240, 0.88)')};
  }

  body[theme-mode='dark'] &:hover {
    background: ${({ $danger, $highlight }) =>
      $danger ? 'rgba(239, 68, 68, 0.18)' : $highlight ? 'rgba(245, 158, 11, 0.2)' : 'rgba(59, 130, 246, 0.16)'};
    color: ${({ $danger, $highlight }) => ($danger ? '#fecaca' : $highlight ? '#fde68a' : '#93c5fd')};
  }

  body[theme-mode='dark'] &:hover:disabled {
    background: ${({ $highlight }) => ($highlight ? 'rgba(245, 158, 11, 0.14)' : 'transparent')};
    color: ${({ $danger, $highlight }) => ($danger ? '#f87171' : $highlight ? '#fbbf24' : 'rgba(226, 232, 240, 0.88)')};
  }
`

const ActionGlyph = styled.span`
  position: relative; display: inline-flex; align-items: center; justify-content: center; width: 18px;
  height: 18px;
`

const ActionGlyphBadge = styled.span`
  position: absolute; right: -6px; bottom: -5px; min-width: 13px; height: 13px; padding: 0 2px;
  border-radius: 999px; background: var(--color-background); border: 1px solid rgba(148, 163, 184, 0.42);
  color: var(--color-text-2); font-size: 9px; font-weight: 800; line-height: 11px;

  body[theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.34); background: rgba(15, 23, 42, 0.96);
    color: rgba(203, 213, 225, 0.9);
  }
`

const NodeContent = styled.div`
  display: flex; align-items: flex-start; gap: 8px;
`

const NodeMain = styled.div`
  flex: 1; min-width: 0;
`

const NodeHeaderLine = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
`

const NodeLabel = styled.div`
  flex: 1; min-width: 0; font-weight: 500; font-size: 13px;
  p { margin: 0; }
  .katex-display { margin: 4px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; }
`

const NodeDesc = styled.div`
  font-size: 11px; opacity: 0.8; margin-top: 4px; max-height: 300px; overflow-y: auto;
  p { margin: 0; }
  .katex-display { margin: 4px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; }
`

const CompoundNodeCanvas = styled.div<{ $mode: IdeaNodeViewMode }>`
  position: relative; display: flex; flex-direction: column;
  gap: ${({ $mode }) => ($mode === 'detail' ? '0' : '14px')};
`

const CompoundPrimaryCard = styled.div<{ $selected?: boolean }>`
  position: relative;
  width: ${DETAIL_PRIMARY_WIDTH}px;
  max-width: calc(100% - 48px); margin: 0 auto; padding: 12px 14px;
  border: 1.5px solid ${({ $selected }) => ($selected ? '#2563eb' : 'rgba(15, 23, 42, 0.18)')};
  outline: ${({ $selected }) => ($selected ? '4px solid rgba(37, 99, 235, 0.22)' : '0 solid transparent')};
  outline-offset: 4px; border-radius: 8px; background: rgba(255, 255, 255, 0.96);
  box-shadow: ${({ $selected }) =>
    $selected
      ? '0 0 0 1px rgba(37, 99, 235, 0.58), 0 0 0 8px rgba(37, 99, 235, 0.1), 0 18px 36px rgba(37, 99, 235, 0.2)'
      : '0 8px 22px rgba(15, 23, 42, 0.08)'};

  body[theme-mode='dark'] & {
    border-color: ${({ $selected }) => ($selected ? 'rgba(96, 165, 250, 0.9)' : 'rgba(148, 163, 184, 0.24)')};
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 92%, rgba(255, 255, 255, 0.04) 8%),
        color-mix(in srgb, var(--color-background) 86%, var(--color-background-soft) 14%)
      );
    box-shadow: ${({ $selected }) =>
      $selected
        ? '0 0 0 1px rgba(96, 165, 250, 0.62), 0 0 0 8px rgba(59, 130, 246, 0.18), 0 18px 36px rgba(0, 0, 0, 0.4)'
        : '0 14px 30px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.04)'};
  }
`

const CompoundPrimaryHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;
`

const CompoundPrimaryTitle = styled.div`
  min-width: 0; color: var(--color-text); font-size: 13px; font-weight: 600; line-height: 1.38;

  p { margin: 0; }
`

const CompoundPrimaryActions = styled.div`
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
`

const CompoundPrimaryDesc = styled.div`
  margin-top: 6px; color: var(--color-text-2); font-size: 11px; line-height: 1.48; display: -webkit-box;
  -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden;

  p { margin: 0; }
`

const CompoundDetailGraph = styled.div`
  position: relative; margin: 0 auto; overflow: visible;
`

const FanoutSvg = styled.svg`
  position: absolute; inset: 0; display: block; width: 100%; height: 100%; margin: 0; overflow: visible;
  pointer-events: none;

  path {
    fill: none; stroke: #fb923c; stroke-width: 2; stroke-dasharray: 8 7; stroke-linecap: round; opacity: 0.62;
    animation: fanout-draw 0.22s ease-out both;
  }

  @keyframes fanout-draw {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 0.62; transform: translateY(0); }
  }
`

const BlockGraphDeck = styled.div`
  position: absolute; inset: 0; z-index: 1;
`

const BlockGraphItem = styled.div`
  position: absolute;
  width: ${DETAIL_BLOCK_WIDTH}px;
  height: ${DETAIL_BLOCK_HEIGHT}px;
`

const CompoundSummaryShell = styled.div<{ $selected?: boolean }>`
  position: relative; padding: 14px 14px 15px;
  border: 1px solid ${({ $selected }) => ($selected ? 'rgba(37, 99, 235, 0.86)' : 'rgba(148, 163, 184, 0.28)')};
  outline: ${({ $selected }) => ($selected ? '4px solid rgba(37, 99, 235, 0.18)' : '0 solid transparent')};
  outline-offset: 4px; border-radius: 8px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.94) 0%, rgba(248, 250, 252, 0.88) 100%),
    linear-gradient(135deg, rgba(34, 197, 94, 0.08), rgba(59, 130, 246, 0.06));
  box-shadow: ${({ $selected }) =>
    $selected
      ? '0 0 0 1px rgba(37, 99, 235, 0.48), 0 0 0 8px rgba(37, 99, 235, 0.1), 0 16px 34px rgba(37, 99, 235, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.88)'
      : '0 10px 26px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.88)'};
  overflow: hidden;

  &::before {
    content: ''; position: absolute; inset: 0 0 auto; height: 3px;
    background: linear-gradient(90deg, #22c55e 0%, #38bdf8 48%, #f59e0b 100%); opacity: 0.86;
  }

  body[theme-mode='dark'] & {
    border-color: ${({ $selected }) => ($selected ? 'rgba(96, 165, 250, 0.86)' : 'rgba(148, 163, 184, 0.18)')};
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 88%, rgba(255, 255, 255, 0.04) 12%),
        color-mix(in srgb, var(--color-background) 82%, var(--color-background-soft) 18%)
      ),
      linear-gradient(135deg, rgba(34, 197, 94, 0.1), rgba(56, 189, 248, 0.08));
    box-shadow: ${({ $selected }) =>
      $selected
        ? '0 0 0 1px rgba(96, 165, 250, 0.54), 0 0 0 8px rgba(59, 130, 246, 0.18), 0 18px 38px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.04)'
        : '0 18px 38px rgba(0, 0, 0, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.04)'};
  }
`

const CompoundShellHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 13px;
  padding-top: 2px;
`

const CompoundShellTitle = styled.div`
  display: inline-flex; align-items: center; gap: 7px; min-width: 0; color: var(--color-text);
  font-size: 12.5px; font-weight: 800; line-height: 1.2;
`

const CompoundShellIcon = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
  border-radius: 8px; color: #15803d;
  background: linear-gradient(180deg, rgba(220, 252, 231, 0.98), rgba(187, 247, 208, 0.7));
  border: 1px solid rgba(134, 239, 172, 0.72); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);
  flex-shrink: 0;

  body[theme-mode='dark'] & {
    color: #86efac; background: rgba(21, 128, 61, 0.22); border-color: rgba(74, 222, 128, 0.28);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }
`

const CompoundShellMeta = styled.div`
  display: inline-flex; align-items: center; gap: 8px; min-width: 0; flex-shrink: 0;
`

const CompoundColorRail = styled.div`
  display: inline-flex; align-items: center; padding: 3px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.72); border: 1px solid rgba(148, 163, 184, 0.2);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.72);

  body[theme-mode='dark'] & {
    background: rgba(15, 23, 42, 0.56); border-color: rgba(148, 163, 184, 0.18);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
  }
`

const CompoundColorChip = styled.span<{ $color: string }>`
  width: 11px; height: 11px; margin-left: -2px; border-radius: 999px;
  background: ${({ $color }) => $color};
  border: 1.5px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 0 1px color-mix(in srgb, ${({ $color }) => $color} 18%, transparent);

  &:first-child { margin-left: 0; }

  body[theme-mode='dark'] & { border-color: rgba(15, 23, 42, 0.92); }
`

const CompoundShellMetaPill = styled.div`
  padding: 4px 8px; border-radius: 999px; background: rgba(15, 23, 42, 0.04);
  border: 1px solid rgba(148, 163, 184, 0.2); color: var(--color-text-3); font-size: 11px; font-weight: 700;
  line-height: 1; white-space: nowrap;

  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.04); border-color: rgba(148, 163, 184, 0.16);
    color: rgba(203, 213, 225, 0.78);
  }
`

const BlockNodeTileGrid = styled.div`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px; align-items: stretch;
`

const BlockTile = styled.div<{ $color: string; $selected?: boolean; $compact?: boolean; $dragging?: boolean }>`
  position: relative;
  width: ${({ $compact }) => ($compact ? 'auto' : '240px')};
  min-height: ${({ $compact }) => ($compact ? '112px' : '118px')};
  max-height: ${({ $compact }) => ($compact ? 'none' : '154px')};
  padding: ${({ $compact }) => ($compact ? '12px 13px 13px 15px' : '10px 11px')};
  border: ${({ $compact, $color, $selected }) =>
    $compact
      ? `1px solid ${$selected ? '#2563eb' : `color-mix(in srgb, ${$color} 34%, rgba(148, 163, 184, 0.26) 66%)`}`
      : `1.5px solid ${$selected ? '#2563eb' : $color}`};
  border-left: ${({ $compact, $color }) => ($compact ? `4px solid ${$color}` : `1.5px solid ${$color}`)};
  outline: ${({ $selected }) => ($selected ? '4px solid rgba(37, 99, 235, 0.22)' : '0 solid transparent')};
  outline-offset: 3px; border-radius: 8px;
  background:
    linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(248, 250, 252, 0.9)),
    color-mix(in srgb, ${({ $color }) => $color} ${({ $compact }) => ($compact ? '7%' : '8%')}, var(--color-background) 92%);
  box-shadow: ${({ $selected, $dragging }) =>
    $dragging
      ? '0 16px 34px rgba(15, 23, 42, 0.18)'
      : $selected
        ? '0 0 0 1px rgba(37, 99, 235, 0.58), 0 0 0 8px rgba(37, 99, 235, 0.12), 0 14px 30px rgba(37, 99, 235, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.82)'
        : '0 6px 18px rgba(15, 23, 42, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.78)'};
  cursor: grab; overflow: visible;
  z-index: ${({ $dragging }) => ($dragging ? 4 : 1)};
  transition: box-shadow 0.18s ease, transform 0.18s ease, outline 0.18s ease;

  &:hover {
    transform: translateY(-1px);
    box-shadow: ${({ $selected }) =>
      $selected
        ? '0 0 0 1px rgba(37, 99, 235, 0.62), 0 0 0 9px rgba(37, 99, 235, 0.14), 0 16px 32px rgba(37, 99, 235, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.86)'
        : '0 12px 26px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.86)'};
  }

  &:active { cursor: grabbing; }

  body[theme-mode='dark'] & {
    border-color: ${({ $selected, $color }) =>
      $selected ? 'rgba(96, 165, 250, 0.9)' : `color-mix(in srgb, ${$color} 38%, rgba(148, 163, 184, 0.2) 62%)`};
    border-left-color: ${({ $color }) => $color};
    background:
      linear-gradient(
        180deg,
        color-mix(in srgb, var(--color-background-soft) 88%, ${({ $color }) => $color} 12%),
        color-mix(in srgb, var(--color-background) 86%, ${({ $color }) => $color} 14%)
      );
    box-shadow: ${({ $selected, $dragging }) =>
      $dragging
        ? '0 18px 36px rgba(0, 0, 0, 0.38)'
        : $selected
          ? '0 0 0 1px rgba(96, 165, 250, 0.56), 0 0 0 8px rgba(59, 130, 246, 0.18), 0 16px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.04)'
          : '0 10px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.03)'};
  }
`

const BlockTileHeader = styled.div`
  display: flex; align-items: flex-start; gap: 7px;
`

const BlockColorDot = styled.span<{ $color: string }>`
  width: 9px; height: 9px; margin-top: 4px; border-radius: 999px;
  background: ${({ $color }) => $color};
  box-shadow: 0 0 0 3px color-mix(in srgb, ${({ $color }) => $color} 16%, transparent);
  flex-shrink: 0;
`

const BlockTileTitle = styled.div`
  flex: 1; min-width: 0; color: var(--color-text); font-size: 13px; font-weight: 600; line-height: 1.35;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
`

const BlockTileSummary = styled.div`
  margin-top: 8px; color: var(--color-text-2); font-size: 11px; line-height: 1.45; display: -webkit-box;
  -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
`

const BlockChildList = styled.div`
  display: flex; flex-direction: column; gap: 5px; margin-top: 10px; max-height: 48px; overflow: hidden;
`

const BlockChildItem = styled.div<{ $color: string }>`
  padding: 5px 7px;
  border-left: 3px solid ${({ $color }) => $color};
  border-radius: 6px; background: rgba(255, 255, 255, 0.76);

  span { display: block; color: var(--color-text); font-size: 10.5px; font-weight: 700; line-height: 1.25; }

  small {
    display: block; margin-top: 2px; color: var(--color-text-3); font-size: 10px; line-height: 1.25;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
`

const BlockChildMore = styled.div`
  color: var(--color-text-3); font-size: 10px; font-weight: 700;
`

const BlockActions = styled.div`
  position: absolute; top: -34px; right: 8px; z-index: 8; display: none; align-items: center; gap: 4px;
  padding: 4px 5px; border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 8px;
  background: rgba(255, 255, 255, 0.96); box-shadow: 0 10px 22px rgba(15, 23, 42, 0.14);
  backdrop-filter: blur(8px);

  ${BlockTile}:hover & {
    display: flex;
  }

  body[theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.24);
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.96), rgba(2, 6, 23, 0.92)), var(--color-background);
    box-shadow: 0 16px 32px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
`

const BlockAction = styled.button<{ $danger?: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: none;
  border-radius: 6px; background: transparent;
  color: ${({ $danger }) => ($danger ? '#ef4444' : 'var(--color-text-2)')};
  font-size: 11px; font-weight: 700; cursor: pointer; user-select: none;

  &:hover {
    background: ${({ $danger }) => ($danger ? 'rgba(239, 68, 68, 0.1)' : 'var(--color-background-soft)')};
    color: ${({ $danger }) => ($danger ? '#dc2626' : 'var(--color-primary)')};
  }

  body[theme-mode='dark'] & {
    color: ${({ $danger }) => ($danger ? '#f87171' : 'rgba(226, 232, 240, 0.88)')};
  }

  body[theme-mode='dark'] &:hover {
    background: ${({ $danger }) => ($danger ? 'rgba(239, 68, 68, 0.18)' : 'rgba(59, 130, 246, 0.16)')};
    color: ${({ $danger }) => ($danger ? '#fecaca' : '#93c5fd')};
  }
`

const NodeIcons = styled.div`
  display: flex; flex-direction: column; gap: 4px; flex-shrink: 0;
`

const StreamingText = styled.div`
  display: flex; align-items: center; gap: 4px; font-size: 10px; opacity: 0.6; margin-top: 6px;
  padding-top: 6px; border-top: 1px dashed var(--color-border); font-style: italic;
`

const PapersCount = styled.div`
  display: flex; align-items: center; gap: 4px; font-size: 10px; color: #3b82f6; margin-top: 8px;
  padding-top: 8px; border-top: 1px dashed var(--color-border); cursor: pointer;
  &:hover { text-decoration: underline; }
`

const AnnotationBlock = styled.div`
  display: flex; align-items: flex-start; gap: 4px; font-size: 10px; color: #92400e;
  background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.3); border-radius: 4px;
  padding: 4px 6px; margin-top: 6px; cursor: pointer; line-height: 1.4;
  svg { flex-shrink: 0; margin-top: 1px; color: #f59e0b; }
  &:hover { background: rgba(245, 158, 11, 0.2); }
`

const RootContent = styled.div`
  display: flex; align-items: center; justify-content: center; gap: 8px;
`

const RootLabel = styled.div`
  font-weight: 600; font-size: 14px;
  p { margin: 0; }
  .katex-display { margin: 4px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; }
`

const RootDesc = styled.div`
  font-size: 12px; opacity: 0.7; margin-top: 6px; max-height: 300px; overflow-y: auto;
  p { margin: 0; }
  .katex-display { margin: 4px 0; overflow-x: auto; overflow-y: hidden; }
  .katex { font-size: 1em; }
`
