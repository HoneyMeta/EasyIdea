import type { PdfPageObject, Position } from '@embedpdf/models'
import type { PageVisibilityMetrics } from '@embedpdf/plugin-scroll'
import type { FormattedSelection } from '@embedpdf/plugin-selection'

import type { PdfPreviewClickPayload, PdfPreviewSelectionPayload, PdfPreviewSelectionRect } from './pdfPreviewTypes'

const PREVIEW_DOCUMENT_ID = 'pdf-preview-document'

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const round = (value: number, digits: number) => Number(value.toFixed(digits))

function normalizeSelectionText(textLines: string[]): string {
  return textLines
    .map((line) => String(line || '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeSelectionRect(
  rect: FormattedSelection['segmentRects'][number],
  page: PdfPageObject
): PdfPreviewSelectionRect {
  const width = page.size.width || 1
  const height = page.size.height || 1

  return {
    left: round(clamp(rect.origin.x / width, 0, 1), 4),
    top: round(clamp(rect.origin.y / height, 0, 1), 4),
    width: round(clamp(rect.size.width / width, 0, 1), 4),
    height: round(clamp(rect.size.height / height, 0, 1), 4)
  }
}

export interface NormalizedPdfPreviewSource {
  normalizedUrl: string
  fileName: string
  documentId: string
}

export function normalizePdfPreviewSource(fileUrl: string): NormalizedPdfPreviewSource {
  const normalizedUrl = String(fileUrl || '').split('?')[0]
  const normalizedPath = normalizedUrl.replace(/\\/g, '/')
  const fileName = decodeURIComponent(normalizedPath.split('/').filter(Boolean).pop() || 'document.pdf')

  return {
    normalizedUrl,
    fileName,
    documentId: PREVIEW_DOCUMENT_ID
  }
}

export function toArrayBuffer(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof Uint8Array) {
    return Uint8Array.from(data).buffer
  }

  return data.slice(0)
}

export function buildPdfPreviewSelectionPayload(params: {
  formattedSelection: FormattedSelection[]
  textLines: string[]
  pages: PdfPageObject[]
}): PdfPreviewSelectionPayload | null {
  const firstSelection = [...params.formattedSelection].sort((left, right) => left.pageIndex - right.pageIndex)[0]
  if (!firstSelection) {
    return null
  }

  const page = params.pages[firstSelection.pageIndex]
  if (!page) {
    return null
  }

  const text = normalizeSelectionText(params.textLines)
  const rects = firstSelection.segmentRects.map((rect) => normalizeSelectionRect(rect, page))
  if (!text || rects.length === 0) {
    return null
  }

  return {
    pageNumber: firstSelection.pageIndex + 1,
    text,
    rects,
    x: round(firstSelection.rect.origin.x + firstSelection.rect.size.width / 2, 2),
    y: round(firstSelection.rect.origin.y + firstSelection.rect.size.height / 2, 2)
  }
}

export function buildPdfPreviewClickPayload(pageNumber: number, position: Position): PdfPreviewClickPayload {
  return {
    pageNumber,
    x: round(position.x, 2),
    y: round(position.y, 2)
  }
}

export function buildViewportSyncPayload(
  metric: PageVisibilityMetrics | null | undefined
): PdfPreviewClickPayload | null {
  if (!metric) {
    return null
  }

  return {
    pageNumber: metric.pageNumber,
    x: round(metric.original.pageX + metric.original.visibleWidth / 2, 2),
    y: round(metric.original.pageY + metric.original.visibleHeight / 2, 2)
  }
}
