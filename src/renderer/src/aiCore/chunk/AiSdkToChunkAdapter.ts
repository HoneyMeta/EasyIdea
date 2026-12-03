/**
 * Reads an AI SDK `fullStream` and reports it as EasyIdea chunks.
 *
 * Text arrives as TEXT_START / TEXT_DELTA / TEXT_COMPLETE, reasoning as THINKING_START / THINKING_DELTA
 * (always the reasoning so far) / THINKING_COMPLETE, cited sources as one web-search chunk per step,
 * generated files as images, failures and aborts as ERROR chunks, and the end of the answer as
 * BLOCK_COMPLETE + LLM_RESPONSE_COMPLETE with usage and timing.
 *
 * The callers pass no tools and do not ask for raw chunks, so tool and raw parts are not expected and
 * are ignored like any other unknown part.
 */
import type { AISDKWebSearchResult, WebSearchResults } from '@renderer/types'
import { WebSearchSource as Source } from '@renderer/types'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import { ProviderSpecificError } from '@renderer/types/provider-specific-error'
import { formatErrorMessage } from '@renderer/utils/error'
import { AISDKError, type TextStreamPart, type ToolSet } from 'ai'

type Part = TextStreamPart<ToolSet>
type PartOf<T extends Part['type']> = Extract<Part, { type: T }>
type Usage = { inputTokens?: number | null; outputTokens?: number | null; totalTokens?: number | null }

/**
 * The web-search source reported for sources cited by a provider, by its metadata key. OpenAI's
 * citations come from the Responses API; providers not listed report the generic AI SDK source.
 */
const citingSources: Record<string, Source> = Object.fromEntries([
  [Source.OPENAI, Source.OPENAI_RESPONSE],
  ...[Source.ANTHROPIC, Source.OPENROUTER, Source.GEMINI, Source.QWEN].map((same) => [same, same]),
  ...[Source.HUNYUAN, Source.ZHIPU, Source.GROK, Source.WEBSEARCH].map((same) => [same, same])
])

/** Where the answer stands while one stream is read. */
class AnswerState {
  text = ''
  reasoning = ''
  sources: AISDKWebSearchResult[] = []
  sawText = false
  sawExtras = false
}

/** Start of the response and its first token, for the metrics of the finish chunk. */
class Stopwatch {
  private startedAt: number | null = null
  private firstTokenAt: number | null = null

  start() {
    this.startedAt = Date.now()
    this.firstTokenAt = null
  }

  /** Notes the first token; only while the response is being timed. */
  token() {
    if (this.firstTokenAt === null && this.startedAt !== null) this.firstTokenAt = Date.now()
  }

  stop() {
    this.startedAt = null
    this.firstTokenAt = null
  }

  /** Milliseconds to the first token and from it to now; a non-empty answer takes at least 1 ms. */
  metrics(usage: Usage | undefined) {
    if (usage === undefined || usage === null) return undefined
    const tokens = usage.outputTokens ?? 0
    const at = Date.now()
    const began = this.startedAt ?? at
    const first = this.firstTokenAt
    const writing = Math.max(at - (first ?? began), 0)
    const waited = first === null ? 0 : Math.max(first - began, 0)
    return {
      completion_tokens: tokens,
      time_first_token_millsec: waited,
      time_completion_millsec: writing || (tokens > 0 ? 1 : 0)
    }
  }
}

/** Errors that did not come from the AI SDK are wrapped so the chunk always carries an AI SDK error. */
function asSdkError(error: unknown) {
  if (AISDKError.isInstance(error)) return error
  return new ProviderSpecificError({ message: formatErrorMessage(error), provider: 'unknown', cause: error })
}

class StreamChunkRelay {
  private readonly clock = new Stopwatch()
  private readonly accumulate: boolean
  private holdBackEmptyFinish = false
  private endedEmpty = false

  /** What each kind of part does; parts of other kinds are ignored. */
  private readonly handlers: { [T in Part['type']]?: (part: PartOf<T>, answer: AnswerState) => void } = {
    'text-start': (_part, answer) => {
      // some providers never end their reasoning; the answer text ends it
      this.closeReasoning(answer)
      this.emit({ type: ChunkType.TEXT_START })
    },
    'text-delta': (part, answer) => this.takeText(part.text || '', answer),
    'text-end': (part, answer) => {
      const full = (part.providerMetadata?.text?.value as string | undefined) ?? answer.text ?? ''
      if (full) answer.sawText = true
      this.emit({ type: ChunkType.TEXT_COMPLETE, text: full })
      answer.text = ''
    },
    'reasoning-start': () => this.emit({ type: ChunkType.THINKING_START }),
    'reasoning-delta': (part, answer) => {
      answer.reasoning += part.text || ''
      if (part.text) this.clock.token()
      this.emit({ type: ChunkType.THINKING_DELTA, text: answer.reasoning })
    },
    'reasoning-end': (_part, answer) => this.closeReasoning(answer),
    source: (part, answer) => {
      if (part.sourceType !== 'url') return
      const source: Record<string, unknown> = { ...part }
      delete source.sourceType
      answer.sources.push(source as unknown as AISDKWebSearchResult)
    },
    'finish-step': (part, answer) => this.reportSearch(part.providerMetadata, answer),
    file: (part, answer) => {
      answer.sawExtras = true
      const images = [`data:${part.file.mediaType};base64,${part.file.base64}`]
      this.emit({ type: ChunkType.IMAGE_COMPLETE, image: { type: 'base64', images } })
    },
    finish: (part, answer) => this.finish(part.totalUsage, answer),
    abort: () => this.emit({ type: ChunkType.ERROR, error: new DOMException('Request was aborted', 'AbortError') }),
    error: (part) => this.emit({ type: ChunkType.ERROR, error: asSdkError(part.error) })
  }

  /**
   * @param onChunk receives every chunk
   * @param options.accumulate the model sends text increments: TEXT_DELTA then carries the text so far
   */
  constructor(
    private readonly onChunk: (chunk: Chunk) => void,
    options: { accumulate?: boolean } = {}
  ) {
    this.accumulate = Boolean(options.accumulate)
  }

  /**
   * Reports the stream of a streamText() result and resolves to the result's final text. With
   * `suppressEmptyFinish`, a finish without any visible output is not reported, so the caller can
   * ask again.
   */
  async processStream(
    result: { fullStream?: ReadableStream<Part>; text: PromiseLike<string> | string },
    options: { suppressEmptyFinish?: boolean } = {}
  ) {
    this.holdBackEmptyFinish = options.suppressEmptyFinish ?? false
    if (result.fullStream) await this.read(result.fullStream)
    return await result.text
  }

  /** Whether the last stream finished with no text, sources or files (reasoning does not count). */
  didFinishWithoutVisibleOutput(): boolean {
    return this.endedEmpty
  }

  private async read(stream: ReadableStream<Part>) {
    const reader = stream.getReader()
    const answer = new AnswerState()
    this.endedEmpty = false
    this.clock.start()
    try {
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        const handle = this.handlers[next.value.type] as ((part: Part, state: AnswerState) => void) | undefined
        handle?.(next.value, answer)
      }
    } finally {
      reader.releaseLock()
      this.clock.stop()
    }
  }

  private emit(chunk: Chunk) {
    this.onChunk(chunk)
  }

  /** Reports the reasoning gathered so far as complete, once. */
  private closeReasoning(answer: AnswerState) {
    if (!answer.reasoning) return
    this.emit({ type: ChunkType.THINKING_COMPLETE, text: answer.reasoning })
    answer.reasoning = ''
  }

  private takeText(piece: string, answer: AnswerState) {
    answer.text = this.accumulate ? answer.text + piece : piece
    if (!piece) return
    answer.sawText = true
    this.clock.token()
    this.emit({ type: ChunkType.TEXT_DELTA, text: this.accumulate ? answer.text : piece })
  }

  /** Grounding (Gemini) or the sources cited in this step, as one web-search chunk. */
  private reportSearch(metadata: Record<string, any> | undefined, answer: AnswerState) {
    const grounding = metadata?.google?.groundingMetadata as WebSearchResults | undefined
    const cited = answer.sources
    answer.sources = []
    if (!grounding && cited.length === 0) return
    answer.sawExtras = true
    const source = grounding ? Source.GEMINI : citingSources[Object.keys(metadata || {})[0]] || Source.AISDK
    this.emit({ type: ChunkType.LLM_WEB_SEARCH_COMPLETE, llm_web_search: { results: grounding || cited, source } })
  }

  private finish(usage: Usage | undefined, answer: AnswerState) {
    this.endedEmpty = !answer.sawText && !answer.sawExtras
    if (this.endedEmpty && this.holdBackEmptyFinish) {
      this.clock.stop()
      return
    }
    const metrics = this.clock.metrics(usage)
    const counts = { out: usage?.outputTokens || 0, in: usage?.inputTokens || 0, all: usage?.totalTokens || 0 }
    const response = () => ({
      text: answer.text || '',
      reasoning_content: answer.reasoning || '',
      usage: { completion_tokens: counts.out, prompt_tokens: counts.in, total_tokens: counts.all },
      metrics: metrics && { ...metrics }
    })
    this.emit({ type: ChunkType.BLOCK_COMPLETE, response: response() })
    this.emit({ type: ChunkType.LLM_RESPONSE_COMPLETE, response: response() })
    this.clock.stop()
  }
}

export default StreamChunkRelay
