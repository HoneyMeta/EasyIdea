/// <reference lib="webworker" />

import { loggerService } from '@logger'
import { LRUCache } from 'lru-cache'
import type { HighlighterCore, SpecialLanguage } from 'shiki/core'

// This file is bundled as its own worker: keep its imports few and free of app state.
import { highlightPiece, StreamTokenizer } from '../services/ShikiStreamTokenizer'

/*
 * Off-main-thread syntax highlighting for code that arrives while a reply is streaming.
 * ShikiStreamService posts `{ id, type, ...}` requests; every request gets exactly one reply
 * `{ id, type: '<type>-result', result }`, or `{ id, type: 'error', error }` when it fails.
 */

declare const self: DedicatedWorkerGlobalScope

const log = loggerService.initWindowSource('Worker').withContext('ShikiStream')

interface Request {
  id: number
  type: string
  callerId?: string
  chunk?: string
  language?: string
  theme?: string
  languages?: string[]
  themes?: string[]
}

/** Used when the requested grammar or theme cannot be loaded. */
const FALLBACK_LANGUAGE = 'text'
const FALLBACK_THEME = 'one-light'
/** Built into shiki; there is no bundled grammar to import for these. */
const BUILTIN_LANGUAGES = new Set(['text', 'ansi'])

let highlighter: HighlighterCore | null = null

/** One tokenizer per code block (caller), language and theme; each keeps its own streaming state. */
const tokenizers = new LRUCache<string, StreamTokenizer>({
  max: 100,
  ttl: 15 * 60 * 1000,
  updateAgeOnGet: true,
  dispose: (tokenizer) => tokenizer?.clear()
})

function requireHighlighter(): HighlighterCore {
  if (!highlighter) throw new Error('Highlighter not initialized')
  return highlighter
}

/** Makes `language` available, or plain text when shiki has no such grammar. */
async function loadLanguage(core: HighlighterCore, language: string): Promise<string> {
  if (core.getLoadedLanguages().includes(language)) return language
  try {
    if (BUILTIN_LANGUAGES.has(language)) {
      await core.loadLanguage(language as SpecialLanguage)
    } else {
      const { bundledLanguages } = await import('shiki')
      await core.loadLanguage(await bundledLanguages[language]())
    }
    return language
  } catch {
    await core.loadLanguage(FALLBACK_LANGUAGE)
    return FALLBACK_LANGUAGE
  }
}

/** Makes `theme` available, or the fallback theme when it cannot be loaded. */
async function loadTheme(core: HighlighterCore, theme: string): Promise<string> {
  if (core.getLoadedThemes().includes(theme)) return theme
  const { bundledThemes } = await import('shiki')
  try {
    await core.loadTheme(await bundledThemes[theme]())
    return theme
  } catch (error) {
    log.debug(`Theme '${theme}' could not be loaded; using '${FALLBACK_THEME}'`, error as Error)
    await core.loadTheme(await bundledThemes[FALLBACK_THEME]())
    return FALLBACK_THEME
  }
}

async function tokenizerFor(callerId: string, language: string, theme: string): Promise<StreamTokenizer> {
  // keyed by what was asked for, so a fallback is not retried on every chunk
  const key = `${callerId}-${language}-${theme}`
  const cached = tokenizers.get(key)
  if (cached) return cached

  const core = requireHighlighter()
  const tokenizer = new StreamTokenizer({
    highlighter: core,
    lang: await loadLanguage(core, language),
    theme: await loadTheme(core, theme)
  })
  tokenizers.set(key, tokenizer)
  return tokenizer
}

/** Feeds the next piece of a code block to its tokenizer; on failure returns the piece uncoloured. */
function highlightChunk(callerId: string, chunk: string, language: string, theme: string) {
  return highlightPiece(
    () => tokenizerFor(callerId, language, theme),
    chunk,
    (error) => log.error('Highlighting a streamed code chunk failed', error)
  )
}

/** Reply of the requests that only need an acknowledgement. */
const DONE = { success: true }

const handlers: Record<string, (request: Request) => unknown> = {
  async init({ languages, themes }) {
    if (!languages || !themes) throw new Error('Missing required init parameters')
    const { createHighlighter } = await import('shiki')
    highlighter = await createHighlighter({ langs: languages, themes })
    return DONE
  },

  highlight({ callerId, chunk, language, theme }) {
    requireHighlighter()
    if (!callerId || !chunk || !language || !theme) throw new Error('Missing required highlight parameters')
    return highlightChunk(callerId, chunk, language, theme)
  },

  /** Drops every tokenizer of one code block (any language or theme). */
  cleanup({ callerId }) {
    if (!callerId) throw new Error('Missing callerId for cleanup')
    const prefix = `${callerId}-`
    for (const key of [...tokenizers.keys()]) {
      if (key.startsWith(prefix)) tokenizers.delete(key)
    }
    return DONE
  },

  dispose() {
    tokenizers.clear()
    highlighter?.dispose()
    highlighter = null
    return DONE
  }
}

self.onmessage = async ({ data: request }: MessageEvent<Request>) => {
  const { id, type } = request
  try {
    const handle = Object.hasOwn(handlers, type) ? handlers[type] : undefined
    if (!handle) throw new Error(`Unknown command: ${type}`)
    self.postMessage({ id, type: `${type}-result`, result: await handle(request) })
  } catch (error) {
    self.postMessage({ id, type: 'error', error: error instanceof Error ? error.message : String(error) })
  }
}
