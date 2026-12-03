export interface PdfPreviewClickPayload {
  pageNumber: number
  x: number
  y: number
}

export interface PdfPreviewNavigationTarget {
  pageNumber: number
  relativeX?: number
  relativeY?: number
  alignX?: number
  alignY?: number
  behavior?: ScrollBehavior
  highlightBlockIds?: string[]
  highlightMode?: 'navigation' | 'selection'
}

export interface PdfPreviewSelectionRect {
  left: number
  top: number
  width: number
  height: number
}

export interface PdfPreviewSelectionPayload extends PdfPreviewClickPayload {
  text: string
  rects: PdfPreviewSelectionRect[]
}

export interface PdfSemanticActionItem {
  key: string
  label: string
}

export interface PdfSemanticBlockRecord {
  id: string
  pageNumber: number
  label: string
  labelDisplayName: string
  order?: number | null
  text: string
  markdown: string
  rects: PdfPreviewSelectionRect[]
}

export interface PdfPreviewSentenceHighlight {
  blockId: string
  pageNumber: number
  sentenceIndex: number
  text: string
  rects: PdfPreviewSelectionRect[]
}

export interface PdfReadingNoteBadgeConfig {
  title: string
  color: string
  icon: string
  size: 'small' | 'medium' | 'large'
  showTitle: boolean
  panelPlacement?: 'left' | 'right' | 'top' | 'bottom'
  position?: {
    x: number
    y: number
  }
}

export type PdfReadingNoteBadgePatch = Partial<PdfReadingNoteBadgeConfig>

export interface PdfReadingNoteMarker {
  id: string
  noteId: string
  pageNumber: number
  blockIds: string[]
  rects: PdfPreviewSelectionRect[]
  title: string
  preview?: string
  badge: PdfReadingNoteBadgeConfig
}

export interface PdfAnnotationComment {
  id: string
  content: string
  createdAt: string
  updatedAt?: string
}

export type PdfAnnotationApplyState = 'idle' | 'applying'

export interface PdfAnnotationRecord extends PdfPreviewClickPayload {
  id: string
  pdfPath: string
  text: string
  rects: PdfPreviewSelectionRect[]
  anchorKey: string
  sourceLabel: string
  sourceInputPath?: string | null
  sourceLine?: number | null
  comments: PdfAnnotationComment[]
  applyState?: PdfAnnotationApplyState
  createdAt: string
  updatedAt: string
}

export interface PdfAiChangeRecord extends PdfPreviewClickPayload {
  id: string
  pdfPath: string
  text: string
  rects: PdfPreviewSelectionRect[]
  anchorKey: string
  sourceLabel: string
  sourceInputPath?: string | null
  sourceLine?: number | null
  annotationId?: string | null
  summary: string
  details?: string
  createdAt: string
  updatedAt: string
}
