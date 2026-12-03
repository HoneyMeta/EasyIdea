import type { OpenCodeMessagePart } from '@renderer/pages/project/plan-mode/openCodeMessageParts'
import { toFileRenderUri } from '@renderer/services/AssetReferenceService'
import type { ToolMessageBlock } from '@renderer/types/newMessage'

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|bmp|webp|svg)(?:$|[?#])/i
const LOCAL_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/

const DISPLAY_IMAGE_ARRAY_FIELDS = ['displayImages']
const DISPLAY_IMAGE_FIELDS = ['displayImageUrl', 'displayImage']

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseJsonLike(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value
  }

  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }

  if (!/^[{["]/.test(trimmed)) {
    return trimmed
  }

  try {
    return JSON.parse(trimmed)
  } catch {
    return trimmed
  }
}

function hasImageExtension(value: string) {
  return IMAGE_EXTENSION_RE.test(value)
}

function normalizeImageSource(value: unknown, assumeImage = false): string {
  if (typeof value !== 'string') {
    return ''
  }

  const raw = value.trim()
  if (!raw) {
    return ''
  }

  if (/^data:image\//i.test(raw)) {
    return raw
  }

  if (/^https?:\/\//i.test(raw)) {
    return assumeImage || hasImageExtension(raw) ? raw : ''
  }

  if (/^file:\/\//i.test(raw)) {
    return assumeImage || hasImageExtension(raw) ? raw : ''
  }

  if (LOCAL_PATH_RE.test(raw)) {
    return assumeImage || hasImageExtension(raw) ? toFileRenderUri(raw) : ''
  }

  return ''
}

function addImageSource(sources: string[], seen: Set<string>, value: unknown, assumeImage = false) {
  const normalized = normalizeImageSource(value, assumeImage)
  if (!normalized || seen.has(normalized)) {
    return
  }

  seen.add(normalized)
  sources.push(normalized)
}

function collectImageCandidates(sources: string[], seen: Set<string>, value: unknown, assumeImage = false) {
  const parsedValue = parseJsonLike(value)

  if (Array.isArray(parsedValue)) {
    for (const entry of parsedValue) {
      addImageSource(sources, seen, entry, assumeImage)
    }
    return
  }

  addImageSource(sources, seen, parsedValue, assumeImage)
}

function collectExplicitImages(sources: string[], seen: Set<string>, record: Record<string, unknown>) {
  for (const field of DISPLAY_IMAGE_ARRAY_FIELDS) {
    collectImageCandidates(sources, seen, record[field], true)
  }

  for (const field of DISPLAY_IMAGE_FIELDS) {
    addImageSource(sources, seen, record[field], true)
  }
}

function dataUriFromMcpImageContent(content: Record<string, unknown>) {
  const data = typeof content.data === 'string' ? content.data.trim() : ''
  if (!data) {
    return ''
  }

  if (/^data:image\//i.test(data)) {
    return data
  }

  const mimeType =
    typeof content.mimeType === 'string' && content.mimeType.trim() ? content.mimeType.trim() : 'image/png'
  return `data:${mimeType};base64,${data}`
}

function expandToolOutputPayloads(output: unknown): unknown[] {
  const payload = parseJsonLike(output)
  const payloads: unknown[] = []

  if (isRecord(payload) && Array.isArray(payload.content)) {
    for (const content of payload.content) {
      if (!isRecord(content)) {
        continue
      }

      if (content.type === 'image') {
        const dataUri = dataUriFromMcpImageContent(content)
        if (dataUri) {
          payloads.push({ displayImages: [dataUri] })
        }
        continue
      }

      if (content.type === 'resource') {
        const resource = isRecord(content.resource) ? content.resource : undefined
        const uri = typeof resource?.uri === 'string' ? resource.uri : ''
        const mimeType = typeof resource?.mimeType === 'string' ? resource.mimeType : ''
        if (uri && mimeType.toLowerCase().startsWith('image/')) {
          payloads.push({ displayImages: [uri] })
        }
        continue
      }

      if (content.type === 'text') {
        payloads.push(parseJsonLike(content.text))
      }
    }
    return payloads
  }

  payloads.push(payload)
  return payloads
}

export function extractGeneratedImageSourcesFromToolOutput({ output }: { output: unknown }): string[] {
  const sources: string[] = []
  const seen = new Set<string>()

  for (const payload of expandToolOutputPayloads(output)) {
    if (isRecord(payload)) {
      collectExplicitImages(sources, seen, payload)
    }
  }

  return sources
}

export function extractGeneratedImageSourcesFromToolBlocks(blocks: ToolMessageBlock[]): string[] {
  const sources: string[] = []
  const seen = new Set<string>()

  for (const block of blocks) {
    const toolResponse = block.metadata?.rawMcpToolResponse as Record<string, unknown> | undefined
    if (!toolResponse) {
      continue
    }

    const blockSources = extractGeneratedImageSourcesFromToolOutput({
      output: toolResponse.response
    })

    for (const src of blockSources) {
      if (!seen.has(src)) {
        seen.add(src)
        sources.push(src)
      }
    }
  }

  return sources
}

export function extractGeneratedImageSourcesFromOpenCodeParts(parts: OpenCodeMessagePart[]): string[] {
  const sources: string[] = []
  const seen = new Set<string>()

  for (const part of parts) {
    if (part.type !== 'tool' || part.status === 'running') {
      continue
    }

    const partSources = extractGeneratedImageSourcesFromToolOutput({
      output: part.output
    })

    for (const src of partSources) {
      if (!seen.has(src)) {
        seen.add(src)
        sources.push(src)
      }
    }
  }

  return sources
}
