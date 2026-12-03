export type IdeaNodeViewMode = 'summary' | 'detail'

export interface IdeaRelatedPaper extends Record<string, unknown> {
  title?: string
  authors?: string[] | string
  year?: string | number
  venue?: string
  abstract?: string
  source?: string
  sourceUrl?: string
  url?: string
  pdfUrl?: string
  doi?: string
  arxiv?: string
  arxivId?: string
  citationCount?: number
}

export interface IdeaNodeBlock extends Record<string, unknown> {
  id: string
  title: string
  summary?: string
  detail?: string
  color?: string
  position?: { x: number; y: number }
  collapsed?: boolean
  children?: IdeaNodeBlock[]
  annotation?: string
  relatedPapers?: Array<string | IdeaRelatedPaper>
  synthetic?: boolean
}

export type IdeaSelectionTarget = { kind: 'node'; nodeId: string } | { kind: 'block'; nodeId: string; blockId: string }

export type IdeaBlockHandleKind = 'source' | 'target'
