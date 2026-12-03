import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

import type { TextStreamPart } from 'ai'

const MAX_LINES = 2_000
const MAX_BYTES = 50 * 1024
const PREVIEW_MAX_LINES = 200
const PREVIEW_MAX_BYTES = 8 * 1024
const OUTPUT_DIR = path.join('.claude', 'tool-output')

type AgentChunk = TextStreamPart<Record<string, any>>

export interface PersistedToolOutputMetadata extends Record<string, string> {
  outputPath: string
  preview: string
}

type PersistedToolOutputResult = {
  additionalContext?: string
  metadata?: PersistedToolOutputMetadata
  outputPath?: string
  preview?: string
}

const persistedOutputCache = new Map<string, PersistedToolOutputResult>()

function sanitizePart(value: string): string {
  return (
    value
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'tool'
  )
}

function collectText(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) return []
  if (typeof value === 'string') return value ? [value] : []
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return [String(value)]
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectText(item, depth + 1))
  }
  if (typeof value !== 'object') return []

  const record = value as Record<string, unknown>
  const prioritized = ['stdout', 'stderr', 'output', 'result', 'content', 'text', 'message']
    .flatMap((key) => collectText(record[key], depth + 1))
    .filter(Boolean)
  if (prioritized.length > 0) return prioritized

  try {
    return [JSON.stringify(value, null, 2)]
  } catch {
    return []
  }
}

export function extractToolResponseText(value: unknown): string {
  return collectText(value).filter(Boolean).join('\n\n').trim()
}

export function shouldPersistToolOutput(text: string): boolean {
  return text.split('\n').length > MAX_LINES || Buffer.byteLength(text, 'utf8') > MAX_BYTES
}

export function buildToolOutputPreview(text: string): string {
  const lines = text.split('\n')
  const preview: string[] = []
  let bytes = 0

  for (let index = 0; index < lines.length && preview.length < PREVIEW_MAX_LINES; index += 1) {
    const next = lines[index]
    const size = Buffer.byteLength(next, 'utf8') + (preview.length > 0 ? 1 : 0)
    if (bytes + size > PREVIEW_MAX_BYTES) break
    preview.push(next)
    bytes += size
  }

  const removedLines = Math.max(lines.length - preview.length, 0)
  if (removedLines === 0) return preview.join('\n')
  return `${preview.join('\n')}\n\n...${removedLines} lines truncated...`
}

export function buildPersistedToolOutputMessage(input: {
  toolName: string
  outputPath: string
  preview: string
}): string {
  return (
    `The ${input.toolName} output was truncated and saved to ${input.outputPath}. ` +
    `Use Read with offset/limit or Grep on that file for follow-up inspection instead of re-running everything.\n\n` +
    `Saved preview:\n${input.preview}`
  )
}

export async function persistLargeToolOutput(input: {
  cwd: string
  toolName: string
  toolResponse: unknown
  toolUseId?: string
}): Promise<PersistedToolOutputResult> {
  const text = extractToolResponseText(input.toolResponse)
  if (!text || !shouldPersistToolOutput(text)) {
    return {}
  }

  const cacheKey = `${input.cwd}:${input.toolName}:${input.toolUseId ?? ''}`
  const cached = persistedOutputCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const dir = path.join(input.cwd, OUTPUT_DIR)
  await fs.mkdir(dir, { recursive: true })

  const id = sanitizePart(input.toolUseId ?? randomUUID())
  const tool = sanitizePart(input.toolName)
  const outputPath = path.join(dir, `${Date.now()}-${tool}-${id}.txt`)
  await fs.writeFile(outputPath, text, 'utf8')

  const preview = buildToolOutputPreview(text)
  const metadata = {
    outputPath,
    preview
  }
  const result = {
    outputPath,
    preview,
    metadata,
    additionalContext: buildPersistedToolOutputMessage({
      toolName: input.toolName,
      outputPath,
      preview
    })
  }

  persistedOutputCache.set(cacheKey, result)

  return result
}

export async function prepareToolResultChunkForClient(input: { chunk: AgentChunk; cwd: string }): Promise<AgentChunk> {
  const { chunk, cwd } = input
  if (chunk.type !== 'tool-result' || !chunk.toolCallId) {
    return chunk
  }

  const persisted = await persistLargeToolOutput({
    cwd,
    toolName: chunk.toolName ?? 'tool',
    toolResponse: chunk.output,
    toolUseId: chunk.toolCallId
  })

  if (!persisted.outputPath || !persisted.preview) {
    return chunk
  }

  return {
    ...chunk,
    providerMetadata: {
      ...chunk.providerMetadata,
      ...(persisted.metadata
        ? {
            easyidea: {
              ...((chunk.providerMetadata as Record<string, unknown> | undefined)?.easyidea as Record<string, unknown>),
              persistedToolOutput: persisted.metadata
            }
          }
        : {})
    },
    output: buildPersistedToolOutputMessage({
      toolName: chunk.toolName ?? 'tool',
      outputPath: persisted.outputPath,
      preview: persisted.preview
    })
  }
}
