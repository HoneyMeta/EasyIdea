import type { Node, NodeProps } from '@xyflow/react'
import { Handle, Position } from '@xyflow/react'
import { memo } from 'react'

import { useI18n } from '../contexts/I18nContext'
import { getLayerColor } from './LayerLegend'

export interface ContainerNodeData extends Record<string, unknown> {
  containerId: string
  name: string
  childCount: number
  strategy: 'folder' | 'community'
  colorIndex: number
  isExpanded: boolean
  isLayoutPending: boolean
  hasSearchHits: boolean
  searchHitCount?: number
  isDiffAffected: boolean
  isFocusedViaChild: boolean
  onToggle: (containerId: string) => void
}

export type ContainerFlowNode = Node<ContainerNodeData, 'container'>

function ContainerNodeComponent({ data, width, height }: NodeProps<ContainerFlowNode>) {
  const color = getLayerColor(data.colorIndex)
  const { t } = useI18n()

  const borderColor = data.isDiffAffected
    ? 'var(--color-diff-changed)'
    : data.isExpanded || data.isFocusedViaChild
      ? 'rgba(212,165,116,0.6)'
      : 'rgba(212,165,116,0.25)'
  const borderWidth = data.isExpanded || data.isFocusedViaChild ? 1.5 : 1

  const labelDimmed = data.name === '~'
  const labelText = labelDimmed ? t.easyidea.node.rootDir : data.name

  const handleToggle = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    data.onToggle(data.containerId)
  }

  const handleContainerClick = (e: React.SyntheticEvent) => {
    e.stopPropagation()
    if (!data.isExpanded) {
      data.onToggle(data.containerId)
    }
  }

  return (
    <div
      role={data.isExpanded ? 'group' : 'button'}
      tabIndex={0}
      aria-expanded={data.isExpanded}
      aria-label={`${labelText} ${t.easyidea.node.group}, ${data.childCount} ${t.easyidea.node.containsNodes}, ${data.isExpanded ? t.easyidea.node.expanded : t.easyidea.node.collapsed}`}
      className={`rounded-xl transition-all focus:outline-none focus:ring-2 focus:ring-[rgba(212,165,116,0.6)] ${
        data.isExpanded ? 'cursor-default' : 'cursor-pointer'
      }`}
      style={{
        width,
        height,
        background: 'rgba(255,255,255,0.02)',
        border: `${borderWidth}px solid ${borderColor}`,
        position: 'relative'
      }}
      onClick={handleContainerClick}
      onKeyDown={(e) => {
        if (!data.isExpanded && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          handleToggle(e)
        }
      }}>
      <Handle type="target" position={Position.Top} className="!bg-text-muted !w-2 !h-2 !opacity-60" />
      <Handle type="source" position={Position.Bottom} className="!bg-text-muted !w-2 !h-2 !opacity-60" />
      <div
        className="flex h-full items-center justify-between gap-3 font-heading"
        style={{
          padding: data.isExpanded ? '12px 16px' : '14px 18px',
          color: color.label,
          fontSize: 14,
          fontWeight: 400
        }}>
        <span
          className={labelDimmed ? 'min-w-0 opacity-50' : 'min-w-0'}
          style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            type="button"
            aria-label={
              data.isExpanded ? `${t.easyidea.node.collapse} ${labelText}` : `${t.easyidea.node.expand} ${labelText}`
            }
            onClick={handleToggle}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 font-semibold text-[11px] transition-colors ${
              data.isExpanded
                ? 'border-border-subtle bg-elevated text-text-secondary hover:border-accent/50 hover:text-accent'
                : 'border-accent/40 bg-accent/10 text-accent shadow-sm hover:border-accent/70 hover:bg-accent/15 hover:text-accent-bright'
            }`}>
            <span aria-hidden="true" className="text-[13px] leading-none">
              {data.isExpanded ? '−' : '+'}
            </span>
            <span>{data.isExpanded ? t.easyidea.node.collapse : t.easyidea.node.expand}</span>
          </button>
          <span className="truncate">{labelText}</span>
          {data.searchHitCount != null && data.searchHitCount > 0 && (
            <span
              className="shrink-0 font-mono"
              style={{
                marginLeft: 6,
                fontSize: 10,
                background: 'rgba(212,165,116,0.2)',
                color: 'var(--color-gold, #d4a574)',
                padding: '1px 6px',
                borderRadius: 8
              }}>
              {data.searchHitCount} {t.easyidea.node.matches}
            </span>
          )}
        </span>
        <span
          className="shrink-0 rounded-full border border-border-subtle bg-elevated px-2 py-1 font-semibold"
          style={{ color: '#a39787', fontSize: 11 }}>
          {data.isLayoutPending ? t.easyidea.node.expanding : `${data.childCount} ${t.easyidea.node.nodesUnit}`}
        </span>
      </div>
      {data.isLayoutPending && (
        <div
          className="pointer-events-none absolute inset-x-4 top-12 rounded-lg border border-border-subtle bg-elevated/80 px-3 py-2 text-center text-[11px] text-text-muted"
          aria-live="polite">
          {t.easyidea.node.expandingGroup}
        </div>
      )}
    </div>
  )
}

const ContainerNode = memo(ContainerNodeComponent)
ContainerNode.displayName = 'ContainerNode'

export default ContainerNode
