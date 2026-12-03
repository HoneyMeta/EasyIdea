import { useEffect, useRef } from 'react'

import { useI18n } from '../contexts/I18nContext'
import type { Complexity, EdgeCategory, NodeType } from '../store'
import { ALL_COMPLEXITIES, ALL_EDGE_CATEGORIES, ALL_NODE_TYPES, useDashboardStore } from '../store'

export default function FilterPanel() {
  const graph = useDashboardStore((s) => s.graph)
  const filters = useDashboardStore((s) => s.filters)
  const setFilters = useDashboardStore((s) => s.setFilters)
  const resetFilters = useDashboardStore((s) => s.resetFilters)
  const hasActiveFilters = useDashboardStore((s) => s.hasActiveFilters)
  const filterPanelOpen = useDashboardStore((s) => s.filterPanelOpen)
  const toggleFilterPanel = useDashboardStore((s) => s.toggleFilterPanel)
  const { t } = useI18n()

  const containerRef = useRef<HTMLDivElement>(null)

  const allNodeTypes = ALL_NODE_TYPES
  const allComplexities = ALL_COMPLEXITIES
  const allEdgeCategories = ALL_EDGE_CATEGORIES
  const layers = graph?.layers ?? []

  const nodeTypeLabels: Partial<Record<NodeType, string>> = {
    file: '文件',
    function: '函数',
    class: '类',
    module: '模块',
    config: '配置',
    document: '文档',
    resource: '资源',
    service: '服务',
    table: '表',
    endpoint: '接口',
    pipeline: '流程',
    schema: '架构',
    concept: '概念',
    domain: '领域',
    flow: '流程',
    step: '步骤',
    article: '文章',
    entity: '实体',
    topic: '主题',
    claim: '观点',
    source: '来源'
  }
  const complexityLabels: Record<Complexity, string> = {
    simple: '简单',
    moderate: '中等',
    complex: '复杂'
  }
  const edgeCategoryLabels: Record<EdgeCategory, string> = {
    structural: '结构',
    behavioral: '行为',
    'data-flow': '数据流',
    dependencies: '依赖',
    semantic: '语义',
    infrastructure: '基础设施',
    domain: '领域',
    knowledge: '知识'
  }

  // 点击外部关闭下拉面板
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (filterPanelOpen) {
          toggleFilterPanel()
        }
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [filterPanelOpen, toggleFilterPanel])

  const toggleNodeType = (type: NodeType) => {
    const newTypes = new Set(filters.nodeTypes)
    if (newTypes.has(type)) {
      newTypes.delete(type)
    } else {
      newTypes.add(type)
    }
    setFilters({ nodeTypes: newTypes })
  }

  const toggleComplexity = (complexity: Complexity) => {
    const newComplexities = new Set(filters.complexities)
    if (newComplexities.has(complexity)) {
      newComplexities.delete(complexity)
    } else {
      newComplexities.add(complexity)
    }
    setFilters({ complexities: newComplexities })
  }

  const toggleLayer = (layerId: string) => {
    const newLayers = new Set(filters.layerIds)
    if (newLayers.has(layerId)) {
      newLayers.delete(layerId)
    } else {
      newLayers.add(layerId)
    }
    setFilters({ layerIds: newLayers })
  }

  const toggleEdgeCategory = (category: EdgeCategory) => {
    const newCategories = new Set(filters.edgeCategories)
    if (newCategories.has(category)) {
      newCategories.delete(category)
    } else {
      newCategories.add(category)
    }
    setFilters({ edgeCategories: newCategories })
  }

  const isActive = hasActiveFilters()

  return (
    <div ref={containerRef} className="relative">
      <button
        onClick={toggleFilterPanel}
        className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition-colors ${
          isActive ? 'bg-gold/20 text-gold hover:bg-gold/30' : 'bg-elevated text-text-secondary hover:text-text-primary'
        }`}>
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
          />
        </svg>
        {t.common.filter}
      </button>

      {filterPanelOpen && (
        <div className="glass absolute top-full right-0 z-50 mt-2 w-72 animate-fade-slide-in overflow-hidden rounded-lg shadow-xl">
          <div className="space-y-4 p-4">
            {/* 节点类型 */}
            <div>
              <h3 className="mb-2 font-semibold text-text-secondary text-xs uppercase tracking-wider">
                {t.filterPanel.nodeTypes}
              </h3>
              <div className="space-y-1.5">
                {allNodeTypes.map((type) => (
                  <label
                    key={type}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 transition-colors hover:bg-elevated/50">
                    <input
                      type="checkbox"
                      checked={filters.nodeTypes.has(type)}
                      onChange={() => toggleNodeType(type)}
                      className="h-3.5 w-3.5 cursor-pointer rounded border-border-subtle bg-elevated checked:border-gold checked:bg-gold focus:ring-0 focus:ring-offset-0"
                    />
                    <span className="text-sm text-text-primary">{nodeTypeLabels[type] ?? type}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* 复杂度 */}
            <div>
              <h3 className="mb-2 font-semibold text-text-secondary text-xs uppercase tracking-wider">
                {t.filterPanel.complexity}
              </h3>
              <div className="space-y-1.5">
                {allComplexities.map((complexity) => (
                  <label
                    key={complexity}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 transition-colors hover:bg-elevated/50">
                    <input
                      type="checkbox"
                      checked={filters.complexities.has(complexity)}
                      onChange={() => toggleComplexity(complexity)}
                      className="h-3.5 w-3.5 cursor-pointer rounded border-border-subtle bg-elevated checked:border-gold checked:bg-gold focus:ring-0 focus:ring-offset-0"
                    />
                    <span className="text-sm text-text-primary">{complexityLabels[complexity]}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* 层级 */}
            {layers.length > 0 && (
              <div>
                <h3 className="mb-2 font-semibold text-text-secondary text-xs uppercase tracking-wider">
                  {t.filterPanel.layers}
                </h3>
                <div className="space-y-1.5">
                  {layers.map((layer) => (
                    <label
                      key={layer.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 transition-colors hover:bg-elevated/50">
                      <input
                        type="checkbox"
                        checked={filters.layerIds.has(layer.id)}
                        onChange={() => toggleLayer(layer.id)}
                        className="h-3.5 w-3.5 cursor-pointer rounded border-border-subtle bg-elevated checked:border-gold checked:bg-gold focus:ring-0 focus:ring-offset-0"
                      />
                      <div className="h-2 w-2 shrink-0 rounded-full bg-gold/50" />
                      <span className="text-sm text-text-primary">{layer.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {/* 边类别 */}
            <div>
              <h3 className="mb-2 font-semibold text-text-secondary text-xs uppercase tracking-wider">
                {t.filterPanel.edgeCategories}
              </h3>
              <div className="space-y-1.5">
                {allEdgeCategories.map((category) => (
                  <label
                    key={category}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 transition-colors hover:bg-elevated/50">
                    <input
                      type="checkbox"
                      checked={filters.edgeCategories.has(category)}
                      onChange={() => toggleEdgeCategory(category)}
                      className="h-3.5 w-3.5 cursor-pointer rounded border-border-subtle bg-elevated checked:border-gold checked:bg-gold focus:ring-0 focus:ring-offset-0"
                    />
                    <span className="text-sm text-text-primary">{edgeCategoryLabels[category] ?? category}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* 重置按钮 */}
            {isActive && (
              <button
                onClick={resetFilters}
                className="w-full rounded-lg bg-elevated px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-gold/20 hover:text-gold">
                {t.common.resetAll}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
