import type { Node, NodeProps } from '@xyflow/react'
import { Handle, Position } from '@xyflow/react'
import { memo } from 'react'

import { useI18n } from '../contexts/I18nContext'
import { getLayerColor } from './LayerLegend'

const complexityColors: Record<string, string> = {
  simple: 'text-node-function',
  moderate: 'text-gold-dim',
  complex: 'text-[#c97070]'
}

export interface LayerClusterData extends Record<string, unknown> {
  layerId: string
  layerName: string
  layerDescription: string
  fileCount: number
  aggregateComplexity: string
  layerColorIndex: number
  searchMatchCount?: number
  onDrillIn: (layerId: string) => void
}

export type LayerClusterFlowNode = Node<LayerClusterData, 'layer-cluster'>

function LayerClusterNode({ data }: NodeProps<LayerClusterFlowNode>) {
  const color = getLayerColor(data.layerColorIndex)
  const { t } = useI18n()
  const complexityColor = complexityColors[data.aggregateComplexity] ?? complexityColors.simple
  const complexityLabels: Record<string, string> = {
    simple: t.projectOverview.simple,
    moderate: t.projectOverview.moderate,
    complex: t.projectOverview.complex
  }

  return (
    <div
      className="relative rounded-xl bg-elevated border border-border-subtle overflow-hidden cursor-pointer transition-all duration-200 hover:border-gold/40 hover:shadow-lg group"
      style={{
        width: 300,
        boxShadow: '0 4px 16px rgba(0,0,0,0.4)'
      }}
      onClick={() => data.onDrillIn(data.layerId)}>
      {/* Left color bar */}
      <div className="absolute left-0 top-0 bottom-0 w-1.5 rounded-l-xl" style={{ backgroundColor: color.label }} />

      <Handle type="target" position={Position.Top} className="!bg-text-muted !w-2 !h-2" />

      <div className="pl-5 pr-4 py-4">
        {/* Header row */}
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: color.label }}>
            {t.easyidea.node.layer}
          </span>
          <div className="flex items-center gap-2">
            {data.searchMatchCount != null && data.searchMatchCount > 0 && (
              <span className="text-[10px] font-mono bg-gold/20 text-gold px-1.5 py-0.5 rounded">
                {data.searchMatchCount} {t.easyidea.node.matches}
              </span>
            )}
            <span className={`text-[10px] font-mono ${complexityColor}`}>
              {complexityLabels[data.aggregateComplexity] ?? data.aggregateComplexity}
            </span>
          </div>
        </div>

        {/* Layer name */}
        <div className="text-lg font-heading text-text-primary mb-1">{data.layerName}</div>

        {/* Description */}
        <div className="text-[11px] text-text-secondary line-clamp-2 leading-tight mb-3">{data.layerDescription}</div>

        {/* Footer */}
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-text-muted">
            {data.fileCount} {t.easyidea.node.filesUnit}
          </span>
          <span className="text-[10px] text-text-muted opacity-0 group-hover:opacity-100 transition-opacity">
            {t.easyidea.node.clickToView} →
          </span>
        </div>
      </div>

      <Handle type="source" position={Position.Bottom} className="!bg-text-muted !w-2 !h-2" />
    </div>
  )
}

export default memo(LayerClusterNode)
