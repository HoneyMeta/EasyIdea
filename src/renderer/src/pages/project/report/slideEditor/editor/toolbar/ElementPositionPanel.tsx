/**
 * Element position/size panel
 */
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideElement } from '../../types'
import {
  panelCenteredInputStyle,
  panelLabelStyle,
  panelRowStyle,
  panelSubtleTextStyle,
  panelTitleStyle
} from './panelTheme'

interface Props {
  element: SlideElement
}

const ElementPositionPanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const update = (key: string, value: number) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: { [key]: value } as any })
  }

  const isLine = element.type === 'line'

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.position.title')}</div>
      <div style={{ ...panelRowStyle, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <span style={{ ...panelLabelStyle, width: 24, marginBottom: 0 }}>X</span>
        <input
          style={panelCenteredInputStyle}
          type="number"
          value={Math.round(element.left)}
          onChange={(e) => update('left', Number(e.target.value))}
        />
        <span style={{ ...panelLabelStyle, width: 24, marginBottom: 0 }}>Y</span>
        <input
          style={panelCenteredInputStyle}
          type="number"
          value={Math.round(element.top)}
          onChange={(e) => update('top', Number(e.target.value))}
        />
      </div>
      {!isLine && (
        <div style={{ ...panelRowStyle, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          <span style={{ ...panelLabelStyle, width: 24, marginBottom: 0 }}>W</span>
          <input
            style={panelCenteredInputStyle}
            type="number"
            value={Math.round(element.width)}
            onChange={(e) => update('width', Number(e.target.value))}
          />
          <span style={{ ...panelLabelStyle, width: 24, marginBottom: 0 }}>H</span>
          <input
            style={panelCenteredInputStyle}
            type="number"
            value={Math.round(element.height)}
            onChange={(e) => update('height', Number(e.target.value))}
          />
        </div>
      )}
      {!isLine && 'rotate' in element && (
        <div style={{ ...panelRowStyle, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          <span style={{ ...panelLabelStyle, width: 24, marginBottom: 0 }}>R</span>
          <input
            style={panelCenteredInputStyle}
            type="number"
            value={Math.round(element.rotate || 0)}
            onChange={(e) => update('rotate', Number(e.target.value))}
          />
          <span style={{ ...panelSubtleTextStyle, fontSize: 11 }}>deg</span>
        </div>
      )}
    </div>
  )
}

export default ElementPositionPanel
