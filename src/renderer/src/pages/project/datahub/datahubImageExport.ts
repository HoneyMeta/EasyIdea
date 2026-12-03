import { loggerService } from '@logger'

const logger = loggerService.withContext('DataHubImageExport')

export function decodeDataUrlToBytes(dataUrl: string): Uint8Array {
  const trimmed = String(dataUrl || '').trim()
  const payload = trimmed.substring(trimmed.indexOf(',') + 1).replace(/\s/g, '')

  if (trimmed.includes(';base64,')) {
    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  }

  const bytes: number[] = []
  for (let index = 0; index < payload.length; index++) {
    const current = payload[index]
    if (current === '%' && index + 2 < payload.length) {
      const hex = payload.slice(index + 1, index + 3)
      const parsed = Number.parseInt(hex, 16)
      if (Number.isFinite(parsed)) {
        bytes.push(parsed)
        index += 2
        continue
      }
    }
    bytes.push(current.charCodeAt(0))
  }

  return new Uint8Array(bytes)
}

export function isValidPngBytes(bytes: Uint8Array): boolean {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return false
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
  return pngSignature.every((value, index) => bytes[index] === value)
}

function parseSvgDimension(value: string | null): number | null {
  if (!value) return null
  if (value.includes('%')) return null
  const matched = Number.parseFloat(value)
  return Number.isFinite(matched) && matched > 0 ? matched : null
}

function getSvgCanvasSize(svgMarkup: string) {
  const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml')
  const svg = doc.querySelector('svg')
  const fallback = { width: 1600, height: 900 }
  if (!svg) return fallback

  const width = parseSvgDimension(svg.getAttribute('width'))
  const height = parseSvgDimension(svg.getAttribute('height'))
  if (width && height) {
    return { width, height }
  }

  const viewBox = svg.getAttribute('viewBox')?.trim().split(/\s+/).map(Number)
  if (viewBox && viewBox.length === 4 && Number.isFinite(viewBox[2]) && Number.isFinite(viewBox[3])) {
    return {
      width: Math.max(viewBox[2] || fallback.width, 1),
      height: Math.max(viewBox[3] || fallback.height, 1)
    }
  }

  return fallback
}

export async function renderSvgToPngBytes(svgMarkup: string): Promise<Uint8Array> {
  const { width, height } = getSvgCanvasSize(svgMarkup)
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' })
  const objectUrl = URL.createObjectURL(svgBlob)

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const nextImage = new Image()
      nextImage.onload = () => resolve(nextImage)
      nextImage.onerror = () => reject(new Error('SVG 转 PNG 失败'))
      nextImage.src = objectUrl
    })

    const scale = Math.max(1, Math.min(window.devicePixelRatio || 1, 2))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(Math.round(width * scale), 1)
    canvas.height = Math.max(Math.round(height * scale), 1)

    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('PNG 画布不可用')
    }

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob)
          return
        }
        reject(new Error('PNG 导出失败'))
      }, 'image/png')
    })

    return new Uint8Array(await pngBlob.arrayBuffer())
  } catch (error) {
    logger.error('Render SVG to PNG failed', error as Error)
    throw error
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
