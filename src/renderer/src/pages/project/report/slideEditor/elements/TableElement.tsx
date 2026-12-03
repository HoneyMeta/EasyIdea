/**
 * Table element renderer
 * HTML table with merged cells, theme colors, cell styling
 * Supports inline cell editing when editing=true
 */
import React, { useCallback, useMemo } from 'react'
import tinycolor from 'tinycolor2'

import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'
import type { SlideTableElement, TableCell, TableTheme } from '../types'

interface TableElementProps {
  element: SlideTableElement
  scale?: number
  editing?: boolean
}

function getThemeCellStyle(
  theme: TableTheme | undefined,
  rowIndex: number,
  colIndex: number,
  totalRows: number,
  totalCols: number
): React.CSSProperties {
  if (!theme) return {}
  const { color, rowHeader, rowFooter, colHeader, colFooter } = theme
  const themeColor = tinycolor(color)

  if (rowHeader && rowIndex === 0) {
    return { backgroundColor: themeColor.toHexString(), color: '#fff', fontWeight: 'bold' }
  }
  if (rowFooter && rowIndex === totalRows - 1) {
    return { backgroundColor: themeColor.clone().lighten(15).toHexString(), fontWeight: 'bold' }
  }
  if (colHeader && colIndex === 0) {
    return { backgroundColor: themeColor.clone().lighten(30).toHexString(), fontWeight: 'bold' }
  }
  if (colFooter && colIndex === totalCols - 1) {
    return { backgroundColor: themeColor.clone().lighten(30).toHexString(), fontWeight: 'bold' }
  }
  if (rowIndex % 2 === 1) {
    return { backgroundColor: themeColor.clone().lighten(40).toHexString() }
  }
  return {}
}

function cellStyle(cell: TableCell): React.CSSProperties {
  const s = cell.style
  if (!s) return {}
  return {
    fontWeight: s.bold ? 'bold' : undefined,
    fontStyle: s.em ? 'italic' : undefined,
    textDecoration:
      [s.underline ? 'underline' : '', s.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || undefined,
    color: s.color || undefined,
    backgroundColor: s.backcolor || undefined,
    fontSize: s.fontsize || undefined,
    fontFamily: s.fontname || undefined,
    textAlign: (s.align as React.CSSProperties['textAlign']) || undefined
  }
}

const TableElement: React.FC<TableElementProps> = ({ element, editing = false }) => {
  const { data, outline, theme, colWidths, cellMinHeight } = element
  const totalRows = data.length
  const totalCols = colWidths.length
  const updateElement = useSlideDataStore((s) => s.updateElement)

  const borderStr = useMemo(() => {
    if (!outline?.width) return '1px solid #e0e0e0'
    return `${outline.width}px ${outline.style || 'solid'} ${outline.color || '#e0e0e0'}`
  }, [outline])

  const tableStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    borderCollapse: 'collapse',
    tableLayout: 'fixed',
    border: borderStr
  }

  const handleCellBlur = useCallback(
    (rowIdx: number, colIdx: number, newText: string) => {
      if (data[rowIdx][colIdx].text === newText) return
      useHistoryStore.getState().pushSnapshot()
      const newData = data.map((row, ri) =>
        row.map((cell, ci) => (ri === rowIdx && ci === colIdx ? { ...cell, text: newText } : cell))
      )
      updateElement({ id: element.id, props: { data: newData } as any })
    },
    [data, element.id, updateElement]
  )

  return (
    <table style={tableStyle}>
      <colgroup>
        {colWidths.map((w, i) => (
          <col key={i} style={{ width: `${w * 100}%` }} />
        ))}
      </colgroup>
      <tbody>
        {data.map((row, rowIdx) => (
          <tr key={rowIdx}>
            {row.map((cell, colIdx) => {
              if (cell.colspan === 0 || cell.rowspan === 0) return null
              const themeStyle = getThemeCellStyle(theme, rowIdx, colIdx, totalRows, totalCols)
              const cStyle = cellStyle(cell)
              const tdStyle: React.CSSProperties = {
                border: borderStr,
                padding: '4px 8px',
                minHeight: cellMinHeight,
                verticalAlign: 'middle',
                ...themeStyle,
                ...cStyle
              }
              return (
                <td
                  key={cell.id}
                  colSpan={cell.colspan > 1 ? cell.colspan : undefined}
                  rowSpan={cell.rowspan > 1 ? cell.rowspan : undefined}
                  style={tdStyle}
                  contentEditable={editing}
                  suppressContentEditableWarning
                  onBlur={
                    editing
                      ? (e) => handleCellBlur(rowIdx, colIdx, (e.target as HTMLElement).textContent || '')
                      : undefined
                  }
                  onMouseDown={editing ? (e) => e.stopPropagation() : undefined}>
                  {cell.text}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default TableElement
