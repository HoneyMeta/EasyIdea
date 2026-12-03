import type {
  ImageTextEraseRegionResult,
  ImageTextEraseRegionsRequest,
  ImageTextEraseRegionsResult,
  OcrTextRegion,
  OcrTextRegionBoundingBox
} from '@types'
import fs from 'fs/promises'
import path from 'path'

interface RgbSample {
  r: number
  g: number
  b: number
}

interface ErasePlan {
  region: ImageTextEraseRegionResult
  rect: {
    x: number
    y: number
    width: number
    height: number
  }
}

const DEFAULT_PADDING = 6
const DEFAULT_SAMPLE_PADDING = 8
const COMPLEX_BACKGROUND_VARIANCE = 900
const MAX_SAMPLES_PER_REGION = 2200

function resolveLocalPath(pathOrUrl: string): string {
  const value = String(pathOrUrl || '').trim()
  if (!/^file:\/\//i.test(value)) return value

  const url = new URL(value)
  const decodedPath = decodeURIComponent(url.pathname || '')
  if (/^\/[A-Za-z]:\//.test(decodedPath)) {
    return decodedPath.slice(1)
  }
  return decodedPath || value
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function clampRect(
  bbox: OcrTextRegionBoundingBox,
  imageWidth: number,
  imageHeight: number,
  padding: number
): ErasePlan['rect'] | null {
  const x = Math.floor(clamp(bbox.x - padding, 0, imageWidth))
  const y = Math.floor(clamp(bbox.y - padding, 0, imageHeight))
  const right = Math.ceil(clamp(bbox.x + bbox.width + padding, 0, imageWidth))
  const bottom = Math.ceil(clamp(bbox.y + bbox.height + padding, 0, imageHeight))
  const width = right - x
  const height = bottom - y

  if (width <= 0 || height <= 0) return null
  return { x, y, width, height }
}

function getPixel(data: Buffer, x: number, y: number, imageWidth: number, channels: number): RgbSample {
  const offset = (y * imageWidth + x) * channels
  return {
    r: data[offset] || 0,
    g: data[offset + 1] || 0,
    b: data[offset + 2] || 0
  }
}

function addSample(
  samples: RgbSample[],
  data: Buffer,
  x: number,
  y: number,
  imageWidth: number,
  channels: number
): void {
  if (samples.length >= MAX_SAMPLES_PER_REGION) return
  samples.push(getPixel(data, x, y, imageWidth, channels))
}

function collectBackgroundSamples(
  data: Buffer,
  rect: ErasePlan['rect'],
  imageWidth: number,
  imageHeight: number,
  channels: number,
  samplePadding: number
): RgbSample[] {
  const samples: RgbSample[] = []
  const x1 = rect.x
  const y1 = rect.y
  const x2 = rect.x + rect.width
  const y2 = rect.y + rect.height
  const sampleX1 = Math.floor(clamp(x1 - samplePadding, 0, imageWidth))
  const sampleY1 = Math.floor(clamp(y1 - samplePadding, 0, imageHeight))
  const sampleX2 = Math.ceil(clamp(x2 + samplePadding, 0, imageWidth))
  const sampleY2 = Math.ceil(clamp(y2 + samplePadding, 0, imageHeight))
  const step = Math.max(1, Math.ceil(Math.max(sampleX2 - sampleX1, sampleY2 - sampleY1) / 90))

  for (let y = sampleY1; y < sampleY2; y += step) {
    for (let x = sampleX1; x < sampleX2; x += step) {
      const insideEraseRect = x >= x1 && x < x2 && y >= y1 && y < y2
      if (!insideEraseRect) {
        addSample(samples, data, x, y, imageWidth, channels)
      }
    }
  }

  if (samples.length > 0) return samples

  const centerX = Math.floor(clamp(rect.x + rect.width / 2, 0, imageWidth - 1))
  const centerY = Math.floor(clamp(rect.y + rect.height / 2, 0, imageHeight - 1))
  addSample(samples, data, centerX, centerY, imageWidth, channels)
  return samples
}

function median(values: number[]): number {
  if (values.length === 0) return 255
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

function toHexChannel(value: number): string {
  return clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')
}

function samplesToFill(samples: RgbSample[]): { color: string; variance: number } {
  const r = median(samples.map((sample) => sample.r))
  const g = median(samples.map((sample) => sample.g))
  const b = median(samples.map((sample) => sample.b))
  const variance =
    samples.reduce((sum, sample) => {
      const dr = sample.r - r
      const dg = sample.g - g
      const db = sample.b - b
      return sum + (dr * dr + dg * dg + db * db) / 3
    }, 0) / Math.max(1, samples.length)

  return {
    color: `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`,
    variance
  }
}

function colorDistanceSquared(left: RgbSample, right: RgbSample): number {
  const dr = left.r - right.r
  const dg = left.g - right.g
  const db = left.b - right.b
  return dr * dr + dg * dg + db * db
}

function estimateBackgroundColor(data: Buffer, width: number, height: number, channels: number): RgbSample {
  const maxX = Math.max(0, width - 1)
  const maxY = Math.max(0, height - 1)
  const samples = [
    getPixel(data, 0, 0, width, channels),
    getPixel(data, maxX, 0, width, channels),
    getPixel(data, 0, maxY, width, channels),
    getPixel(data, maxX, maxY, width, channels),
    getPixel(data, Math.floor(maxX / 2), 0, width, channels),
    getPixel(data, Math.floor(maxX / 2), maxY, width, channels),
    getPixel(data, 0, Math.floor(maxY / 2), width, channels),
    getPixel(data, maxX, Math.floor(maxY / 2), width, channels)
  ]

  return {
    r: median(samples.map((sample) => sample.r)),
    g: median(samples.map((sample) => sample.g)),
    b: median(samples.map((sample) => sample.b))
  }
}

function containsPoint(rect: OcrTextRegionBoundingBox, x: number, y: number): boolean {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

function isExcludedPixel(rects: OcrTextRegionBoundingBox[], x: number, y: number): boolean {
  return rects.some((rect) => containsPoint(rect, x, y))
}

export function detectGraphicRegions(params: {
  data: Buffer
  width: number
  height: number
  channels: number
  excludedRects?: OcrTextRegionBoundingBox[]
  minArea?: number
  threshold?: number
}): OcrTextRegionBoundingBox[] {
  const { data, width, height, channels } = params
  if (width <= 0 || height <= 0 || channels < 3 || data.length < width * height * channels) {
    return []
  }

  const excludedRects = params.excludedRects || []
  const minArea = Math.max(4, params.minArea ?? 32)
  const thresholdSquared = Math.max(1, params.threshold ?? 45) ** 2
  const background = estimateBackgroundColor(data, width, height, channels)
  const visited = new Uint8Array(width * height)
  const regions: Array<OcrTextRegionBoundingBox & { area: number }> = []
  const queue: Array<[number, number]> = []

  const isForeground = (x: number, y: number): boolean => {
    if (isExcludedPixel(excludedRects, x, y)) {
      return false
    }
    return colorDistanceSquared(getPixel(data, x, y, width, channels), background) > thresholdSquared
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const startIndex = y * width + x
      if (visited[startIndex]) {
        continue
      }
      visited[startIndex] = 1
      if (!isForeground(x, y)) {
        continue
      }

      queue.length = 0
      queue.push([x, y])
      let minX = x
      let maxX = x
      let minY = y
      let maxY = y
      let area = 0

      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const [currentX, currentY] = queue[cursor]
        area += 1
        minX = Math.min(minX, currentX)
        maxX = Math.max(maxX, currentX)
        minY = Math.min(minY, currentY)
        maxY = Math.max(maxY, currentY)

        const neighbors = [
          [currentX + 1, currentY],
          [currentX - 1, currentY],
          [currentX, currentY + 1],
          [currentX, currentY - 1]
        ] as const

        for (const [nextX, nextY] of neighbors) {
          if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height) {
            continue
          }
          const nextIndex = nextY * width + nextX
          if (visited[nextIndex]) {
            continue
          }
          visited[nextIndex] = 1
          if (isForeground(nextX, nextY)) {
            queue.push([nextX, nextY])
          }
        }
      }

      if (area >= minArea) {
        regions.push({
          x: minX,
          y: minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
          area
        })
      }
    }
  }

  return regions.sort((left, right) => right.area - left.area).map(({ area, ...rect }) => rect)
}

function normalizeRegionBbox(region: OcrTextRegion): OcrTextRegionBoundingBox {
  return {
    x: Math.max(0, Number(region.bbox.x) || 0),
    y: Math.max(0, Number(region.bbox.y) || 0),
    width: Math.max(0, Number(region.bbox.width) || 0),
    height: Math.max(0, Number(region.bbox.height) || 0)
  }
}

export function buildErasePlans(params: {
  data: Buffer
  width: number
  height: number
  channels: number
  regions: OcrTextRegion[]
  padding?: number
  samplePadding?: number
}): ErasePlan[] {
  const padding = params.padding ?? DEFAULT_PADDING
  const samplePadding = params.samplePadding ?? DEFAULT_SAMPLE_PADDING

  const plans: ErasePlan[] = []
  for (const sourceRegion of params.regions) {
    const rect = clampRect(normalizeRegionBbox(sourceRegion), params.width, params.height, padding)
    if (!rect) continue

    const samples = collectBackgroundSamples(
      params.data,
      rect,
      params.width,
      params.height,
      params.channels,
      samplePadding
    )
    const fill = samplesToFill(samples)

    plans.push({
      rect,
      region: {
        id: sourceRegion.id,
        fillColor: fill.color,
        needsReview: fill.variance > COMPLEX_BACKGROUND_VARIANCE || samples.length < 8,
        variance: Number(fill.variance.toFixed(2)),
        sampleCount: samples.length,
        bbox: rect
      }
    })
  }

  return plans
}

function buildOverlaySvg(width: number, height: number, plans: ErasePlan[]): Buffer {
  const rects = plans
    .map(
      (plan) =>
        `<rect x="${plan.rect.x}" y="${plan.rect.y}" width="${plan.rect.width}" height="${plan.rect.height}" fill="${plan.region.fillColor}"/>`
    )
    .join('')
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${rects}</svg>`)
}

async function ensureOutputDir(filePath?: string): Promise<void> {
  if (!filePath) return
  await fs.mkdir(path.dirname(resolveLocalPath(filePath)), { recursive: true })
}

export class ImageTextEditingService {
  public async eraseTextRegions(request: ImageTextEraseRegionsRequest): Promise<ImageTextEraseRegionsResult> {
    const imagePath = resolveLocalPath(request.imagePath)
    const outputPath = resolveLocalPath(request.outputPath)
    const originalOutputPath = request.originalOutputPath ? resolveLocalPath(request.originalOutputPath) : undefined
    const embeddedImagePath = request.embeddedImagePath ? resolveLocalPath(request.embeddedImagePath) : undefined

    if (!imagePath) {
      throw new Error('imagePath is required')
    }
    if (!outputPath) {
      throw new Error('outputPath is required')
    }
    if (!Array.isArray(request.regions) || request.regions.length === 0) {
      throw new Error('regions is required')
    }

    await ensureOutputDir(outputPath)
    await ensureOutputDir(originalOutputPath)
    await ensureOutputDir(embeddedImagePath)

    const sharp = (await import('sharp')).default
    const baseImage = sharp(imagePath).rotate()

    const raw = await baseImage.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const plans = buildErasePlans({
      data: raw.data,
      width: raw.info.width,
      height: raw.info.height,
      channels: raw.info.channels,
      regions: request.regions,
      padding: request.padding,
      samplePadding: request.samplePadding
    })
    if (plans.length === 0) {
      throw new Error('没有可擦除的文字区域')
    }

    if (originalOutputPath) {
      await baseImage.clone().png().toFile(originalOutputPath)
    }

    const overlaySvg = buildOverlaySvg(raw.info.width, raw.info.height, plans)
    const cleanBuffer = await baseImage
      .clone()
      .composite([{ input: overlaySvg, left: 0, top: 0 }])
      .png()
      .toBuffer()
    await fs.writeFile(outputPath, cleanBuffer)

    if (embeddedImagePath) {
      const embeddedBuffer = await sharp(cleanBuffer)
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 72, chromaSubsampling: '4:4:4' })
        .toBuffer()
      await fs.writeFile(embeddedImagePath, embeddedBuffer)
    }

    return {
      outputPath,
      originalOutputPath,
      embeddedImagePath,
      embeddedImageMime: embeddedImagePath ? 'image/jpeg' : undefined,
      width: raw.info.width,
      height: raw.info.height,
      regions: plans.map((plan) => plan.region)
    }
  }
}

export const imageTextEditingService = new ImageTextEditingService()
