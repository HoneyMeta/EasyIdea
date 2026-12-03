import type { CodeToTokensOptions, GrammarState, HighlighterCore, HighlighterGeneric, ThemedToken } from 'shiki/core'

type AnyHighlighter = HighlighterCore | HighlighterGeneric<any, any>
type TokenLines = ThemedToken[][]

/** A highlighter plus the `codeToTokens` options to use with it (language, theme, ...). */
type TokenizerSetup = CodeToTokensOptions<string, string> & {
  highlighter: AnyHighlighter
}

/** The token lines one `enqueue` call adds. */
export interface StreamStep {
  /** Lines of the previous result that were provisional; the caller drops them before appending. */
  recall: number
  /** Lines that ended with a newline. Their tokens are final. */
  stable: TokenLines
  /** The line still being written, always exactly one; the next call recalls it. */
  unstable: TokenLines
}

/** The same result shape, flattened for code block consumers. */
export interface StreamedLines {
  lines: TokenLines
  recall: number
}

/**
 * Splits streamed text at its last newline: `complete` holds the finished lines (absent when there
 * is no newline yet), `open` the text after it.
 */
export function splitAtLastNewline(text: string): { complete?: string; open: string } {
  const cut = text.lastIndexOf('\n')
  return cut < 0 ? { open: text } : { complete: text.slice(0, cut), open: text.slice(cut + 1) }
}

/**
 * Highlights code that arrives in pieces.
 *
 * Finished lines are tokenized once, and Shiki's grammar state at their end is kept, so a comment
 * or string that spans pieces keeps its colours. The text after the last newline is tokenized
 * again with every piece until its line ends; it is handed out as one provisional line.
 */
export class StreamTokenizer {
  private readonly highlighter: AnyHighlighter
  private readonly tokenOptions: CodeToTokensOptions<string, string>
  /** Text received after the last newline. */
  private openText = ''
  /** Grammar state at the end of the last finished line. */
  private stateAtLineEnd: GrammarState | undefined
  /** Provisional lines handed out by the previous call. */
  private provisional = 0

  constructor({ highlighter, ...tokenOptions }: TokenizerSetup) {
    this.highlighter = highlighter
    this.tokenOptions = tokenOptions
  }

  /** Adds the next piece of code; resolves the lines it finishes and the new provisional line. */
  async enqueue(piece: string): Promise<StreamStep> {
    const { complete, open } = splitAtLastNewline(this.openText + piece)
    const recall = this.provisional

    let stable: TokenLines = []
    if (complete !== undefined) {
      const finished = this.tokenize(complete)
      stable = [...finished.tokens]
      this.stateAtLineEnd = finished.grammarState
    }

    const openLine = this.tokenize(open).tokens[0]
    this.openText = open
    this.provisional = 1
    return { recall, stable, unstable: [openLine] }
  }

  /** Forgets everything; the next piece starts a new code block. */
  clear(): void {
    this.openText = ''
    this.stateAtLineEnd = undefined
    this.provisional = 0
  }

  private tokenize(code: string) {
    return this.highlighter.codeToTokens(code, { ...this.tokenOptions, grammarState: this.stateAtLineEnd })
  }
}

/**
 * Feeds `chunk` to `tokenizer` and flattens the result. When highlighting fails the piece is
 * returned as one uncoloured line, so the code stays readable.
 */
export async function highlightPiece(
  tokenizer: () => Promise<StreamTokenizer>,
  chunk: string,
  report: (error: Error) => void
): Promise<StreamedLines> {
  try {
    const { recall, stable, unstable } = await (await tokenizer()).enqueue(chunk)
    return { lines: [...stable, ...unstable], recall }
  } catch (error) {
    report(error as Error)
    return { lines: [[{ content: chunk || '', color: '#000000', offset: 0 }]], recall: 0 }
  }
}
