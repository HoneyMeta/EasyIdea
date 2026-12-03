import type { ImageFileMetadata, OcrTextRegionResult, SupportedOcrFile } from '@types'
import { isImageFileMetadata } from '@types'
import { readFile } from 'fs/promises'

import { easyIdeaAuthBrokerService } from '../EasyIdeaAuthBrokerService'

type ManagedOcrResponsePayload = {
  data?: OcrTextRegionResult
  error?: string
  message?: string
  success?: boolean
} & Partial<OcrTextRegionResult>

/**
 * Reads the picture and flattens it to a high-contrast grey PNG, which the text-region detector reads best.
 * sharp is imported lazily so the native module only loads when someone actually asks for OCR.
 */
async function readImageForOcr(filePath: string): Promise<Buffer> {
  const original = await readFile(filePath)
  const { default: sharp } = await import('sharp')
  return sharp(original).grayscale().normalize().sharpen().png({ quality: 100 }).toBuffer()
}

function getMimeType(file: ImageFileMetadata): string {
  const ext = String(file.ext || file.name || '').toLowerCase()
  if (ext.endsWith('.jpg') || ext.endsWith('.jpeg')) return 'image/jpeg'
  if (ext.endsWith('.webp')) return 'image/webp'
  if (ext.endsWith('.bmp')) return 'image/bmp'
  return 'image/png'
}

function normalizeManagedOcrPayload(payload: ManagedOcrResponsePayload): OcrTextRegionResult {
  const result = payload.data || payload
  if (!Array.isArray(result.regions)) {
    throw new Error(payload.message || payload.error || 'EasyIdea OCR response did not include text regions')
  }

  return {
    providerId: result.providerId || 'paddleocr',
    regions: result.regions,
    rawText: result.rawText,
    imageWidth: result.imageWidth,
    imageHeight: result.imageHeight
  }
}

export class EasyIdeaOcrTextRegionService {
  public async detectTextRegions(file: SupportedOcrFile): Promise<OcrTextRegionResult> {
    if (!isImageFileMetadata(file)) {
      throw new Error('Only image files are supported currently')
    }

    const buffer = await readImageForOcr(file.path)
    const response = await easyIdeaAuthBrokerService.authorizedFetch(
      '/api/easyidea/v1/ocr/text-regions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          fileBase64: buffer.toString('base64'),
          fileName: file.origin_name || file.name,
          fileType: 'image',
          mimeType: getMimeType(file)
        })
      },
      { purpose: 'ocr_text_regions' }
    )

    const payload = (await response.json().catch(() => ({}))) as ManagedOcrResponsePayload
    if (!response.ok) {
      throw new Error(payload.message || payload.error || `EasyIdea OCR request failed: HTTP ${response.status}`)
    }

    return normalizeManagedOcrPayload(payload)
  }
}

export const easyIdeaOcrTextRegionService = new EasyIdeaOcrTextRegionService()
