/**
 * Chart element renderer
 * Uses ECharts for rendering 8 chart types
 */
import { BarChart, LineChart, PieChart, RadarChart, ScatterChart } from 'echarts/charts'
import { GridComponent, LegendComponent, RadarComponent, TitleComponent, TooltipComponent } from 'echarts/components'
import * as echarts from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import React, { useEffect, useMemo, useRef } from 'react'

import type { ChartData, ChartType, SlideChartElement } from '../types'

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  RadarChart,
  ScatterChart,
  TitleComponent,
  TooltipComponent,
  LegendComponent,
  GridComponent,
  RadarComponent,
  CanvasRenderer
])

interface ChartElementProps {
  element: SlideChartElement
  scale?: number
}

function buildChartOption(
  chartType: ChartType,
  data: ChartData,
  themeColors: string[],
  options?: { lineSmooth?: boolean; stack?: boolean },
  textColor?: string,
  lineColor?: string
): echarts.EChartsCoreOption {
  const { labels, legends, series } = data
  const colors = themeColors.length ? themeColors : ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000', '#4472c4', '#70ad47']
  const txtColor = textColor || '#666'
  const gridColor = lineColor || '#eee'

  // Pie / Ring
  if (chartType === 'pie' || chartType === 'ring') {
    const pieData = labels.map((label, i) => ({
      name: label,
      value: series[0]?.[i] ?? 0
    }))
    return {
      color: colors,
      tooltip: { trigger: 'item' },
      legend: { data: labels, textStyle: { color: txtColor }, top: 0 },
      series: [
        {
          type: 'pie',
          radius: chartType === 'ring' ? ['40%', '70%'] : '70%',
          data: pieData,
          label: { color: txtColor }
        }
      ]
    }
  }
  // Radar
  if (chartType === 'radar') {
    const indicator = labels.map((label) => ({ name: label, max: Math.max(...series.flat()) * 1.2 || 100 }))
    return {
      color: colors,
      tooltip: {},
      legend: { data: legends, textStyle: { color: txtColor }, top: 0 },
      radar: {
        indicator,
        shape: 'polygon',
        axisName: { color: txtColor },
        splitArea: { areaStyle: { color: 'transparent' } }
      },
      series: [
        {
          type: 'radar',
          data: legends.map((name, i) => ({ name, value: series[i] || [] }))
        }
      ]
    }
  }

  // Scatter
  if (chartType === 'scatter') {
    return {
      color: colors,
      tooltip: { trigger: 'item' },
      legend: { data: legends, textStyle: { color: txtColor }, top: 0 },
      grid: { left: 40, right: 20, top: 30, bottom: 10 },
      xAxis: { type: 'value', axisLabel: { color: txtColor }, splitLine: { lineStyle: { color: gridColor } } },
      yAxis: { type: 'value', axisLabel: { color: txtColor }, splitLine: { lineStyle: { color: gridColor } } },
      series: legends.map((name, i) => ({
        name,
        type: 'scatter' as const,
        data: (series[i] || []).map((v, j) => [labels[j] ? Number(labels[j]) || j : j, v])
      }))
    }
  }

  // Bar, Column, Line, Area (cartesian)
  const isHorizontal = chartType === 'bar'
  const isArea = chartType === 'area'
  const seriesType = chartType === 'line' || chartType === 'area' ? 'line' : 'bar'

  const categoryAxis: echarts.EChartsCoreOption['xAxis'] = {
    type: 'category',
    data: labels,
    axisLabel: { color: txtColor },
    axisLine: { lineStyle: { color: gridColor } }
  }
  const valueAxis: echarts.EChartsCoreOption['yAxis'] = {
    type: 'value',
    axisLabel: { color: txtColor },
    splitLine: { lineStyle: { color: gridColor } }
  }

  return {
    color: colors,
    tooltip: { trigger: 'axis' },
    legend: { data: legends, textStyle: { color: txtColor }, top: 0 },
    grid: { left: 40, right: 20, top: 30, bottom: 10 },
    xAxis: isHorizontal ? valueAxis : categoryAxis,
    yAxis: isHorizontal ? categoryAxis : valueAxis,
    series: legends.map((name, i) => ({
      name,
      type: seriesType as 'bar' | 'line',
      data: series[i] || [],
      smooth: options?.lineSmooth ?? false,
      stack: options?.stack ? 'total' : undefined,
      areaStyle: isArea ? {} : undefined
    }))
  }
}

const ChartElement: React.FC<ChartElementProps> = ({ element }) => {
  const chartRef = useRef<HTMLDivElement>(null)
  const instanceRef = useRef<echarts.ECharts | null>(null)

  const option = useMemo(
    () =>
      buildChartOption(
        element.chartType,
        element.data,
        element.themeColors,
        element.options,
        element.textColor,
        element.lineColor
      ),
    [element.chartType, element.data, element.themeColors, element.options, element.textColor, element.lineColor]
  )

  // Initialize chart instance on mount
  useEffect(() => {
    if (!chartRef.current) return
    const chart = echarts.init(chartRef.current)
    instanceRef.current = chart

    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(chartRef.current)

    return () => {
      ro.disconnect()
      chart.dispose()
      instanceRef.current = null
    }
  }, [])

  // Update chart option when it changes (reuse instance, notMerge to fully replace)
  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.setOption(option, { notMerge: true })
    }
  }, [option])

  const containerStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    backgroundColor: element.fill || undefined,
    border: element.outline?.width
      ? `${element.outline.width}px ${element.outline.style || 'solid'} ${element.outline.color || '#000'}`
      : undefined
  }

  return <div ref={chartRef} style={containerStyle} />
}

export default ChartElement
