/**
 * Hook for creating new elements
 */
import { nanoid } from 'nanoid'
import { useCallback } from 'react'

import { useEditorStateStore } from '../editorStateStore'
import { useHistoryStore } from '../historyStore'
import { useSlideDataStore } from '../slideDataStore'
import type {
  ChartData,
  ChartType,
  SlideChartElement,
  SlideElement,
  SlideImageElement,
  SlideLatexElement,
  SlideLineElement,
  SlideShapeElement,
  SlideTableElement,
  SlideTextElement,
  TableCell
} from '../types'

export function useCreateElement() {
  const addElement = useSlideDataStore((s) => s.addElement)
  const setActiveElementIdList = useEditorStateStore((s) => s.setActiveElementIdList)

  const createTextElement = useCallback(
    (opts?: { left?: number; top?: number; width?: number; height?: number; content?: string }) => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideTextElement = {
        id: nanoid(10),
        type: 'text',
        left: opts?.left ?? 100,
        top: opts?.top ?? 100,
        width: opts?.width ?? 400,
        height: opts?.height ?? 80,
        rotate: 0,
        content: opts?.content || '<p>双击编辑文字</p>',
        defaultFontName: 'Microsoft YaHei',
        defaultColor: '#333',
        lineHeight: 1.5
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createImageElement = useCallback(
    (src: string, width = 400, height = 300) => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideImageElement = {
        id: nanoid(10),
        type: 'image',
        left: 100,
        top: 100,
        width,
        height,
        rotate: 0,
        fixedRatio: true,
        src
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createShapeElement = useCallback(
    (path: string, viewBox: [number, number]) => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideShapeElement = {
        id: nanoid(10),
        type: 'shape',
        left: 100,
        top: 100,
        width: 200,
        height: 200,
        rotate: 0,
        viewBox,
        path,
        fixedRatio: false,
        fill: '#4472c4'
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createChartElement = useCallback(
    (chartType: ChartType, data: ChartData) => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideChartElement = {
        id: nanoid(10),
        type: 'chart',
        left: 100,
        top: 100,
        width: 500,
        height: 350,
        rotate: 0,
        chartType,
        data,
        themeColors: ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47']
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createTableElement = useCallback(
    (rows = 4, cols = 4) => {
      useHistoryStore.getState().pushSnapshot()
      const data: TableCell[][] = []
      for (let r = 0; r < rows; r++) {
        const row: TableCell[] = []
        for (let c = 0; c < cols; c++) {
          row.push({
            id: nanoid(10),
            colspan: 1,
            rowspan: 1,
            text: r === 0 ? `标题${c + 1}` : '',
            style:
              r === 0
                ? { bold: true, color: '#ffffff', backcolor: '#4472c4', align: 'center' }
                : { color: '#333', backcolor: r % 2 === 0 ? '#f8f9fa' : '#ffffff', align: 'center' }
          })
        }
        data.push(row)
      }
      const colWidth = 1 / cols
      const el: SlideTableElement = {
        id: nanoid(10),
        type: 'table',
        left: 100,
        top: 100,
        width: 600,
        height: rows * 40,
        rotate: 0,
        data,
        colWidths: Array(cols).fill(colWidth),
        cellMinHeight: 36,
        outline: { width: 1, style: 'solid', color: '#d1d5db' },
        theme: { color: '#4472c4', rowHeader: true, rowFooter: false, colHeader: false, colFooter: false }
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createLineElement = useCallback(
    (lineType: 'straight' | 'arrow' = 'arrow') => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideLineElement = {
        id: nanoid(10),
        type: 'line',
        left: 100,
        top: 200,
        width: 300,
        start: [0, 0],
        end: [300, 0],
        style: 'solid',
        color: '#4472c4',
        points: lineType === 'arrow' ? ['', 'arrow'] : ['', '']
      }
      addElement(el as SlideElement)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  const createLatexElement = useCallback(
    (latex = 'E = mc^2') => {
      useHistoryStore.getState().pushSnapshot()
      const el: SlideLatexElement = {
        id: nanoid(10),
        type: 'latex',
        left: 100,
        top: 100,
        width: 300,
        height: 80,
        rotate: 0,
        latex,
        color: '#000'
      }
      addElement(el)
      setActiveElementIdList([el.id])
      return el
    },
    [addElement, setActiveElementIdList]
  )

  return {
    createTextElement,
    createImageElement,
    createShapeElement,
    createChartElement,
    createTableElement,
    createLineElement,
    createLatexElement
  }
}
