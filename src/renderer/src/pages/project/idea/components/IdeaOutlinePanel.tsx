import { CaretDown, CaretRight, MagnifyingGlass, Star, TreeStructure } from '@phosphor-icons/react'
import type { Edge, Node } from '@xyflow/react'
import { Checkbox, Input } from 'antd'
import type { FC } from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { IdeaSelectionTarget } from '../types/ideaBlocks'
import { normalizeIdeaBlocks } from '../utils/ideaBlocks'
import { normalizeIdeaText } from '../utils/normalizeIdeaText'
import type { MindMapNodeData } from './MindMapNode'

interface OutlineTreeNode {
  id: string
  label: string
  node: Node<MindMapNodeData>
  children: OutlineTreeNode[]
}

export interface IdeaOutlinePanelProps {
  nodes: Node<MindMapNodeData>[]
  edges: Edge[]
  selectedTarget: IdeaSelectionTarget | null
  onSelect: (target: IdeaSelectionTarget) => void
}

function buildNodeTree(nodes: Node<MindMapNodeData>[], edges: Edge[]): OutlineTreeNode[] {
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))
  const childIdsByParent = new Map<string, string[]>()
  const childIds = new Set<string>()

  for (const edge of edges) {
    if (edge.data?.isSideConnection) continue
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) continue
    childIds.add(edge.target)
    childIdsByParent.set(edge.source, [...(childIdsByParent.get(edge.source) || []), edge.target])
  }

  const build = (node: Node<MindMapNodeData>): OutlineTreeNode => ({
    id: node.id,
    label: normalizeIdeaText(node.data.label) || node.id,
    node,
    children: (childIdsByParent.get(node.id) || [])
      .map((childId) => nodeMap.get(childId))
      .filter((item): item is Node<MindMapNodeData> => !!item)
      .map(build)
  })

  const roots = nodes.filter((node) => node.id === 'root' || !childIds.has(node.id))
  return roots.length > 0 ? roots.map(build) : nodes.slice(0, 1).map(build)
}

function nodeMatchesFilter(node: OutlineTreeNode, query: string, mainOnly: boolean, annotatedOnly: boolean): boolean {
  const text = query.trim().toLowerCase()
  const nodeText = [node.label, node.node.data.description, node.node.data.annotation].join('\n').toLowerCase()
  const blocks = normalizeIdeaBlocks(node.node.data.blocks) || []
  const blockText = blocks
    .map((block) => [block.title, block.summary, block.detail, block.annotation].filter(Boolean).join('\n'))
    .join('\n')
    .toLowerCase()
  const queryMatches = !text || nodeText.includes(text) || blockText.includes(text)
  const mainMatches = !mainOnly || !!node.node.data.isMainBranch
  const annotationMatches =
    !annotatedOnly ||
    !!normalizeIdeaText(node.node.data.annotation).trim() ||
    blocks.some((block) => normalizeIdeaText(block.annotation).trim())

  return queryMatches && mainMatches && annotationMatches
}

function treeMatchesFilter(node: OutlineTreeNode, query: string, mainOnly: boolean, annotatedOnly: boolean): boolean {
  return (
    nodeMatchesFilter(node, query, mainOnly, annotatedOnly) ||
    node.children.some((child) => treeMatchesFilter(child, query, mainOnly, annotatedOnly))
  )
}

export const IdeaOutlinePanel: FC<IdeaOutlinePanelProps> = ({ nodes, edges, selectedTarget, onSelect }) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [mainOnly, setMainOnly] = useState(false)
  const [annotatedOnly, setAnnotatedOnly] = useState(false)
  const [collapsedNodeIds, setCollapsedNodeIds] = useState<Set<string>>(() => new Set())
  const tree = useMemo(() => buildNodeTree(nodes, edges), [edges, nodes])

  const toggleNodeCollapsed = (nodeId: string) => {
    setCollapsedNodeIds((current) => {
      const next = new Set(current)
      if (next.has(nodeId)) {
        next.delete(nodeId)
      } else {
        next.add(nodeId)
      }
      return next
    })
  }

  const renderNode = (item: OutlineTreeNode, depth = 0) => {
    const filterText = query.trim().toLowerCase()
    const filtering = Boolean(filterText || mainOnly || annotatedOnly)
    const allBlocks = normalizeIdeaBlocks(item.node.data.blocks) || []
    const blocks = allBlocks.filter((block) => {
      const blockText = [block.title, block.summary, block.detail, block.annotation]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
      const queryMatches = !filterText || blockText.includes(filterText)
      const annotationMatches = !annotatedOnly || !!normalizeIdeaText(block.annotation).trim()
      return queryMatches && annotationMatches
    })
    const visible = treeMatchesFilter(item, query, mainOnly, annotatedOnly)
    if (!visible) return null

    const isSelected = selectedTarget?.kind === 'node' && selectedTarget.nodeId === item.id
    const hasNestedContent = allBlocks.length > 0 || item.children.length > 0
    const collapsed = !filtering && collapsedNodeIds.has(item.id)
    return (
      <OutlineGroup key={item.id}>
        <OutlineRow $depth={depth}>
          <OutlineExpandButton
            type="button"
            aria-label={collapsed ? t('idea.outline.expandNode') : t('idea.outline.collapseNode')}
            disabled={!hasNestedContent}
            $visible={hasNestedContent}
            onClick={() => toggleNodeCollapsed(item.id)}>
            {collapsed ? <CaretRight size={12} weight="bold" /> : <CaretDown size={12} weight="bold" />}
          </OutlineExpandButton>
          <OutlineItemButton $selected={isSelected} onClick={() => onSelect({ kind: 'node', nodeId: item.id })}>
            {item.node.data.isMainBranch ? <Star size={11} weight="fill" /> : <TreeStructure size={11} />}
            <span>{item.label}</span>
          </OutlineItemButton>
        </OutlineRow>
        {!collapsed &&
          blocks.map((block) => (
            <OutlineRow key={`${item.id}-${block.id}`} $depth={depth + 1}>
              <OutlineExpandSpacer />
              <OutlineItemButton
                $selected={
                  selectedTarget?.kind === 'block' &&
                  selectedTarget.nodeId === item.id &&
                  selectedTarget.blockId === block.id
                }
                onClick={() => onSelect({ kind: 'block', nodeId: item.id, blockId: block.id })}>
                <BlockMark $color={block.color || '#64748b'} />
                <span>{block.title}</span>
              </OutlineItemButton>
            </OutlineRow>
          ))}
        {!collapsed && item.children.map((child) => renderNode(child, depth + 1))}
      </OutlineGroup>
    )
  }

  return (
    <OutlineShell $open={open}>
      {!open ? (
        <OutlineToggle type="button" onClick={() => setOpen(true)}>
          <TreeStructure size={15} />
          <span>{t('idea.outline.toggle')}</span>
        </OutlineToggle>
      ) : (
        <OutlinePanel>
          <OutlineHeader>
            <OutlineTitle>{t('idea.outline.title')}</OutlineTitle>
            <CloseButton type="button" onClick={() => setOpen(false)}>
              {t('idea.outline.collapse')}
            </CloseButton>
          </OutlineHeader>
          <Input
            size="small"
            prefix={<MagnifyingGlass size={12} />}
            placeholder={t('idea.outline.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <FilterRow>
            <Checkbox checked={mainOnly} onChange={(event) => setMainOnly(event.target.checked)}>
              {t('idea.outline.mainBranchOnly')}
            </Checkbox>
            <Checkbox checked={annotatedOnly} onChange={(event) => setAnnotatedOnly(event.target.checked)}>
              {t('idea.outline.annotatedOnly')}
            </Checkbox>
          </FilterRow>
          <OutlineList>{tree.map((item) => renderNode(item))}</OutlineList>
        </OutlinePanel>
      )}
    </OutlineShell>
  )
}

const OutlineShell = styled.div<{ $open: boolean }>`
  position: absolute; top: 12px; left: 12px; z-index: 6;
  width: ${({ $open }) => ($open ? '286px' : 'auto')};
  max-width: calc(100% - 24px);
`

const OutlineToggle = styled.button`
  display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 11px;
  border: 1px solid rgba(148, 163, 184, 0.32); border-radius: 9px;
  background: color-mix(in srgb, var(--color-background) 94%, transparent); color: var(--color-text-2);
  font-size: 12px; font-weight: 700; box-shadow: 0 8px 22px rgba(15, 23, 42, 0.1); cursor: pointer;
`

const OutlinePanel = styled.div`
  display: flex; flex-direction: column; gap: 8px; max-height: min(560px, calc(100vh - 180px)); padding: 10px;
  border: 1px solid rgba(148, 163, 184, 0.32); border-radius: 12px;
  background: color-mix(in srgb, var(--color-background) 96%, transparent);
  box-shadow: 0 18px 38px rgba(15, 23, 42, 0.14); backdrop-filter: blur(10px);
`

const OutlineHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between;
`

const OutlineTitle = styled.div`
  color: var(--color-text); font-size: 13px; font-weight: 800;
`

const CloseButton = styled.button`
  border: none; background: transparent; color: var(--color-text-3); font-size: 12px; cursor: pointer;
`

const FilterRow = styled.div`
  display: flex; align-items: center; gap: 10px; color: var(--color-text-2); font-size: 12px;
`

const OutlineList = styled.div`
  display: flex; flex-direction: column; gap: 3px; overflow: auto; padding-right: 2px;
`

const OutlineGroup = styled.div`
  display: contents;
`

const OutlineRow = styled.div<{ $depth: number }>`
  display: flex; align-items: center; box-sizing: border-box; width: 100%;
  padding-left: ${({ $depth }) => 8 + $depth * 14}px;
`

const OutlineExpandButton = styled.button<{ $visible: boolean }>`
  display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 18px;
  height: 24px; border: none; border-radius: 6px; background: transparent; color: var(--color-text-3);
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  cursor: ${({ $visible }) => ($visible ? 'pointer' : 'default')};

  &:hover:not(:disabled) { background: var(--color-background-soft); color: var(--color-text-2); }
`

const OutlineExpandSpacer = styled.span`
  flex: 0 0 auto; width: 18px; height: 24px;
`

const OutlineItemButton = styled.button<{ $selected?: boolean }>`
  display: flex; flex: 1 1 auto; align-items: center; gap: 6px; min-width: 0; min-height: 28px;
  padding: 5px 8px;
  border: 1px solid ${({ $selected }) => ($selected ? 'rgba(37, 99, 235, 0.38)' : 'transparent')};
  border-radius: 8px;
  background: ${({ $selected }) => ($selected ? 'rgba(37, 99, 235, 0.1)' : 'transparent')};
  color: ${({ $selected }) => ($selected ? 'var(--color-primary)' : 'var(--color-text-2)')};
  font-size: 12px; line-height: 1.35; text-align: left; cursor: pointer;

  span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  &:hover { background: var(--color-background-soft); }
`

const BlockMark = styled.span<{ $color: string }>`
  flex: 0 0 auto; width: 8px; height: 8px; border-radius: 999px;
  background: ${({ $color }) => $color};
`

export default IdeaOutlinePanel
