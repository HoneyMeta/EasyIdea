/**
 * Chart configuration - preset chart data and color themes
 */
import type { ChartData, ChartType } from '../types'

export const CHART_THEME_COLORS = [
  ['#5b9bd5', '#ed7d31', '#a5a5a5', '#ffc000', '#4472c4', '#70ad47', '#264478', '#9b57a0', '#636363', '#eb7e3a'],
  ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9b57a0', '#636363', '#eb7e3a'],
  ['#7b7b7b', '#919191', '#a5a5a5', '#b9b9b9', '#cdcdcd', '#e1e1e1', '#757575', '#8a8a8a', '#9e9e9e', '#b3b3b3'],
  ['#76b7b2', '#e15759', '#f28e2b', '#4e79a7', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac'],
  ['#e41a1c', '#377eb8', '#4daf4a', '#984ea3', '#ff7f00', '#ffff33', '#a65628', '#f781bf', '#999999', '#66c2a5'],
  ['#1f77b4', '#ff7f0e', '#2ca02c', '#d62728', '#9467bd', '#8c564b', '#e377c2', '#7f7f7f', '#bcbd22', '#17becf']
]

export const DEFAULT_CHART_DATA: Record<ChartType, ChartData> = {
  bar: {
    labels: ['类别A', '类别B', '类别C', '类别D'],
    legends: ['系列1'],
    series: [[30, 50, 20, 40]]
  },
  column: {
    labels: ['类别A', '类别B', '类别C', '类别D'],
    legends: ['系列1'],
    series: [[30, 50, 20, 40]]
  },
  line: {
    labels: ['1月', '2月', '3月', '4月', '5月'],
    legends: ['系列1'],
    series: [[10, 30, 20, 50, 40]]
  },
  area: {
    labels: ['1月', '2月', '3月', '4月', '5月'],
    legends: ['系列1', '系列2'],
    series: [
      [10, 30, 20, 50, 40],
      [20, 15, 35, 25, 45]
    ]
  },
  pie: {
    labels: ['部分A', '部分B', '部分C', '部分D'],
    legends: ['系列1'],
    series: [[35, 25, 20, 20]]
  },
  ring: {
    labels: ['部分A', '部分B', '部分C', '部分D'],
    legends: ['系列1'],
    series: [[35, 25, 20, 20]]
  },
  radar: {
    labels: ['维度A', '维度B', '维度C', '维度D', '维度E'],
    legends: ['系列1'],
    series: [[80, 60, 90, 70, 50]]
  },
  scatter: {
    labels: ['10', '20', '30', '40', '50'],
    legends: ['系列1'],
    series: [[15, 35, 25, 45, 30]]
  }
}
