export type EIPaperAnnotationKind = 'ai_rate' | 'plagiarism' | 'polish'
export type EIPaperAnnotationOrigin = 'report' | 'user'
export type EIPaperRiskLevel = 'safe' | 'low' | 'medium' | 'high'
export type EIPaperAnnotationStatus = 'pending' | 'rewriting' | 'proposal' | 'accepted' | 'reverted' | 'stale'

export interface EIPaperSectionRange {
  id: string
  title: string
  level: number
  parentId: string | null
  order: number
  start: number
  end: number
  markdownStart?: number
  markdownEnd?: number
  lineStart?: number
  lineEnd?: number
}

export interface EIPaperDocxAsset {
  id: string
  fileName: string
  mimeType: string
  sourcePath: string
  dataUrl: string
}

export interface EIPaperAnnotation {
  id: string
  kind: EIPaperAnnotationKind
  origin?: EIPaperAnnotationOrigin
  start: number
  end: number
  sectionId: string | null
  riskLevel: EIPaperRiskLevel
  score: number | null
  sourceExcerpt: string
  status: EIPaperAnnotationStatus
  proposalText?: string
  proposalSummary?: string
  notes?: string
  sourcePath?: string
  createdAt: string
  updatedAt: string
}

export interface EIPaperDocxImportRequest {
  sourcePath: string
  targetDir?: string
  preferredFileName?: string
}

export interface EIPaperDocxImportResult {
  filePath?: string
  title: string
  sourcePath: string
  markdown: string
  bodyText: string
  sections: EIPaperSectionRange[]
  assets: EIPaperDocxAsset[]
  notes: string[]
}

export interface EIPaperReportImportRequest {
  filePath: string
  kind: EIPaperAnnotationKind
  originalText: string
  sourcePath?: string
}

export interface EIPaperReportImportProgress {
  requestId?: string
  step: 'reading' | 'extracting' | 'matching' | 'rendering' | 'done'
  percent: number
  message: string
}

export interface EIPaperReportImportResult {
  sessionId: string
  sourcePath: string
  sourceName: string
  vendor: string
  reportKind: EIPaperAnnotationKind
  overallScore: number | null
  annotations: EIPaperAnnotation[]
  unmatchedBlocks: string[]
  notes: string[]
  reportText: string
}
