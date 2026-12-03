/**
 * LaTeX style panel for editing formula content and color
 */
import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideLatexElement } from '../../types'
import {
  panelColorInputStyle,
  panelInputStyle,
  panelLabelStyle,
  panelRowStyle,
  panelSubtleTextStyle,
  panelTitleStyle
} from './panelTheme'

interface Props {
  element: SlideLatexElement
}

const LatexStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)
  const [latexInput, setLatexInput] = useState(element.latex || '')

  const update = useCallback(
    (props: Partial<SlideLatexElement>) => {
      useHistoryStore.getState().pushSnapshot()
      updateElement({ id: element.id, props: props as any })
    },
    [element.id, updateElement]
  )

  const handleLatexSubmit = useCallback(() => {
    const val = latexInput.trim()
    if (val && val !== element.latex) {
      update({ latex: val })
    }
  }, [latexInput, element.latex, update])

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.latex.title')}</div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.latex.formula')}</div>
        <textarea
          style={{
            ...panelInputStyle,
            padding: '6px 8px',
            fontFamily: 'monospace',
            resize: 'vertical',
            minHeight: 60
          }}
          value={latexInput}
          onChange={(e) => setLatexInput(e.target.value)}
          onBlur={handleLatexSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.ctrlKey) handleLatexSubmit()
          }}
          placeholder={t('report.latex.placeholder')}
        />
        <div style={{ ...panelSubtleTextStyle, marginTop: 2 }}>{t('report.latex.apply_hint')}</div>
      </div>
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.common.color')}</div>
          <input
            type="color"
            value={element.color || '#000000'}
            onChange={(e) => update({ color: e.target.value })}
            style={panelColorInputStyle}
          />
        </div>
      </div>
    </div>
  )
}

export default LatexStylePanel
