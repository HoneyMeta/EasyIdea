import { loggerService } from '@logger'
import { isValidModel } from '@renderer/config/models'
import i18n from '@renderer/i18n'
import type { Model } from '@renderer/types'

import { getDefaultModel, getQuickModel, getTranslateModel } from './AssistantService'
import { completeDirectly } from './directCompletion'

const logger = loggerService.withContext('ReferenceReaderTranslation')

/**
 * Max characters of marked source text sent in one translation request. The translation of a batch has to fit
 * into the reply of models that answer with 4k tokens at most, and small batches show up in the reader sooner.
 */
export const TRANSLATION_BATCH_CHAR_LIMIT = 9000

const TRANSLATION_SYSTEM_PROMPT =
  '你是学术论文翻译助手。请将输入中的每个文本块翻译成自然、准确的中文。必须严格保留 [[[BLOCK:<id>]]] 与 [[[END:<id>]]] 边界标记，按原顺序输出，不要补充任何解释、前后缀或 JSON。'

export type ReaderTranslationBlock = { blockId: string; text: string }

export type ReaderBlockTranslationEntry = {
  blockId: string
  translation: string
}

export type ReaderTranslationAbortSignal = { aborted: boolean; controller?: AbortController }

/** No translate, quick or default model is configured, so nothing can translate. */
export class ReaderTranslationModelMissingError extends Error {
  constructor() {
    super(i18n.t('translate.error.not_configured'))
    this.name = 'ReaderTranslationModelMissingError'
  }
}

export function isReaderTranslationModelMissingError(error: unknown): error is ReaderTranslationModelMissingError {
  return error instanceof ReaderTranslationModelMissingError
}

/**
 * The model reader translations use: the translate model from Settings, else the quick model, else the
 * default model — the same models the rest of EasyIdea uses (EasyIdea account models when signed in, or
 * the user's own providers).
 */
export function resolveReaderTranslationModel(): Model {
  for (const model of [getTranslateModel(), getQuickModel(), getDefaultModel()]) {
    if (isValidModel(model)) {
      return model
    }
  }
  throw new ReaderTranslationModelMissingError()
}

function stripMarkdownCodeFence(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^```(?:\w+)?\s*/i, '')
    .replace(/```$/, '')
    .trim()
}

function throwIfAborted(abortSignal?: ReaderTranslationAbortSignal) {
  if (abortSignal?.aborted || abortSignal?.controller?.signal.aborted) {
    throw new Error('Reader task aborted')
  }
}

export function parseMarkedTranslations(raw: string): ReaderBlockTranslationEntry[] {
  const content = stripMarkdownCodeFence(raw)
  const matches = content.matchAll(/\[\[\[BLOCK:([^\]]+)\]\]\]\s*([\s\S]*?)\s*\[\[\[END:\1\]\]\]/g)
  const entries: ReaderBlockTranslationEntry[] = []
  for (const match of matches) {
    const blockId = String(match[1] || '').trim()
    const translation = String(match[2] || '').trim()
    if (blockId && translation) {
      entries.push({ blockId, translation })
    }
  }
  return entries
}

export function buildMarkedTranslationPrompt(chunk: ReaderTranslationBlock[]): string {
  return chunk
    .map((entry) => [`[[[BLOCK:${entry.blockId}]]]`, entry.text, `[[[END:${entry.blockId}]]]`].join('\n'))
    .join('\n\n')
}

/** Groups blocks into requests of at most TRANSLATION_BATCH_CHAR_LIMIT characters (a larger block goes alone). */
export function chunkTranslationBlocks(entries: ReaderTranslationBlock[]): ReaderTranslationBlock[][] {
  const chunks: ReaderTranslationBlock[][] = []
  let currentChunk: ReaderTranslationBlock[] = []
  let currentLength = 0

  for (const entry of entries) {
    const blockText = buildMarkedTranslationPrompt([entry])
    if (currentChunk.length > 0 && currentLength + blockText.length > TRANSLATION_BATCH_CHAR_LIMIT) {
      chunks.push(currentChunk)
      currentChunk = []
      currentLength = 0
    }
    currentChunk.push(entry)
    currentLength += blockText.length
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk)
  }
  return chunks
}

/**
 * Translates one chunk of marked blocks into Chinese with the configured model. When the reply cannot be
 * parsed, retries block by block; blocks a cut-off reply left out are asked for once more. Throws
 * ReaderTranslationModelMissingError when no model is configured.
 */
export async function requestReaderBlockTranslations(
  chunk: ReaderTranslationBlock[],
  abortSignal?: ReaderTranslationAbortSignal
): Promise<ReaderBlockTranslationEntry[]> {
  const translated = await requestTranslationsOnce(chunk, abortSignal)
  const done = new Set(translated.map((entry) => entry.blockId))
  const missing = chunk.filter((entry) => !done.has(entry.blockId))
  if (missing.length === 0 || missing.length === chunk.length) return translated

  try {
    return [...translated, ...(await requestTranslationsOnce(missing, abortSignal))]
  } catch (error) {
    throwIfAborted(abortSignal)
    logger.warn('Blocks the translation left out could not be translated', {
      missing: missing.length,
      error: error instanceof Error ? error.message : String(error)
    })
    return translated
  }
}

async function requestTranslationsOnce(
  chunk: ReaderTranslationBlock[],
  abortSignal?: ReaderTranslationAbortSignal
): Promise<ReaderBlockTranslationEntry[]> {
  throwIfAborted(abortSignal)
  const model = resolveReaderTranslationModel()

  let rawContent: string
  try {
    rawContent = await completeDirectly({
      model,
      callType: 'reader-translation',
      systemPrompt: TRANSLATION_SYSTEM_PROMPT,
      userPrompt: buildMarkedTranslationPrompt(chunk),
      signal: abortSignal?.controller?.signal,
      showDialogs: true
    })
  } catch (error) {
    throwIfAborted(abortSignal)
    throw error
  }
  throwIfAborted(abortSignal)

  const parsed = parseMarkedTranslations(rawContent)
  if (!parsed.length && chunk.length > 0) {
    logger.warn('Reader translation returned no parsable blocks', {
      chunkSize: chunk.length,
      preview: rawContent.slice(0, 400)
    })
    if (chunk.length > 1) {
      const fallbackResults: ReaderBlockTranslationEntry[] = []
      for (const entry of chunk) {
        try {
          fallbackResults.push(...(await requestTranslationsOnce([entry], abortSignal)))
        } catch (error) {
          if (abortSignal?.aborted || abortSignal?.controller?.signal.aborted) {
            throw error
          }
          logger.warn('Reader single-block translation fallback failed', {
            blockId: entry.blockId,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }
      if (fallbackResults.length > 0) {
        return fallbackResults
      }
    }
    throw new Error('翻译接口返回了不可解析的结果，请稍后重试')
  }
  return parsed
}
