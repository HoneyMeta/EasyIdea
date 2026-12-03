import type { ImageTextEraseRegionsResult, OcrTextRegion } from '@renderer/types'

import { ensureMxFile, validateAndFixXml } from './drawio/drawioUtils'

const ROOT_CELLS = '<mxCell id="0"/><mxCell id="1" parent="0"/>'
const MAX_EMBEDDED_IMAGE_URI_LENGTH = 760_000
const DEFAULT_FONT_FAMILY = 'Microsoft YaHei,Noto Sans CJK SC,sans-serif'

export interface EditableTextDrawioOptions {
  imageSource: string
  imageWidth: number
  imageHeight: number
  regions: OcrTextRegion[]
}

export interface ImageTextLayerManifest {
  version: 1
  imageWidth: number
  imageHeight: number
  sourceImagePath: string
  cleanImagePath: string
  embeddedImagePath?: string
  textItems: Array<{
    id: string
    text: string
    originalOcrText: string
    confidence?: number
    x: number
    y: number
    width: number
    height: number
    polygon?: Array<[number, number]>
    fontSize: number
    fontFamily: string
    color: string
    needsReview?: boolean
    fillColor?: string
  }>
}

export function escapeXmlAttribute(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function stringifyStyle(styleMap: Map<string, string>): string {
  return Array.from(styleMap.entries())
    .map(([key, value]) => (value ? `${key}=${value}` : key))
    .join(';')
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function estimateTextFontSize(region: OcrTextRegion, imageHeight: number): number {
  const isTitleLike = region.bbox.y < imageHeight * 0.12 && region.bbox.height >= 24
  const maxSize = isTitleLike ? 44 : 36
  return clamp(Math.round(region.bbox.height * 0.62), 8, maxSize)
}

function normalizeBbox(region: OcrTextRegion, imageWidth: number, imageHeight: number) {
  const x = clamp(Number(region.bbox.x) || 0, 0, imageWidth)
  const y = clamp(Number(region.bbox.y) || 0, 0, imageHeight)
  const width = clamp(Number(region.bbox.width) || 0, 0, imageWidth - x)
  const height = clamp(Number(region.bbox.height) || 0, 0, imageHeight - y)
  return { x, y, width, height }
}

function buildSvgWrappedImageDataUri(imageSource: string, imageWidth: number, imageHeight: number): string {
  const width = Math.max(1, Math.round(imageWidth))
  const height = Math.max(1, Math.round(imageHeight))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image href="${escapeXmlAttribute(imageSource)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function toDrawioSafeImageSource(imageSource: string, imageWidth: number, imageHeight: number): string {
  if (/^data:image\/svg\+xml,/i.test(imageSource)) {
    return imageSource
  }

  if (/^data:image\//i.test(imageSource) && imageSource.includes(';')) {
    return buildSvgWrappedImageDataUri(imageSource, imageWidth, imageHeight)
  }

  return imageSource
}

function buildBackgroundCell(imageSource: string, imageWidth: number, imageHeight: number): string {
  const safeImageSource = toDrawioSafeImageSource(imageSource, imageWidth, imageHeight)
  const style = stringifyStyle(
    new Map<string, string>([
      ['shape', 'image'],
      ['imageAspect', '0'],
      ['aspect', 'fixed'],
      ['locked', '1'],
      ['movable', '0'],
      ['resizable', '0'],
      ['rotatable', '0'],
      ['deletable', '0'],
      ['connectable', '0'],
      ['image', safeImageSource]
    ])
  )

  return `<mxCell id="image-text-background" value="" style="${escapeXmlAttribute(style)}" vertex="1" parent="1" connectable="0"><mxGeometry x="0" y="0" width="${imageWidth}" height="${imageHeight}" as="geometry"/></mxCell>`
}

function buildTextCell(region: OcrTextRegion, index: number, imageWidth: number, imageHeight: number): string {
  const bbox = normalizeBbox(region, imageWidth, imageHeight)
  if (bbox.width <= 0 || bbox.height <= 0) return ''

  const fontSize = estimateTextFontSize(region, imageHeight)
  const cellId = `image-text-${index + 1}`
  const style = stringifyStyle(
    new Map<string, string>([
      ['rounded', '0'],
      ['whiteSpace', 'wrap'],
      ['html', '1'],
      ['strokeColor', 'none'],
      ['fillColor', 'none'],
      ['verticalAlign', 'middle'],
      ['align', 'center'],
      ['fontFamily', DEFAULT_FONT_FAMILY],
      ['fontSize', String(fontSize)],
      ['fontColor', '#111827'],
      ['spacing', '0'],
      ['overflow', 'hidden']
    ])
  )
  const value = region.text.replace(/\r?\n/g, '<br>')

  return `<mxCell id="${cellId}" value="${escapeXmlAttribute(value)}" style="${escapeXmlAttribute(style)}" vertex="1" parent="1"><mxGeometry x="${Math.round(bbox.x)}" y="${Math.round(bbox.y)}" width="${Math.max(1, Math.round(bbox.width))}" height="${Math.max(1, Math.round(bbox.height))}" as="geometry"/></mxCell>`
}

export function buildEditableTextDrawioXml(options: EditableTextDrawioOptions): string {
  const imageWidth = Math.max(1, Math.round(options.imageWidth))
  const imageHeight = Math.max(1, Math.round(options.imageHeight))
  const cells = [
    buildBackgroundCell(options.imageSource, imageWidth, imageHeight),
    ...options.regions.map((region, index) => buildTextCell(region, index, imageWidth, imageHeight)).filter(Boolean)
  ].join('')
  const xml = `<mxfile><diagram name="Page-1" id="page-1"><mxGraphModel dx="1422" dy="794" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${imageWidth}" pageHeight="${imageHeight}" math="0" shadow="0"><root>${ROOT_CELLS}${cells}</root></mxGraphModel></diagram></mxfile>`
  const validation = validateAndFixXml(xml)
  if (!validation.valid) {
    throw new Error(validation.error || '生成的 draw.io XML 无法通过校验')
  }
  return ensureMxFile(validation.fixed || xml)
}

function toRenderableFileUrl(path?: string) {
  const value = String(path || '').trim()
  const encodeDrawioStyleUrl = (url: string) => encodeURI(url).replace(/;/g, '%3B')
  if (!value) return ''
  if (/^(data:|https?:\/\/)/i.test(value)) return value
  if (/^file:\/\/\//i.test(value)) return encodeDrawioStyleUrl(value)

  const normalized = value.replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return encodeDrawioStyleUrl(`file:///${normalized}`)
  }
  if (normalized.startsWith('/')) {
    return encodeDrawioStyleUrl(`file://${normalized}`)
  }
  return encodeDrawioStyleUrl(`file:///${normalized}`)
}

export async function resolveDrawioImageSource(
  path: string,
  mime = 'image/jpeg',
  dimensions?: { width: number; height: number }
) {
  const base64 = await window.api.fs.read(path, 'base64')
  const dataUri = `data:${mime};base64,${base64}`
  const safeDataUri = dimensions ? toDrawioSafeImageSource(dataUri, dimensions.width, dimensions.height) : dataUri
  if (safeDataUri.length <= MAX_EMBEDDED_IMAGE_URI_LENGTH) {
    return { imageSource: safeDataUri, embedded: true, warning: '' }
  }

  return {
    imageSource: toRenderableFileUrl(path),
    embedded: false,
    warning: '清底背景图较大，draw.io XML 将引用本地文件。移动项目目录前请保留 image-text-edit 目录。'
  }
}

export function buildImageTextLayerManifest(params: {
  sourceImagePath: string
  cleanImagePath: string
  embeddedImagePath?: string
  eraseResult: ImageTextEraseRegionsResult
  regions: OcrTextRegion[]
}): ImageTextLayerManifest {
  const eraseRegionsById = new Map(params.eraseResult.regions.map((region) => [region.id || '', region]))

  return {
    version: 1,
    imageWidth: params.eraseResult.width,
    imageHeight: params.eraseResult.height,
    sourceImagePath: params.sourceImagePath,
    cleanImagePath: params.cleanImagePath,
    embeddedImagePath: params.embeddedImagePath,
    textItems: params.regions.map((region, index) => {
      const bbox = normalizeBbox(region, params.eraseResult.width, params.eraseResult.height)
      const eraseRegion = eraseRegionsById.get(region.id || '')
      return {
        id: `image-text-${index + 1}`,
        text: region.text,
        originalOcrText: region.text,
        confidence: region.confidence,
        x: bbox.x,
        y: bbox.y,
        width: bbox.width,
        height: bbox.height,
        polygon: region.polygon,
        fontSize: estimateTextFontSize(region, params.eraseResult.height),
        fontFamily: DEFAULT_FONT_FAMILY,
        color: '#111827',
        needsReview: eraseRegion?.needsReview,
        fillColor: eraseRegion?.fillColor
      }
    })
  }
}
