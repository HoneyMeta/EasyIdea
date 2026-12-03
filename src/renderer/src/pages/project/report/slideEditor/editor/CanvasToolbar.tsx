/**
 * Canvas insert toolbar with dropdown menus for shapes, charts, table grid picker
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DEFAULT_CHART_DATA } from '../configs/charts'
import { BASIC_SHAPES } from '../configs/shapes'
import { useCreateElement } from '../hooks/useCreateElement'
import type { ChartType } from '../types'

const toolBtnStyle: React.CSSProperties = {
  padding: '6px 10px',
  border: '1px solid var(--color-border)',
  borderRadius: 4,
  backgroundColor: 'var(--color-background)',
  cursor: 'pointer',
  fontSize: 12,
  color: 'var(--color-text)',
  whiteSpace: 'nowrap',
  position: 'relative'
}

const dropdownStyle: React.CSSProperties = {
  position: 'absolute',
  top: '100%',
  left: 0,
  marginTop: 4,
  backgroundColor: 'var(--color-background)',
  border: '1px solid var(--color-border)',
  borderRadius: 6,
  boxShadow: '0 10px 24px rgba(0,0,0,0.22)',
  zIndex: 100,
  minWidth: 140,
  padding: '4px 0'
}

const dropItemStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '6px 12px',
  border: 'none',
  backgroundColor: 'transparent',
  cursor: 'pointer',
  fontSize: 12,
  color: 'var(--color-text)',
  textAlign: 'left',
  whiteSpace: 'nowrap'
}

const CHART_TYPES: { type: ChartType; labelKey: string }[] = [
  { type: 'bar', labelKey: 'report.chart.type.bar' },
  { type: 'column', labelKey: 'report.chart.type.column' },
  { type: 'line', labelKey: 'report.chart.type.line' },
  { type: 'area', labelKey: 'report.chart.type.area' },
  { type: 'pie', labelKey: 'report.chart.type.pie' },
  { type: 'ring', labelKey: 'report.chart.type.ring' },
  { type: 'radar', labelKey: 'report.chart.type.radar' },
  { type: 'scatter', labelKey: 'report.chart.type.scatter' }
]

function useDropdown() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])
  return { open, setOpen, ref }
}

const GRID_MAX = 8

/** Table grid picker - hover to select rows x cols */
const TableGridPicker: React.FC<{ onInsert: (rows: number, cols: number) => void }> = ({ onInsert }) => {
  const { t } = useTranslation()
  const [hoverRow, setHoverRow] = useState(0)
  const [hoverCol, setHoverCol] = useState(0)

  return (
    <div style={{ padding: 8 }}>
      <div style={{ fontSize: 12, color: 'var(--color-text-2)', marginBottom: 6, textAlign: 'center' }}>
        {hoverRow > 0 ? `${hoverRow} × ${hoverCol}` : t('report.canvas.select_table_size')}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${GRID_MAX}, 20px)`, gap: 2 }}>
        {Array.from({ length: GRID_MAX * GRID_MAX }, (_, i) => {
          const r = Math.floor(i / GRID_MAX) + 1
          const c = (i % GRID_MAX) + 1
          const isHighlighted = r <= hoverRow && c <= hoverCol
          return (
            <div
              key={i}
              style={{
                width: 20,
                height: 20,
                border: '1px solid var(--color-border)',
                borderRadius: 2,
                backgroundColor: isHighlighted ? 'var(--color-primary)' : 'var(--color-background)',
                cursor: 'pointer'
              }}
              onMouseEnter={() => {
                setHoverRow(r)
                setHoverCol(c)
              }}
              onClick={() => onInsert(r, c)}
            />
          )
        })}
      </div>
    </div>
  )
}

const CanvasToolbar: React.FC = () => {
  const { t } = useTranslation()
  const {
    createTextElement,
    createImageElement,
    createShapeElement,
    createChartElement,
    createTableElement,
    createLineElement,
    createLatexElement
  } = useCreateElement()
  const shapeDD = useDropdown()
  const chartDD = useDropdown()
  const tableDD = useDropdown()
  const [latexOpen, setLatexOpen] = useState(false)
  const [latexInput, setLatexInput] = useState('')
  const latexRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!latexOpen) return
    const handler = (e: MouseEvent) => {
      if (latexRef.current && !latexRef.current.contains(e.target as Node)) setLatexOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [latexOpen])

  const handleInsertLatex = useCallback(() => {
    const val = latexInput.trim()
    if (!val) return
    createLatexElement(val)
    setLatexInput('')
    setLatexOpen(false)
  }, [latexInput, createLatexElement])

  const handleInsertImage = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (!file) return
      const reader = new FileReader()
      reader.onload = (ev) => {
        const src = ev.target?.result as string
        const img = new Image()
        img.onload = () => {
          const maxW = 600
          const ratio = img.width / img.height
          const w = Math.min(img.width, maxW)
          const h = w / ratio
          createImageElement(src, w, h)
        }
        img.src = src
      }
      reader.readAsDataURL(file)
    }
    input.click()
  }

  const getChartData = (chartType: ChartType) => {
    if (chartType in DEFAULT_CHART_DATA) return DEFAULT_CHART_DATA[chartType as keyof typeof DEFAULT_CHART_DATA]
    if (chartType === 'column') return DEFAULT_CHART_DATA.bar
    if (chartType === 'area') return DEFAULT_CHART_DATA.line
    if (chartType === 'ring') return DEFAULT_CHART_DATA.pie
    if (chartType === 'radar')
      return {
        labels: ['维度A', '维度B', '维度C', '维度D', '维度E'],
        legends: ['系列1'],
        series: [[80, 60, 90, 70, 50]]
      }
    if (chartType === 'scatter')
      return { labels: ['10', '20', '30', '40', '50'], legends: ['系列1'], series: [[15, 35, 25, 45, 30]] }
    return DEFAULT_CHART_DATA.bar
  }

  return (
    <div
      style={{
        display: 'flex',
        gap: 6,
        padding: '6px 12px',
        borderBottom: '1px solid var(--color-border)',
        backgroundColor: 'var(--color-background-soft)',
        flexShrink: 0
      }}>
      <button type="button" style={toolBtnStyle} onClick={() => createTextElement()}>
        T {t('report.element_type.text')}
      </button>
      <button type="button" style={toolBtnStyle} onClick={handleInsertImage}>
        {t('report.element_type.image')}
      </button>

      {/* Shape dropdown */}
      <div ref={shapeDD.ref} style={{ position: 'relative' }}>
        <button type="button" style={toolBtnStyle} onClick={() => shapeDD.setOpen((v) => !v)}>
          {t('report.element_type.shape')} ▾
        </button>
        {shapeDD.open && (
          <div style={dropdownStyle}>
            {BASIC_SHAPES.map((s) => (
              <button
                type="button"
                key={s.name}
                style={dropItemStyle}
                onMouseEnter={(e) => {
                  ;(e.target as HTMLElement).style.backgroundColor = 'var(--color-list-item-hover)'
                }}
                onMouseLeave={(e) => {
                  ;(e.target as HTMLElement).style.backgroundColor = 'transparent'
                }}
                onClick={() => {
                  createShapeElement(s.path, s.viewBox)
                  shapeDD.setOpen(false)
                }}>
                {s.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Line */}
      <button type="button" style={toolBtnStyle} onClick={() => createLineElement('arrow')}>
        {t('report.element_type.line')}
      </button>

      {/* Chart dropdown */}
      <div ref={chartDD.ref} style={{ position: 'relative' }}>
        <button type="button" style={toolBtnStyle} onClick={() => chartDD.setOpen((v) => !v)}>
          {t('report.element_type.chart')} ▾
        </button>
        {chartDD.open && (
          <div style={dropdownStyle}>
            {CHART_TYPES.map((c) => (
              <button
                type="button"
                key={c.type}
                style={dropItemStyle}
                onMouseEnter={(e) => {
                  ;(e.target as HTMLElement).style.backgroundColor = 'var(--color-list-item-hover)'
                }}
                onMouseLeave={(e) => {
                  ;(e.target as HTMLElement).style.backgroundColor = 'transparent'
                }}
                onClick={() => {
                  createChartElement(c.type, getChartData(c.type))
                  chartDD.setOpen(false)
                }}>
                {t(c.labelKey)}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Table with grid picker */}
      <div ref={tableDD.ref} style={{ position: 'relative' }}>
        <button type="button" style={toolBtnStyle} onClick={() => tableDD.setOpen((v) => !v)}>
          {t('report.element_type.table')} ▾
        </button>
        {tableDD.open && (
          <div style={{ ...dropdownStyle, minWidth: 'auto', padding: 0 }}>
            <TableGridPicker
              onInsert={(rows, cols) => {
                createTableElement(rows, cols)
                tableDD.setOpen(false)
              }}
            />
          </div>
        )}
      </div>

      {/* LaTeX formula */}
      <div ref={latexRef} style={{ position: 'relative' }}>
        <button type="button" style={toolBtnStyle} onClick={() => setLatexOpen((v) => !v)}>
          ƒ {t('report.element_type.latex')}
        </button>
        {latexOpen && (
          <div style={{ ...dropdownStyle, minWidth: 280, padding: 10 }}>
            <div style={{ fontSize: 12, color: 'var(--color-text-2)', marginBottom: 6 }}>
              {t('report.canvas.input_latex')}
            </div>
            <input
              style={{
                width: '100%',
                padding: '6px 8px',
                border: '1px solid var(--color-border)',
                borderRadius: 4,
                fontSize: 12,
                outline: 'none',
                fontFamily: 'monospace',
                backgroundColor: 'var(--color-background)',
                color: 'var(--color-text)'
              }}
              placeholder="E = mc^2"
              value={latexInput}
              onChange={(e) => setLatexInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleInsertLatex()
              }}
              autoFocus
            />
            <div style={{ display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap' }}>
              {['E=mc^2', '\\frac{a}{b}', '\\sum_{i=1}^{n}x_i', '\\int_0^\\infty f(x)dx', '\\sqrt{x^2+y^2}'].map(
                (f) => (
                  <button
                    type="button"
                    key={f}
                    style={{
                      ...dropItemStyle,
                      padding: '3px 6px',
                      fontSize: 11,
                      border: '1px solid var(--color-border)',
                      borderRadius: 3,
                      backgroundColor: 'var(--color-background-soft)'
                    }}
                    onClick={() => {
                      createLatexElement(f)
                      setLatexOpen(false)
                    }}>
                    {f.length > 16 ? f.slice(0, 16) + '…' : f}
                  </button>
                )
              )}
            </div>
            <button
              type="button"
              style={{
                marginTop: 6,
                padding: '4px 12px',
                border: 'none',
                borderRadius: 4,
                backgroundColor: 'var(--color-primary)',
                color: '#fff',
                fontSize: 12,
                cursor: 'pointer',
                width: '100%'
              }}
              onClick={handleInsertLatex}>
              {t('report.canvas.insert_formula')}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default CanvasToolbar
