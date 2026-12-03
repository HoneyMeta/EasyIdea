import type { PdfAnnotationCommitChange } from '@shared/writingPdfPreview'
import { v4 as uuid } from 'uuid'

import type {
  PdfAiChangeRecord,
  PdfAnnotationComment,
  PdfAnnotationRecord,
  PdfPreviewSelectionPayload
} from './pdfPreviewTypes'

function normalizePdfPath(filePath: string | null | undefined): string {
  return String(filePath || '')
    .replace(/\//g, '\\')
    .trim()
    .toLowerCase()
}

function round(value: number, digits = 3): number {
  return Number(value.toFixed(digits))
}

export function buildPdfAnnotationAnchorKey(
  payload: PdfPreviewSelectionPayload,
  sourceInputPath?: string | null,
  sourceLine?: number | null
): string {
  if (sourceInputPath && sourceLine) {
    return `source:${normalizePdfPath(sourceInputPath)}:${sourceLine}`
  }

  const firstRect = payload.rects.find((rect) => rect.width > 0 || rect.height > 0)
  if (firstRect) {
    return [
      'rect',
      payload.pageNumber,
      round(firstRect.left),
      round(firstRect.top),
      round(firstRect.width),
      round(firstRect.height)
    ].join(':')
  }

  return ['point', payload.pageNumber, round(payload.x, 1), round(payload.y, 1), payload.text.trim().slice(0, 80)].join(
    ':'
  )
}

export function parsePdfAnnotationsJson(json: string | null | undefined): PdfAnnotationRecord[] {
  if (!json?.trim()) {
    return []
  }

  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as PdfAnnotationRecord[]) : []
  } catch {
    return []
  }
}

export function serializePdfAnnotations(records: PdfAnnotationRecord[]): string | undefined {
  if (!records.length) {
    return undefined
  }

  return JSON.stringify(records)
}

export function parsePdfAiChangesJson(json: string | null | undefined): PdfAiChangeRecord[] {
  if (!json?.trim()) {
    return []
  }

  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? (parsed as PdfAiChangeRecord[]) : []
  } catch {
    return []
  }
}

export function serializePdfAiChanges(records: PdfAiChangeRecord[]): string | undefined {
  if (!records.length) {
    return undefined
  }

  return JSON.stringify(records)
}

export function filterPdfAnnotationsByPath(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)
  if (!normalizedPath) {
    return []
  }

  return records.filter((record) => normalizePdfPath(record.pdfPath) === normalizedPath)
}

export function filterPdfAiChangesByPath(
  records: PdfAiChangeRecord[],
  pdfPath: string | null | undefined
): PdfAiChangeRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)
  if (!normalizedPath) {
    return []
  }

  return records.filter((record) => normalizePdfPath(record.pdfPath) === normalizedPath)
}

export function upsertPdfAnnotation(
  records: PdfAnnotationRecord[],
  nextRecord: PdfAnnotationRecord
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(nextRecord.pdfPath)
  const nextIndex = records.findIndex(
    (record) => normalizePdfPath(record.pdfPath) === normalizedPath && record.anchorKey === nextRecord.anchorKey
  )

  if (nextIndex === -1) {
    return [...records, nextRecord]
  }

  const existing = records[nextIndex]
  const merged: PdfAnnotationRecord = {
    ...existing,
    text: nextRecord.text || existing.text,
    rects: nextRecord.rects.length ? nextRecord.rects : existing.rects,
    x: nextRecord.x,
    y: nextRecord.y,
    sourceLabel: nextRecord.sourceLabel || existing.sourceLabel,
    sourceInputPath: nextRecord.sourceInputPath ?? existing.sourceInputPath,
    sourceLine: nextRecord.sourceLine ?? existing.sourceLine,
    updatedAt: nextRecord.updatedAt,
    applyState: existing.applyState ?? nextRecord.applyState,
    comments: [...existing.comments, ...nextRecord.comments]
  }

  return records.map((record, index) => (index === nextIndex ? merged : record))
}

export function appendPdfAiChanges(
  records: PdfAiChangeRecord[],
  nextRecords: PdfAiChangeRecord[]
): PdfAiChangeRecord[] {
  if (!nextRecords.length) {
    return records
  }

  return [...records, ...nextRecords]
}

export function removePdfAnnotationsByIds(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined,
  annotationIds: string[]
): PdfAnnotationRecord[] {
  const ids = new Set(annotationIds)
  const normalizedPath = normalizePdfPath(pdfPath)

  return records.filter((record) => normalizePdfPath(record.pdfPath) !== normalizedPath || !ids.has(record.id))
}

export function removePdfAiChangesByIds(
  records: PdfAiChangeRecord[],
  pdfPath: string | null | undefined,
  changeIds: string[]
): PdfAiChangeRecord[] {
  const ids = new Set(changeIds)
  const normalizedPath = normalizePdfPath(pdfPath)

  return records.filter((record) => normalizePdfPath(record.pdfPath) !== normalizedPath || !ids.has(record.id))
}

export function countPdfAnnotationComments(records: PdfAnnotationRecord[]): number {
  return records.reduce((total, record) => total + record.comments.length, 0)
}

export function setPdfAnnotationsApplyState(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined,
  annotationIds: string[],
  applyState: PdfAnnotationRecord['applyState']
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)
  const ids = new Set(annotationIds)
  const now = new Date().toISOString()

  return records.map((record) => {
    if (normalizePdfPath(record.pdfPath) !== normalizedPath || !ids.has(record.id)) {
      return record
    }

    return {
      ...record,
      applyState,
      updatedAt: now
    }
  })
}

export function addPdfAnnotationComment(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined,
  annotationId: string,
  comment: PdfAnnotationComment
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)

  return records.map((record) => {
    if (normalizePdfPath(record.pdfPath) !== normalizedPath || record.id !== annotationId) {
      return record
    }

    return {
      ...record,
      comments: [...record.comments, comment],
      updatedAt: comment.updatedAt || comment.createdAt
    }
  })
}

export function updatePdfAnnotationComment(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined,
  annotationId: string,
  commentId: string,
  content: string
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)
  const now = new Date().toISOString()

  return records.map((record) => {
    if (normalizePdfPath(record.pdfPath) !== normalizedPath || record.id !== annotationId) {
      return record
    }

    return {
      ...record,
      updatedAt: now,
      comments: record.comments.map((comment) =>
        comment.id === commentId
          ? {
              ...comment,
              content,
              updatedAt: now
            }
          : comment
      )
    }
  })
}

export function deletePdfAnnotationComment(
  records: PdfAnnotationRecord[],
  pdfPath: string | null | undefined,
  annotationId: string,
  commentId: string
): PdfAnnotationRecord[] {
  const normalizedPath = normalizePdfPath(pdfPath)

  return records.flatMap((record) => {
    if (normalizePdfPath(record.pdfPath) !== normalizedPath || record.id !== annotationId) {
      return [record]
    }

    const nextComments = record.comments.filter((comment) => comment.id !== commentId)
    if (nextComments.length === 0) {
      return []
    }

    return [
      {
        ...record,
        comments: nextComments,
        updatedAt: new Date().toISOString()
      }
    ]
  })
}

export function commitPdfAnnotationChanges(params: {
  annotations: PdfAnnotationRecord[]
  aiChanges: PdfAiChangeRecord[]
  pdfPath: string | null | undefined
  changes: PdfAnnotationCommitChange[]
  fallbackDetails?: string | null
}): {
  annotations: PdfAnnotationRecord[]
  aiChanges: PdfAiChangeRecord[]
  committedAnnotationIds: string[]
} {
  const normalizedChanges = params.changes
    .map((change) => ({
      annotationId: String(change?.annotationId || '').trim(),
      summary: String(change?.summary || '').trim(),
      details: String(change?.details || '').trim() || undefined
    }))
    .filter((change) => change.annotationId && change.summary)

  if (!normalizedChanges.length) {
    return {
      annotations: params.annotations,
      aiChanges: params.aiChanges,
      committedAnnotationIds: []
    }
  }

  const committedAnnotationIds = Array.from(new Set(normalizedChanges.map((change) => change.annotationId)))
  const committedIdSet = new Set(committedAnnotationIds)
  const changeMap = new Map(normalizedChanges.map((change) => [change.annotationId, change]))
  const now = new Date().toISOString()
  const appliedAnnotations = filterPdfAnnotationsByPath(params.annotations, params.pdfPath).filter((annotation) =>
    committedIdSet.has(annotation.id)
  )

  const nextAiChanges = appliedAnnotations.map<PdfAiChangeRecord>((annotation) => {
    const change = changeMap.get(annotation.id)
    return {
      id: uuid(),
      pdfPath: annotation.pdfPath,
      pageNumber: annotation.pageNumber,
      x: annotation.x,
      y: annotation.y,
      text: annotation.text,
      rects: annotation.rects,
      anchorKey: annotation.anchorKey,
      sourceLabel: annotation.sourceLabel,
      sourceInputPath: annotation.sourceInputPath,
      sourceLine: annotation.sourceLine,
      annotationId: annotation.id,
      summary: change?.summary || 'AI 已根据该批注修改对应 LaTeX，并重新编译了 PDF。',
      details: change?.details || String(params.fallbackDetails || '').trim() || undefined,
      createdAt: now,
      updatedAt: now
    }
  })

  return {
    annotations: removePdfAnnotationsByIds(params.annotations, params.pdfPath, committedAnnotationIds),
    aiChanges: appendPdfAiChanges(params.aiChanges, nextAiChanges),
    committedAnnotationIds
  }
}
