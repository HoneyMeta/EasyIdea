import type { AnnotationTransferItem } from '@embedpdf/plugin-annotation'

export interface PdfAnnotationParseResult {
  items: AnnotationTransferItem[]
  error: Error | null
}

function isAnnotationTransferItem(value: unknown): value is AnnotationTransferItem {
  if (!value || typeof value !== 'object') {
    return false
  }

  const item = value as { annotation?: unknown }
  return Boolean(item.annotation && typeof item.annotation === 'object')
}

export function parseEmbedPdfAnnotationsJson(value: string | null | undefined): PdfAnnotationParseResult {
  const rawValue = String(value || '').trim()
  if (!rawValue) {
    return { items: [], error: null }
  }

  try {
    const parsed = JSON.parse(rawValue) as unknown
    if (!Array.isArray(parsed)) {
      return {
        items: [],
        error: new Error('Expected an annotation transfer item array.')
      }
    }

    return {
      items: parsed.filter(isAnnotationTransferItem),
      error: null
    }
  } catch (error) {
    return {
      items: [],
      error: error instanceof Error ? error : new Error(String(error))
    }
  }
}

export function serializeEmbedPdfAnnotations(items: AnnotationTransferItem[]) {
  return JSON.stringify(items)
}
