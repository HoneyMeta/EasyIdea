import type {
  DatahubItem,
  ProjectAssetRef,
  ProjectAssetSourceType,
  ProjectAssetType,
  ProjectAssetVariant
} from '@renderer/types/easyidea'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp'])
const SVG_EXTENSIONS = new Set(['.svg'])
const XML_EXTENSIONS = new Set(['.xml', '.drawio'])
const JSON_EXTENSIONS = new Set(['.json'])
const HTML_EXTENSIONS = new Set(['.html', '.htm'])
const CSV_EXTENSIONS = new Set(['.csv', '.tsv'])

function normalizeAbsolutePath(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
}

function sanitizeAssetIdSegment(value: string): string {
  const normalized = value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '')
  return normalized || 'asset'
}

function getDisplayNameFromPath(absolutePath: string): string {
  const normalized = normalizeAbsolutePath(absolutePath)
  const segments = normalized.split('/')
  return segments[segments.length - 1] || normalized || 'asset'
}

function inferAssetTypeFromPath(absolutePath: string): ProjectAssetType {
  const ext = (absolutePath.match(/\.[^.\\/]+$/)?.[0] || '').toLowerCase()
  if (SVG_EXTENSIONS.has(ext)) return 'svg'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (XML_EXTENSIONS.has(ext)) return 'xml'
  if (JSON_EXTENSIONS.has(ext)) return 'json'
  if (HTML_EXTENSIONS.has(ext)) return 'html'
  if (CSV_EXTENSIONS.has(ext)) return 'csv'
  return 'file'
}

function inferMimeTypeFromPath(absolutePath: string): string | undefined {
  const ext = (absolutePath.match(/\.[^.\\/]+$/)?.[0] || '').toLowerCase()
  switch (ext) {
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.gif':
      return 'image/gif'
    case '.bmp':
      return 'image/bmp'
    case '.webp':
      return 'image/webp'
    case '.svg':
      return 'image/svg+xml'
    case '.xml':
    case '.drawio':
      return 'application/xml'
    case '.json':
      return 'application/json'
    case '.html':
    case '.htm':
      return 'text/html'
    case '.csv':
      return 'text/csv'
    case '.tsv':
      return 'text/tab-separated-values'
    default:
      return undefined
  }
}

/**
 * encodeURI leaves '#' and '?' untouched, so "C#笔记.pdf" became a URL fragment and readers of the URL
 * (new URL / fileURLToPath) opened "C" instead. Escape them too; '%' is already escaped by encodeURI.
 */
function encodeFileUrlPath(value: string): string {
  return encodeURI(value).replace(/#/g, '%23').replace(/\?/g, '%3F')
}

export function toFileRenderUri(value: string): string {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (/^(data:|https?:\/\/|file:\/\/\/)/i.test(raw)) return raw

  const normalized = normalizeAbsolutePath(raw)
  if (/^[A-Za-z]:\//.test(normalized)) {
    return `file:///${encodeFileUrlPath(normalized)}`
  }
  if (normalized.startsWith('/')) {
    return `file://${encodeFileUrlPath(normalized)}`
  }
  return `file:///${encodeFileUrlPath(normalized)}`
}

export function createProjectAssetReference(params: {
  absolutePath: string
  displayName?: string
  sourceType?: ProjectAssetSourceType
  sourceId?: string
  variant?: ProjectAssetVariant
  assetType?: ProjectAssetType
  referenceId?: string
  datahubId?: string
}): ProjectAssetRef | null {
  const absolutePath = normalizeAbsolutePath(params.absolutePath)
  if (!absolutePath) return null

  const displayName = String(params.displayName || '').trim() || getDisplayNameFromPath(absolutePath)
  const sourceType = params.sourceType || 'file'
  const sourceId = params.sourceId?.trim()
  const variant = params.variant || 'original'
  const assetType = params.assetType || inferAssetTypeFromPath(absolutePath)
  const assetId = [sourceType, sourceId || 'local', variant, sanitizeAssetIdSegment(displayName)].join(':')

  return {
    assetId,
    sourceType,
    sourceId,
    variant,
    assetType,
    displayName,
    absolutePath,
    renderUri: toFileRenderUri(absolutePath),
    mimeType: inferMimeTypeFromPath(absolutePath),
    referenceId: params.referenceId,
    datahubId: params.datahubId
  }
}

export function createReferenceImageAssetReference(referenceId: string, absolutePath: string, displayName?: string) {
  return createProjectAssetReference({
    absolutePath,
    displayName,
    sourceType: 'reference',
    sourceId: referenceId,
    variant: 'original',
    referenceId
  })
}

export function createDatahubAssetReference(
  itemOrId: Pick<DatahubItem, 'id' | 'name'> | string,
  variant: ProjectAssetVariant,
  absolutePath: string,
  displayName?: string
) {
  const datahubId = typeof itemOrId === 'string' ? itemOrId : itemOrId.id
  const fallbackName = typeof itemOrId === 'string' ? '' : itemOrId.name
  return createProjectAssetReference({
    absolutePath,
    displayName: displayName || fallbackName || undefined,
    sourceType: 'datahub',
    sourceId: datahubId,
    variant,
    datahubId
  })
}

export function resolveProjectAssetReference(value: unknown): ProjectAssetRef | null {
  if (!value) return null
  if (typeof value === 'string') {
    return createProjectAssetReference({ absolutePath: value })
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const resolved = resolveProjectAssetReference(entry)
      if (resolved) return resolved
    }
    return null
  }
  if (typeof value !== 'object') return null

  const record = value as Record<string, unknown>
  const absolutePath = normalizeAbsolutePath(
    String(
      record.absolutePath ||
        record.path ||
        record.filePath ||
        record.imagePath ||
        record.renderedImagePath ||
        record.previewSvgPath ||
        record.src ||
        ''
    )
  )
  if (!absolutePath) return null

  const sourceTypeValue = String(record.sourceType || '').trim() as ProjectAssetSourceType
  const sourceType: ProjectAssetSourceType = ['reference', 'datahub', 'file'].includes(sourceTypeValue)
    ? sourceTypeValue
    : record.referenceId
      ? 'reference'
      : record.datahubId || record.itemId
        ? 'datahub'
        : 'file'

  const variantValue = String(record.variant || '').trim() as ProjectAssetVariant
  const inferredVariant: ProjectAssetVariant = variantValue
    ? variantValue
    : record.renderedImagePath || record.pngPath
      ? 'rendered'
      : record.previewSvgPath
        ? 'preview'
        : record.diagramXmlPath || record.sourceHtmlPath
          ? 'editable'
          : 'original'

  const assetTypeValue = String(record.assetType || '').trim() as ProjectAssetType
  const assetType = assetTypeValue || inferAssetTypeFromPath(absolutePath)

  return createProjectAssetReference({
    absolutePath,
    displayName: String(record.displayName || record.name || record.title || '').trim() || undefined,
    sourceType,
    sourceId:
      String(record.sourceId || record.referenceId || record.datahubId || record.itemId || '').trim() || undefined,
    variant: inferredVariant,
    assetType,
    referenceId: String(record.referenceId || '').trim() || undefined,
    datahubId: String(record.datahubId || record.itemId || '').trim() || undefined
  })
}

export function getProjectAssetRenderableSrc(value: unknown): string {
  const asset = resolveProjectAssetReference(value)
  if (asset?.renderUri) return asset.renderUri
  return typeof value === 'string' ? toFileRenderUri(value) : ''
}

export function getDatahubAssetVariants(
  item: Pick<
    DatahubItem,
    | 'id'
    | 'name'
    | 'diagramXmlPath'
    | 'previewSvgPath'
    | 'renderedImagePath'
    | 'userReplacedImagePath'
    | 'sourceHtmlPath'
  >
) {
  const renderedAsset = createDatahubAssetReference(
    item,
    'rendered',
    item.renderedImagePath || '',
    item.renderedImagePath ? `${item.name} PNG` : undefined
  )
  const replacementAsset = createDatahubAssetReference(
    item,
    'rendered',
    item.userReplacedImagePath || '',
    item.userReplacedImagePath ? `${item.name} 用户替换图` : undefined
  )
  const previewAsset = createDatahubAssetReference(
    item,
    'preview',
    item.previewSvgPath || '',
    item.previewSvgPath ? `${item.name} SVG` : undefined
  )
  const editableAsset = createDatahubAssetReference(
    item,
    'editable',
    item.diagramXmlPath || item.sourceHtmlPath || '',
    item.diagramXmlPath ? `${item.name} draw.io` : item.sourceHtmlPath ? `${item.name} HTML` : undefined
  )

  return {
    renderedAsset,
    replacementAsset,
    previewAsset,
    editableAsset,
    preferredReportAsset: replacementAsset || renderedAsset || previewAsset || editableAsset
  }
}
