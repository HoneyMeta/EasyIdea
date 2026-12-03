import type { ProjectAssetRef } from '@renderer/types/easyidea'

/**
 * AI slide generation types
 */

// ============ AI Output Types ============

export interface AISlideCover {
  type: 'cover'
  data: {
    title: string
    text: string
  }
}

export interface AISlideContents {
  type: 'contents'
  data: {
    items: string[]
  }
  offset?: number
}

export interface AISlideTransition {
  type: 'transition'
  data: {
    title: string
    text: string
  }
}

export interface AISlideContent {
  type: 'content'
  data: {
    title: string
    items: {
      title: string
      text: string
    }[]
  }
  offset?: number
}

export interface AISlideEnd {
  type: 'end'
}

export interface AISlideChart {
  type: 'chart'
  data: {
    title: string
    chartType: 'bar' | 'column' | 'line' | 'pie' | 'ring' | 'area' | 'radar'
    labels: string[]
    legends: string[]
    series: number[][]
    description?: string
  }
}

export interface AISlideTable {
  type: 'table'
  data: {
    title: string
    headers: string[]
    rows: string[][]
    description?: string
  }
}

export interface AISlideSvg {
  type: 'svg'
  data: {
    title: string
    svg: string
    description?: string
  }
}

export interface AISlideFigure {
  type: 'figure'
  data: {
    title: string
    imagePath: string
    asset?: ProjectAssetRef
    datahubId?: string
    caption?: string
    description?: string
  }
}

// ============ Diagram Types ============

export interface DiagramNode {
  id: string
  label: string
  group?: string
  style?: 'default' | 'primary' | 'secondary' | 'accent' | 'muted'
  shape?: 'rect' | 'rounded' | 'diamond' | 'ellipse' | 'cylinder'
}

export interface DiagramEdge {
  from: string
  to: string
  label?: string
  style?: 'solid' | 'dashed' | 'dotted'
  direction?: 'forward' | 'back' | 'both' | 'none'
}

export interface DiagramGroup {
  id: string
  label: string
  style?: 'default' | 'primary' | 'secondary' | 'accent'
  parent?: string
}

export interface DiagramData {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
  groups?: DiagramGroup[]
  direction?: 'TB' | 'LR'
}

export interface AISlideDiagram {
  type: 'diagram'
  data: {
    title: string
    diagram: DiagramData
    description?: string
  }
}

export type AISlide =
  | AISlideCover
  | AISlideContents
  | AISlideTransition
  | AISlideContent
  | AISlideChart
  | AISlideTable
  | AISlideSvg
  | AISlideFigure
  | AISlideDiagram
  | AISlideEnd

export interface AISlideGenerationResult {
  slides: AISlide[]
}

export interface AISlideGenerationOptions {
  topic: string
  language?: string
  slideCount?: number
  style?: string
  projectContext?: string
  projectId?: string
}
