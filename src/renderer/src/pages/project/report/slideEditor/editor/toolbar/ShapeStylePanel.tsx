/**
 * Shape style panel
 */
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideShapeElement } from '../../types'
import { panelColorInputStyle, panelInputStyle, panelLabelStyle, panelRowStyle, panelTitleStyle } from './panelTheme'

interface Props {
  element: SlideShapeElement
}

const ShapeStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const update = (props: Partial<SlideShapeElement>) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: props as any })
  }

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.shape.title')}</div>
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.shape.fill')}</div>
          <input
            type="color"
            value={element.fill || '#4472c4'}
            onChange={(e) => update({ fill: e.target.value })}
            style={panelColorInputStyle}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.shape.opacity')}</div>
          <input
            style={panelInputStyle}
            type="number"
            step="0.1"
            min="0"
            max="1"
            value={element.opacity ?? 1}
            onChange={(e) => update({ opacity: Number(e.target.value) })}
          />
        </div>
      </div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.shape.border_width')}</div>
        <input
          style={panelInputStyle}
          type="number"
          min="0"
          value={element.outline?.width ?? 0}
          onChange={(e) => update({ outline: { ...element.outline, width: Number(e.target.value) } })}
        />
      </div>
    </div>
  )
}

export default ShapeStylePanel
