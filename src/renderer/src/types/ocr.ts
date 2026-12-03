/**
 * Text-region detection and image-text erasing: the payloads exchanged with the
 * main process when a picture's text is located and painted over.
 */
import type { ImageFileMetadata } from '.'

/** Files the text-region detector accepts. */
export type SupportedOcrFile = ImageFileMetadata

/** Axis-aligned box in image pixels. */
export interface OcrTextRegionBoundingBox {
  x: number
  y: number
  width: number
  height: number
}

/** One run of text found in an image. `polygon` is the exact outline when the detector provides it. */
export interface OcrTextRegion {
  id?: string
  text: string
  confidence?: number
  bbox: OcrTextRegionBoundingBox
  polygon?: Array<[number, number]>
  source?: string
}

export interface OcrTextRegionResult {
  providerId: string
  regions: OcrTextRegion[]
  rawText?: string
  imageWidth?: number
  imageHeight?: number
}

/** How one region was painted over: the sampled fill colour and how uniform the surroundings were. */
export interface ImageTextEraseRegionResult {
  id?: string
  fillColor: string
  needsReview: boolean
  variance: number
  sampleCount: number
  bbox: OcrTextRegionBoundingBox
}

export interface ImageTextEraseRegionsRequest {
  imagePath: string
  outputPath: string
  originalOutputPath?: string
  embeddedImagePath?: string
  regions: OcrTextRegion[]
  /** Extra pixels erased around each box. */
  padding?: number
  /** Width of the ring sampled around each box to pick the fill colour. */
  samplePadding?: number
}

export interface ImageTextEraseRegionsResult {
  outputPath: string
  originalOutputPath?: string
  embeddedImagePath?: string
  embeddedImageMime?: string
  width: number
  height: number
  regions: ImageTextEraseRegionResult[]
}
