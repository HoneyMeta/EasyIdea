import type { EIPaperAnnotationKind, EIPaperAnnotationStatus, EIPaperRiskLevel } from './eipaper'

export type WritingDocxReviewKind = EIPaperAnnotationKind
export type WritingDocxReviewStatus = EIPaperAnnotationStatus | 'active' | 'resolved'

export type WritingDocxAnchorKind = 'comment' | 'revision' | 'selection' | 'text' | 'paragraph' | 'runtime-selection'

export type WritingDocxContentKind =
  | 'plainText'
  | 'equation'
  | 'equationInTable'
  | 'tableCell'
  | 'tableRange'
  | 'image'
  | 'field'
  | 'toc'
  | 'headerFooter'
  | 'unknownComplex'

export interface WritingDocxTableContext {
  cellText?: string
  columnIndex?: number
  inTable: boolean
  neighborCells?: Array<{
    columnIndex: number
    rowIndex: number
    text: string
  }>
  rowIndex?: number
  selectedCellCount?: number
  tableIndex?: number
}

export interface WritingDocxEquationContext {
  equationFormatHint?: 'latex' | 'mathml' | 'unicode'
  equationLayoutKind?: 'inline' | 'display' | 'numbered' | 'table-numbered' | 'unknown'
  equationNumberText?: string
  equationTextPreview?: string
  hasEquation: boolean
  mathObjectDetected?: boolean
}

export interface WritingDocxAnchor {
  commentId?: string
  kind: WritingDocxAnchorKind
  paragraphIndex?: number
  range?: {
    end: number
    start: number
  }
  revisionId?: string
  runtimeSelectionId?: string
  text?: string
}

export interface WritingDocxSelectionSnapshot {
  after: string
  anchor?: WritingDocxAnchor
  before: string
  contentKind?: WritingDocxContentKind
  equationContext?: WritingDocxEquationContext
  forbiddenActions?: string[]
  range: {
    end: number
    start: number
  }
  recommendedAction?: string
  source?: string
  structureWarnings?: string[]
  tableContext?: WritingDocxTableContext
  text: string
}

export interface FileExternalBinaryReadResult {
  filePath: string
  data: Uint8Array
  size: number
  mtimeMs: number
}

export interface FileExternalBinaryWriteResult {
  success: true
  filePath: string
  size: number
}

export interface WritingDocxMigrationRequest {
  sourcePath: string
  targetDir?: string
  preferredFileName?: string
}

export interface WritingDocxMigrationResult {
  success: boolean
  sourcePath: string
  outputPath?: string
  notesPath?: string
  migratedAnnotationCount: number
  unmappedAnnotationCount: number
  warningCount: number
  warnings?: string[]
}

export interface WritingDocxReviewTarget {
  id: string
  filePath: string
  kind: WritingDocxReviewKind
  status: WritingDocxReviewStatus
  range?: {
    end: number
    start: number
  }
  text: string
  before?: string
  after?: string
  comment?: string
  score?: number | null
  riskLevel?: EIPaperRiskLevel
  sourcePath?: string
  sourceExcerpt?: string
  anchor?: WritingDocxAnchor
  selectionSnapshot?: WritingDocxSelectionSnapshot
  batchId?: string
  commentId?: string
  revisionId?: string
  revisionState?: 'none' | 'pending' | 'accepted' | 'rejected'
  proposalSummary?: string
  proposalText?: string
  previewState?: 'none' | 'pending' | 'applied' | 'cleared'
  createdAt?: string
  updatedAt?: string
  metadata?: Record<string, unknown>
}

export interface WritingDocxReportImportRequest {
  filePath: string
  reportPath: string
  kind: WritingDocxReviewKind
  originalText: string
}

export interface WritingDocxReportImportResult {
  success: boolean
  filePath: string
  reportPath: string
  reportKind: WritingDocxReviewKind
  targets: WritingDocxReviewTarget[]
  unmatchedBlocks: string[]
  notes: string[]
  reportText?: string
}
