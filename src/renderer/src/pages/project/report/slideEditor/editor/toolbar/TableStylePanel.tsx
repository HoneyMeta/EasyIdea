/**
 * Table style panel with theme color, options, and row/col management
 */
import { nanoid } from 'nanoid'
import React from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { SlideTableElement, TableCell, TableTheme } from '../../types'
import {
  panelCheckboxLabelStyle,
  panelColorInputStyle,
  panelLabelStyle,
  panelRowStyle,
  panelSmallButtonStyle,
  panelTitleStyle
} from './panelTheme'

interface Props {
  element: SlideTableElement
}

const DEFAULT_THEME: TableTheme = {
  color: '#4472c4',
  rowHeader: true,
  rowFooter: false,
  colHeader: false,
  colFooter: false
}

const TableStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const update = (props: Partial<SlideTableElement>) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: props as any })
  }

  const theme = element.theme || DEFAULT_THEME
  const rows = element.data.length
  const cols = element.colWidths.length

  const updateTheme = (partial: Partial<TableTheme>) => {
    update({ theme: { ...theme, ...partial } })
  }

  const addRow = () => {
    const newRow: TableCell[] = Array.from({ length: cols }, () => ({
      id: nanoid(10),
      colspan: 1,
      rowspan: 1,
      text: '',
      style: { color: '#333', align: 'center' as const }
    }))
    const newData = [...element.data, newRow]
    update({ data: newData, height: element.height + 40 })
  }

  const removeRow = () => {
    if (rows <= 1) return
    const newData = element.data.slice(0, -1)
    update({ data: newData, height: Math.max(40, element.height - 40) })
  }

  const addCol = () => {
    const newColWidth = 1 / (cols + 1)
    const newColWidths = Array(cols + 1).fill(newColWidth)
    const newData = element.data.map((row) => [
      ...row,
      { id: nanoid(10), colspan: 1, rowspan: 1, text: '', style: { color: '#333', align: 'center' as const } }
    ])
    update({ data: newData, colWidths: newColWidths })
  }

  const removeCol = () => {
    if (cols <= 1) return
    const newColWidth = 1 / (cols - 1)
    const newColWidths = Array(cols - 1).fill(newColWidth)
    const newData = element.data.map((row) => row.slice(0, -1))
    update({ data: newData, colWidths: newColWidths })
  }

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.table.title')}</div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.common.theme_color')}</div>
        <input
          type="color"
          value={theme.color}
          onChange={(e) => updateTheme({ color: e.target.value })}
          style={panelColorInputStyle}
        />
      </div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.table.options')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label style={panelCheckboxLabelStyle}>
            <input
              type="checkbox"
              checked={theme.rowHeader}
              onChange={(e) => updateTheme({ rowHeader: e.target.checked })}
            />{' '}
            {t('report.table.row_header')}
          </label>
          <label style={panelCheckboxLabelStyle}>
            <input
              type="checkbox"
              checked={theme.rowFooter}
              onChange={(e) => updateTheme({ rowFooter: e.target.checked })}
            />{' '}
            {t('report.table.row_footer')}
          </label>
          <label style={panelCheckboxLabelStyle}>
            <input
              type="checkbox"
              checked={theme.colHeader}
              onChange={(e) => updateTheme({ colHeader: e.target.checked })}
            />{' '}
            {t('report.table.col_header')}
          </label>
          <label style={panelCheckboxLabelStyle}>
            <input
              type="checkbox"
              checked={theme.colFooter}
              onChange={(e) => updateTheme({ colFooter: e.target.checked })}
            />{' '}
            {t('report.table.col_footer')}
          </label>
        </div>
      </div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.table.dimensions')}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text)' }}>{t('report.table.rows')}</span>
            <button type="button" style={panelSmallButtonStyle} onClick={removeRow}>
              −
            </button>
            <span style={{ fontSize: 12, minWidth: 16, textAlign: 'center', color: 'var(--color-text)' }}>{rows}</span>
            <button type="button" style={panelSmallButtonStyle} onClick={addRow}>
              +
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text)' }}>{t('report.table.cols')}</span>
            <button type="button" style={panelSmallButtonStyle} onClick={removeCol}>
              −
            </button>
            <span style={{ fontSize: 12, minWidth: 16, textAlign: 'center', color: 'var(--color-text)' }}>{cols}</span>
            <button type="button" style={panelSmallButtonStyle} onClick={addCol}>
              +
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default TableStylePanel
