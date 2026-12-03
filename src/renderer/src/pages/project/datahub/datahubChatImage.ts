import { loggerService } from '@logger'

const logger = loggerService.withContext('DatahubChatImage')

/**
 * DataHub 编辑页随对话附带的图片（圈选改图的原图/标注图、转为可编辑图/同步画布的参考图）会以 base64
 * 写进 OpenCode 会话历史，并在之后每一轮请求里被完整重发；原尺寸 PNG 动辄 2-4 MB，几轮下来就会触发
 * EasyIdea 代理的 8 MB 请求上限（PAYLOAD_TOO_LARGE）。这里在发送前统一缩到合理尺寸并重新压缩。
 */
export const DATAHUB_CHAT_IMAGE_MAX_EDGE = 1600
/** 低于该体积的图片无论尺寸都原样发送（已足够小，且避免无谓的重编码损失）。 */
export const DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES = 400 * 1024
const DATAHUB_CHAT_IMAGE_JPEG_QUALITY = 0.9
const DATAHUB_CHAT_IMAGE_LOAD_TIMEOUT_MS = 15_000
const RESIZABLE_IMAGE_MIME_PATTERN = /^image\/(png|jpe?g|webp|bmp)$/i

type ParsedImageDataUrl = { mime: string; base64: string }

function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl | null {
  const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(String(dataUrl || '').trim())
  if (!match) {
    return null
  }

  return { mime: match[1].toLowerCase(), base64: match[2] }
}

/** base64 data URL 解码后的大致字节数。 */
export function estimateDataUrlBytes(dataUrl: string): number {
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed) {
    return 0
  }

  const base64 = parsed.base64.replace(/\s+/g, '')
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

/** 按最长边等比缩放到 maxEdge 以内；不放大。 */
export function computeChatImageTargetSize(
  width: number,
  height: number,
  maxEdge = DATAHUB_CHAT_IMAGE_MAX_EDGE
): { width: number; height: number; scaled: boolean } {
  const safeWidth = Math.max(1, Math.round(width) || 1)
  const safeHeight = Math.max(1, Math.round(height) || 1)
  const longestEdge = Math.max(safeWidth, safeHeight)
  if (longestEdge <= maxEdge) {
    return { width: safeWidth, height: safeHeight, scaled: false }
  }

  const ratio = maxEdge / longestEdge
  return {
    width: Math.max(1, Math.round(safeWidth * ratio)),
    height: Math.max(1, Math.round(safeHeight * ratio)),
    scaled: true
  }
}

/** 不透明图用 JPEG（各家视觉模型都支持、体积最小）；含透明像素的保留 PNG，避免透明区域变黑。 */
export function chooseChatImageOutputMime(hasTransparency: boolean): 'image/jpeg' | 'image/png' {
  return hasTransparency ? 'image/png' : 'image/jpeg'
}

/** 只有确实更小（或缩过尺寸）才采用重编码结果。 */
export function shouldUseReencodedChatImage(input: {
  originalBytes: number
  reencodedBytes: number
  scaled: boolean
}): boolean {
  if (!(input.reencodedBytes > 0)) {
    return false
  }

  return input.scaled || input.reencodedBytes < input.originalBytes
}

/** 是否值得尝试缩放/重编码：非图片 data URL、SVG/GIF 或已经足够小的图片直接原样发送。 */
export function shouldPrepareChatImage(dataUrl: string): boolean {
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed || !RESIZABLE_IMAGE_MIME_PATTERN.test(parsed.mime)) {
    return false
  }

  return estimateDataUrlBytes(dataUrl) > DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    const timer = window.setTimeout(() => {
      reject(new Error('Timed out loading image for chat attachment'))
    }, DATAHUB_CHAT_IMAGE_LOAD_TIMEOUT_MS)
    image.onload = () => {
      window.clearTimeout(timer)
      resolve(image)
    }
    image.onerror = () => {
      window.clearTimeout(timer)
      reject(new Error('Failed to load image for chat attachment'))
    }
    image.src = dataUrl
  })
}

function hasTransparentPixels(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  const { data } = context.getImageData(0, 0, width, height)
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) {
      return true
    }
  }
  return false
}

/**
 * 把将随对话发送的图片缩到最长边 ≤ maxEdge 并重新压缩（不透明 → JPEG，透明 → PNG）。
 * 任何失败都回退为原图：宁可图大一点，也不能让发送流程因为压缩失败而中断。
 */
export async function prepareImageDataUrlForChat(dataUrl: string, options?: { maxEdge?: number }): Promise<string> {
  if (!shouldPrepareChatImage(dataUrl)) {
    return dataUrl
  }

  try {
    const image = await loadImage(dataUrl)
    const target = computeChatImageTargetSize(
      image.naturalWidth,
      image.naturalHeight,
      options?.maxEdge ?? DATAHUB_CHAT_IMAGE_MAX_EDGE
    )
    const canvas = document.createElement('canvas')
    canvas.width = target.width
    canvas.height = target.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) {
      return dataUrl
    }

    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, target.width, target.height)
    const mime = chooseChatImageOutputMime(hasTransparentPixels(context, target.width, target.height))
    const reencoded = canvas.toDataURL(mime, DATAHUB_CHAT_IMAGE_JPEG_QUALITY)
    const originalBytes = estimateDataUrlBytes(dataUrl)
    const reencodedBytes = estimateDataUrlBytes(reencoded)
    if (!shouldUseReencodedChatImage({ originalBytes, reencodedBytes, scaled: target.scaled })) {
      return dataUrl
    }

    logger.info('Prepared DataHub chat image attachment', {
      from: { bytes: originalBytes, height: image.naturalHeight, width: image.naturalWidth },
      mime,
      to: { bytes: reencodedBytes, height: target.height, width: target.width }
    })
    return reencoded
  } catch (error) {
    logger.warn('Prepare DataHub chat image attachment failed; sending original image', error as Error)
    return dataUrl
  }
}
