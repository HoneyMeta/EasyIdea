import { loggerService } from '@logger'
import * as shikiSetup from '@renderer/utils/shiki'
import { LRUCache } from 'lru-cache'
import type { HighlighterGeneric } from 'shiki/core'

import { highlightPiece, type StreamedLines, StreamTokenizer } from './ShikiStreamTokenizer'

const log = loggerService.withContext('ShikiStreamService')

/** Attributes Shiki puts on its `<pre>` for a language and theme (class name, colours). */
export interface ShikiPreProperties {
  class: string
  style: string
  tabindex: number
}

/**
 * Token lines for the code received so far. Before appending `lines`, the caller drops the last
 * `recall` lines it shows; `recall` -1 means the lines replace everything shown.
 */
export type HighlightChunkResult = StreamedLines

const MINUTE = 60 * 1000
/** Tokenizers and remembered code, both per code block, language and theme. */
const PER_BLOCK_CACHE = { max: 100, ttl: 30 * MINUTE, updateAgeOnGet: true }
/** Code blocks kept off the worker after a worker failure. */
const MAIN_THREAD_BLOCKS = { max: 500, ttl: 12 * 60 * MINUTE }

/** Give up on the worker after this many failed starts (until `dispose`). */
const WORKER_START_LIMIT = 2
const WORKER_TIMEOUT_MS: Record<string, number> = { init: 5000, highlight: 30000 }
const WORKER_DEFAULT_TIMEOUT_MS = 10000

type WorkerRequest = { type: string } & Record<string, unknown>
type WorkerReply = { id: number; type: string; result?: unknown; error?: string }

const blockKey = (block: string, lang: string, theme: string) => `${block}-${lang}-${theme}`
const ofBlock = (block: string) => (key: string) => key.startsWith(`${block}-`)

function forgetKeys(cache: LRUCache<string, any>, matches: (key: string) => boolean) {
  for (const key of [...cache.keys()]) {
    if (matches(key)) cache.delete(key)
  }
}

/**
 * Request/response link to `shiki-stream.worker`. Each request gets one answer: the worker's
 * reply, a timeout, or an error when the worker goes away.
 */
class HighlightWorker {
  private running: Worker | null = null
  private starting: Promise<void> | null = null
  private failedStarts = 0
  private nextId = 0
  private readonly waiting = new Map<number, (error: Error | null, result?: unknown) => void>()

  /** Started and initialised. */
  get ready(): boolean {
    return this.running !== null && this.starting === null
  }

  /**
   * Starts the worker when it is not running yet. Callers that arrive during a start wait for the
   * same start. Resolves without a worker where Workers do not exist or after too many failures;
   * rejects when this start fails.
   */
  start(): Promise<void> {
    if (this.starting) return this.starting
    const unavailable = this.running !== null || typeof Worker === 'undefined'
    if (unavailable || this.failedStarts >= WORKER_START_LIMIT) {
      if (!unavailable) log.debug('ShikiStream worker failed to start too often; highlighting stays on the main thread')
      return Promise.resolve()
    }
    this.starting = this.launch().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  request<T>(message: WorkerRequest): Promise<T> {
    const target = this.running
    if (!target) return Promise.reject(new Error('Worker not available'))

    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      // `answer` only runs after this line: from the timer, the worker's reply or a failed postMessage
      const timer = setTimeout(
        () => answer(new Error(`Worker ${message.type} request timed out`)),
        WORKER_TIMEOUT_MS[message.type] ?? WORKER_DEFAULT_TIMEOUT_MS
      )
      const answer = (error: Error | null, result?: unknown) => {
        clearTimeout(timer)
        this.waiting.delete(id)
        if (error) reject(error)
        else resolve(result as T)
      }
      this.waiting.set(id, answer)
      try {
        target.postMessage({ id, ...message })
      } catch (error) {
        answer(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  /** Stops the worker; requests still waiting fail. A later `start` begins afresh. */
  close(): void {
    const target = this.running
    if (target) {
      try {
        target.postMessage({ id: this.nextId++, type: 'dispose' })
      } catch (error) {
        log.warn('Could not ask the highlight worker to dispose:', error as Error)
      }
      target.terminate()
      this.running = null
    }
    for (const answer of [...this.waiting.values()]) answer(new Error('Worker closed'))
    this.starting = null
    this.failedStarts = 0
  }

  private async launch(): Promise<void> {
    try {
      const { default: ShikiWorker } = await import('../workers/shiki-stream.worker?worker')
      const target = new ShikiWorker()
      target.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        this.waiting.get(data.id)?.(data.type === 'error' ? new Error(data.error) : null, data.result)
      }
      this.running = target
      await this.request({ type: 'init', languages: shikiSetup.DEFAULT_LANGUAGES, themes: shikiSetup.DEFAULT_THEMES })
      this.failedStarts = 0
    } catch (error) {
      this.running?.terminate()
      this.running = null
      this.failedStarts++
      throw error
    }
  }
}

/**
 * Incremental Shiki highlighting for code blocks that grow while a reply streams in.
 *
 * Callers pass the whole code each time. When it only grew, just the new text is tokenized;
 * otherwise the block starts over and the result replaces everything (`recall` -1). Tokenizing
 * runs in a worker when one is available and on the main thread otherwise.
 */
class StreamingHighlighter {
  private readonly worker = new HighlightWorker()
  /** The shared highlighter, for main-thread tokenizers and `<pre>` attributes. */
  private shared: HighlighterGeneric<any, any> | null = null
  private readonly localTokenizers = new LRUCache<string, StreamTokenizer>({
    ...PER_BLOCK_CACHE,
    dispose: (tokenizer) => tokenizer?.clear()
  })
  /** Code of each block at its last successful highlight. */
  private readonly lastCode = new LRUCache<string, string>(PER_BLOCK_CACHE)
  /**
   * Blocks whose worker request failed or timed out (usually very long code). They stay on the
   * main thread; their tokenizer there starts without the worker's state.
   */
  private readonly mainThreadBlocks = new LRUCache<string, boolean>(MAIN_THREAD_BLOCKS)

  /** Attributes for the `<pre>` around highlighted code, taken from a one-character sample. */
  async getShikiPreProperties(lang: string, themeName: string): Promise<ShikiPreProperties> {
    const { highlighter, loadedLang, loadedTheme } = await this.prepare(lang, themeName)
    const root = highlighter.codeToHast('1', { lang: loadedLang, theme: loadedTheme })
    return (root.children[0] as unknown as { properties: ShikiPreProperties }).properties
  }

  /** Highlights the code of `block` as it is now; see `HighlightChunkResult` for `recall`. */
  async highlightStreamingCode(code: string, lang: string, theme: string, block: string) {
    const key = blockKey(block, lang, theme)
    const before = this.lastCode.get(key) ?? ''
    if (code === before) return { lines: [], recall: 0 }

    const grew = code.length > before.length && code.startsWith(before)
    if (!grew) this.cleanupTokenizers(block)
    const tokens = await this.highlight(grew ? code.slice(before.length) : code, lang, theme, block)
    this.lastCode.set(key, code)
    return grew ? tokens : { ...tokens, recall: -1 }
  }

  /** Forgets `block` in every language and theme. */
  cleanupTokenizers(block: string): void {
    if (this.worker.ready) {
      this.worker
        .request({ type: 'cleanup', callerId: block })
        .catch((error) => log.error('Could not clean up a worker tokenizer:', error as Error))
    }
    forgetKeys(this.lastCode, ofBlock(block))
    forgetKeys(this.localTokenizers, ofBlock(block))
  }

  /** Stops the worker and forgets every block. The shared highlighter itself stays alive. */
  dispose(): void {
    this.worker.close()
    this.mainThreadBlocks.clear()
    this.localTokenizers.clear()
    this.lastCode.clear()
    this.shared = null
  }

  /** Tokenizes the next piece of a block, in the worker when possible. */
  private async highlight(piece: string, lang: string, theme: string, block: string): Promise<HighlightChunkResult> {
    if (!this.mainThreadBlocks.has(block)) {
      await this.worker
        .start()
        .catch((error) => log.warn('Highlight worker did not start; using the main thread:', error as Error))
      if (this.worker.ready) {
        try {
          const request = { type: 'highlight', callerId: block, chunk: piece, language: lang, theme }
          return await this.worker.request<HighlightChunkResult>(request)
        } catch (error) {
          this.mainThreadBlocks.set(block, true)
          log.error(`Worker highlight failed for ${block}; this block stays on the main thread:`, error as Error)
        }
      }
    }
    return highlightPiece(
      () => this.localTokenizer(block, lang, theme),
      piece,
      (error) => log.error('Main-thread highlighting failed:', error)
    )
  }

  private async localTokenizer(block: string, lang: string, theme: string): Promise<StreamTokenizer> {
    const key = blockKey(block, lang, theme)
    const cached = this.localTokenizers.get(key)
    if (cached) return cached

    const { highlighter, loadedLang, loadedTheme } = await this.prepare(lang, theme)
    const tokenizer = new StreamTokenizer({ highlighter, lang: loadedLang, theme: loadedTheme })
    this.localTokenizers.set(key, tokenizer)
    return tokenizer
  }

  /** The shared highlighter with `lang` and `theme` loaded, or their fallbacks. */
  private async prepare(lang: string, theme: string) {
    this.shared ??= await shikiSetup.getHighlighter()
    const highlighter = this.shared
    const loadedLang = await shikiSetup.loadLanguageIfNeeded(highlighter, lang)
    const loadedTheme = await shikiSetup.loadThemeIfNeeded(highlighter, theme)
    return { highlighter, loadedLang, loadedTheme }
  }
}

export const shikiStreamService = new StreamingHighlighter()
