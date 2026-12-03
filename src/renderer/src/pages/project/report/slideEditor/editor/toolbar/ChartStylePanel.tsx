/**
 * Chart style panel with data editing
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useHistoryStore } from '../../historyStore'
import { useSlideDataStore } from '../../slideDataStore'
import type { ChartData, ChartType, SlideChartElement } from '../../types'
import {
  panelCardStyle,
  panelColorInputStyle,
  panelCompactInputStyle,
  panelDangerButtonStyle,
  panelLabelStyle,
  panelPrimaryButtonStyle,
  panelRowStyle,
  panelSelectStyle,
  panelSmallButtonStyle,
  panelTitleStyle
} from './panelTheme'

interface Props {
  element: SlideChartElement
}

const colorStyle: React.CSSProperties = { ...panelColorInputStyle, width: 24 }

const CHART_TYPES: { value: ChartType; labelKey: string }[] = [
  { value: 'bar', labelKey: 'report.chart.type.bar' },
  { value: 'column', labelKey: 'report.chart.type.column' },
  { value: 'line', labelKey: 'report.chart.type.line' },
  { value: 'area', labelKey: 'report.chart.type.area' },
  { value: 'pie', labelKey: 'report.chart.type.pie' },
  { value: 'ring', labelKey: 'report.chart.type.ring' },
  { value: 'radar', labelKey: 'report.chart.type.radar' },
  { value: 'scatter', labelKey: 'report.chart.type.scatter' }
]

const ChartStylePanel: React.FC<Props> = ({ element }) => {
  const { t } = useTranslation()
  const updateElement = useSlideDataStore((s) => s.updateElement)
  const [editing, setEditing] = useState(false)
  const [editData, setEditData] = useState<ChartData>(() => ({ ...element.data }))

  const update = (props: Partial<SlideChartElement>) => {
    useHistoryStore.getState().pushSnapshot()
    updateElement({ id: element.id, props: props as any })
  }

  const startEdit = () => {
    setEditData({
      labels: [...element.data.labels],
      legends: [...element.data.legends],
      series: element.data.series.map((s) => [...s])
    })
    setEditing(true)
  }

  const applyEdit = () => {
    update({ data: editData })
    setEditing(false)
  }

  const updateLabel = (i: number, val: string) => {
    const labels = [...editData.labels]
    labels[i] = val
    setEditData({ ...editData, labels })
  }

  const updateLegend = (i: number, val: string) => {
    const legends = [...editData.legends]
    legends[i] = val
    setEditData({ ...editData, legends })
  }

  const updateSeriesValue = (si: number, vi: number, val: number) => {
    const series = editData.series.map((s) => [...s])
    series[si][vi] = val
    setEditData({ ...editData, series })
  }

  const addCategory = () => {
    const labels = [...editData.labels, `类别${editData.labels.length + 1}`]
    const series = editData.series.map((s) => [...s, 0])
    setEditData({ ...editData, labels, series })
  }

  const removeCategory = (i: number) => {
    if (editData.labels.length <= 1) return
    const labels = editData.labels.filter((_, idx) => idx !== i)
    const series = editData.series.map((s) => s.filter((_, idx) => idx !== i))
    setEditData({ ...editData, labels, series })
  }

  const addSeries = () => {
    const legends = [...editData.legends, `系列${editData.legends.length + 1}`]
    const series = [...editData.series, Array(editData.labels.length).fill(0)]
    setEditData({ ...editData, legends, series })
  }

  const removeSeries = (i: number) => {
    if (editData.legends.length <= 1) return
    const legends = editData.legends.filter((_, idx) => idx !== i)
    const series = editData.series.filter((_, idx) => idx !== i)
    setEditData({ ...editData, legends, series })
  }

  return (
    <div>
      <div style={panelTitleStyle}>{t('report.chart.title')}</div>
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.chart.type_label')}</div>
        <select
          style={panelSelectStyle}
          value={element.chartType}
          onChange={(e) => update({ chartType: e.target.value as ChartType })}>
          {CHART_TYPES.map((ct) => (
            <option key={ct.value} value={ct.value}>
              {t(ct.labelKey)}
            </option>
          ))}
        </select>
      </div>

      {/* Theme colors */}
      <div style={panelRowStyle}>
        <div style={panelLabelStyle}>{t('report.chart.series_colors')}</div>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {(element.themeColors || []).map((color, i) => (
            <input
              key={i}
              type="color"
              value={color}
              style={colorStyle}
              onChange={(e) => {
                const newColors = [...(element.themeColors || [])]
                newColors[i] = e.target.value
                update({ themeColors: newColors })
              }}
            />
          ))}
        </div>
      </div>

      {/* Background and text color */}
      <div style={{ display: 'flex', gap: 8, ...panelRowStyle }}>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.chart.background')}</div>
          <input
            type="color"
            value={element.fill || '#ffffff'}
            onChange={(e) => update({ fill: e.target.value })}
            style={colorStyle}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={panelLabelStyle}>{t('report.chart.text_color')}</div>
          <input
            type="color"
            value={element.textColor || '#666666'}
            onChange={(e) => update({ textColor: e.target.value })}
            style={colorStyle}
          />
        </div>
      </div>

      {!editing ? (
        <>
          <div style={panelRowStyle}>
            <div style={panelLabelStyle}>
              {t('report.chart.data_summary', {
                categories: element.data.labels.length,
                series: element.data.legends.length
              })}
            </div>
            <button type="button" style={{ ...panelSmallButtonStyle, width: '100%' }} onClick={startEdit}>
              {t('report.chart.edit_data')}
            </button>
          </div>
        </>
      ) : (
        <div style={panelCardStyle}>
          <div style={{ ...panelLabelStyle, fontWeight: 600 }}>{t('report.chart.category_labels')}</div>
          {editData.labels.map((label, i) => (
            <div key={i} style={{ display: 'flex', gap: 4, marginBottom: 3 }}>
              <input
                style={{ ...panelCompactInputStyle, flex: 1 }}
                value={label}
                onChange={(e) => updateLabel(i, e.target.value)}
              />
              <button
                type="button"
                style={{ ...panelDangerButtonStyle, padding: '2px 6px' }}
                onClick={() => removeCategory(i)}>
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            style={{ ...panelSmallButtonStyle, marginBottom: 8, marginTop: 2 }}
            onClick={addCategory}>
            {t('report.chart.add_category')}
          </button>

          {editData.legends.map((legend, si) => (
            <div key={si} style={{ marginBottom: 6 }}>
              <div style={{ display: 'flex', gap: 4, marginBottom: 3 }}>
                <input
                  style={{ ...panelCompactInputStyle, flex: 1, fontWeight: 600 }}
                  value={legend}
                  onChange={(e) => updateLegend(si, e.target.value)}
                />
                <button
                  type="button"
                  style={{ ...panelDangerButtonStyle, padding: '2px 6px' }}
                  onClick={() => removeSeries(si)}>
                  ×
                </button>
              </div>
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                {editData.series[si]?.map((val, vi) => (
                  <input
                    key={vi}
                    style={{ ...panelCompactInputStyle, width: 50 }}
                    type="number"
                    value={val}
                    onChange={(e) => updateSeriesValue(si, vi, Number(e.target.value))}
                  />
                ))}
              </div>
            </div>
          ))}
          <button type="button" style={{ ...panelSmallButtonStyle, marginBottom: 8 }} onClick={addSeries}>
            {t('report.chart.add_series')}
          </button>

          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" style={panelSmallButtonStyle} onClick={() => setEditing(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" style={panelPrimaryButtonStyle} onClick={applyEdit}>
              {t('report.common.apply')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default ChartStylePanel
