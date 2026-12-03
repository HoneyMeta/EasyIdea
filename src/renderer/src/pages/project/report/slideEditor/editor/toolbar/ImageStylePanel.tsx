/**
 * Image style panel
 */
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideImageElement } from '../../types'
import { panelCheckboxLabelStyle, panelInputStyle, panelLabelStyle, panelRowStyle, panelTitleStyle } from './panelTheme'

interface Props {
  element: SlideImageElement
}

const ImageStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const update = (props: Partial<SlideImageElement>) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: props as any })
  }

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.image.title')}</div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.image.radius')}</div>
        <input
          style={panelInputStyle}
          type="number"
          min="0"
          value={element.radius ?? 0}
          onChange={(e) => update({ radius: Number(e.target.value) })}
        />
      </div>
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <label style={panelCheckboxLabelStyle}>
          <input type="checkbox" checked={!!element.flipH} onChange={(e) => update({ flipH: e.target.checked })} />{' '}
          {t('report.image.flip_h')}
        </label>
        <label style={panelCheckboxLabelStyle}>
          <input type="checkbox" checked={!!element.flipV} onChange={(e) => update({ flipV: e.target.checked })} />{' '}
          {t('report.image.flip_v')}
        </label>
      </div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.image.src')}</div>
        <input
          style={panelInputStyle}
          value={element.src}
          onChange={(e) => update({ src: e.target.value })}
          placeholder="URL or base64"
        />
      </div>
    </div>
  )
}

export default ImageStylePanel
