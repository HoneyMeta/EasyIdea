/**
 * Right-side toolbar panel dispatcher (overlay mode)
 * Shows the appropriate panel based on selected element type
 */
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useEditorStateStore } from '../../editorStateStore'
import { useSlideDataStore } from '../../slideDataStore'
import ChartStylePanel from './ChartStylePanel'
import ElementPositionPanel from './ElementPositionPanel'
import ImageStylePanel from './ImageStylePanel'
import LatexStylePanel from './LatexStylePanel'
import { panelDividerStyle } from './panelTheme'
import ShapeStylePanel from './ShapeStylePanel'
import SlideDesignPanel from './SlideDesignPanel'
import TableStylePanel from './TableStylePanel'
import TextStylePanel from './TextStylePanel'

interface ToolbarPanelProps {
  onClose?: () => void
}

const ToolbarPanel: React.FC<ToolbarPanelProps> = ({ onClose }) => {
  const { t } = useTranslation()
  const handleElementId = useEditorStateStore((s) => s.handleElementId)
  const activeCount = useEditorStateStore((s) => s.activeElementIdList.length)
  // Subscribe to slideDataStore reactively so panel re-renders when element props change
  const handleElement = useSlideDataStore((s) => {
    if (!handleElementId) return null
    const slide = s.slides[s.slideIndex]
    return slide?.elements.find((el) => el.id === handleElementId) || null
  })

  const panelStyle: React.CSSProperties = {
    width: 260,
    height: '100%',
    borderLeft: '1px solid var(--color-border)',
    backgroundColor: 'var(--color-background)',
    overflowY: 'auto',
    padding: '12px',
    fontSize: 13,
    color: 'var(--color-text)'
  }

  const headerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10
  }

  const closeBtnStyle: React.CSSProperties = {
    width: 22,
    height: 22,
    border: 'none',
    backgroundColor: 'transparent',
    cursor: 'pointer',
    fontSize: 16,
    color: 'var(--color-text-3)',
    borderRadius: 3,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center'
  }

  if (!handleElement || activeCount === 0) {
    return (
      <div style={panelStyle}>
        <div style={headerStyle}>
          <span style={{ fontWeight: 600, fontSize: 13 }}>{t('report.toolbar.slide_design')}</span>
          {onClose && (
            <button type="button" style={closeBtnStyle} onClick={onClose} title={t('common.close')}>
              ×
            </button>
          )}
        </div>
        <SlideDesignPanel />
      </div>
    )
  }

  const typeLabel: Record<string, string> = {
    text: t('report.element_type.text'),
    image: t('report.element_type.image'),
    shape: t('report.element_type.shape'),
    chart: t('report.element_type.chart'),
    table: t('report.element_type.table'),
    line: t('report.element_type.line'),
    latex: t('report.element_type.latex')
  }

  return (
    <div style={panelStyle}>
      <div style={headerStyle}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>
          {t('report.toolbar.element_props', {
            type: typeLabel[handleElement.type] || t('report.element_type.element')
          })}
        </span>
        {onClose && (
          <button type="button" style={closeBtnStyle} onClick={onClose} title={t('common.close')}>
            ×
          </button>
        )}
      </div>
      {handleElement.type === 'text' && <TextStylePanel element={handleElement} />}
      {handleElement.type === 'image' && <ImageStylePanel element={handleElement} />}
      {handleElement.type === 'shape' && <ShapeStylePanel element={handleElement} />}
      {handleElement.type === 'chart' && <ChartStylePanel element={handleElement} />}
      {handleElement.type === 'table' && <TableStylePanel element={handleElement} />}
      {handleElement.type === 'latex' && <LatexStylePanel element={handleElement} />}
      <div style={panelDividerStyle} />
      <ElementPositionPanel element={handleElement} />
    </div>
  )
}

export default ToolbarPanel
