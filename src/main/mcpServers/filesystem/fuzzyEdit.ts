/**
 * Tolerant search-and-replace for the `edit` tool.
 *
 * Models often reproduce the text they want to replace with small differences: other indentation, trailing
 * spaces, escaped newlines, a slightly different middle line. Each strategy below proposes stretches of the file
 * that could be what was meant; the first stretch that occurs exactly once is replaced. Strategies are tried
 * from strictest to loosest. The ideas follow opencode's edit tool.
 */

type Strategy = { name: string; candidates: (content: string, find: string) => Iterable<string> }

const splitLines = (text: string) => text.split('\n')

/** Lines of `find` without the empty line a trailing newline leaves behind. */
function findLines(find: string): string[] {
  const lines = splitLines(find)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Every run of `size` consecutive lines of `content`, with the index of its first line. */
function* windows(lines: string[], size: number): Generator<[number, string[]]> {
  for (let start = 0; start + size <= lines.length; start++) yield [start, lines.slice(start, start + size)]
}

/** Edit distance between two strings (insertions, deletions and substitutions all cost 1). */
function editDistance(a: string, b: string): number {
  if (!a || !b) return Math.max(a.length, b.length)
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution)
    }
    previous = current
  }
  return previous[b.length]
}

/** Pairs (start, end) of content lines that equal the first and last line of `wanted` once trimmed. */
function anchoredBlocks(lines: string[], wanted: string[]): Array<[number, number]> {
  const head = wanted[0].trim()
  const tail = wanted[wanted.length - 1].trim()
  const blocks: Array<[number, number]> = []
  lines.forEach((line, start) => {
    if (line.trim() !== head) return
    const end = lines.findIndex((other, index) => index >= start + 2 && other.trim() === tail)
    if (end !== -1) blocks.push([start, end])
  })
  return blocks
}

/** How alike the inner lines of a block are to the inner lines of `wanted`, from 0 to 1. */
function innerSimilarity(block: string[], wanted: string[]): number {
  const compared = Math.min(block.length, wanted.length) - 2
  if (compared <= 0) return 1
  let total = 0
  for (let k = 1; k <= compared; k++) {
    const left = block[k].trim()
    const right = wanted[k].trim()
    const longest = Math.max(left.length, right.length)
    if (longest > 0) total += 1 - editDistance(left, right) / longest
  }
  return total / compared
}

const collapseSpace = (text: string) => text.replace(/\s+/g, ' ').trim()

/** Removes the indentation all non-blank lines share. */
function dedent(text: string): string {
  const lines = splitLines(text)
  const indents = lines.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length)
  if (indents.length === 0) return text
  const common = Math.min(...indents)
  return lines.map((line) => (line.trim() ? line.slice(common) : line)).join('\n')
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  "'": "'",
  '"': '"',
  '`': '`',
  '\\': '\\',
  '\n': '\n',
  $: '$'
}

/** Turns backslash escapes a model may have typed literally (\n, \t, \", ...) into the characters. */
const unescape = (text: string) => text.replace(/\\([nrt'"`\\\n$])/g, (_, ch: string) => ESCAPES[ch])

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const STRATEGIES: Strategy[] = [
  { name: 'exact match', candidates: (_content, find) => [find] },
  {
    name: 'trimmed lines',
    *candidates(content, find) {
      const wanted = findLines(find).map((line) => line.trim())
      for (const [, block] of windows(splitLines(content), wanted.length)) {
        if (block.every((line, i) => line.trim() === wanted[i])) yield block.join('\n')
      }
    }
  },
  {
    name: 'anchor lines',
    *candidates(content, find) {
      if (splitLines(find).length < 3) return
      const wanted = findLines(find)
      const lines = splitLines(content)
      const blocks = anchoredBlocks(lines, wanted).map(([start, end]) => lines.slice(start, end + 1))
      if (blocks.length === 1) {
        yield blocks[0].join('\n')
        return
      }
      // Several blocks share the anchors: take the one whose middle is most alike, if it is alike enough.
      let best: string[] | undefined
      let bestScore = -1
      for (const block of blocks) {
        const score = innerSimilarity(block, wanted)
        if (score > bestScore) [best, bestScore] = [block, score]
      }
      if (best && bestScore >= 0.3) yield best.join('\n')
    }
  },
  {
    name: 'collapsed whitespace',
    *candidates(content, find) {
      const wanted = collapseSpace(find)
      const lines = splitLines(content)
      for (const line of lines) {
        const flat = collapseSpace(line)
        if (flat === wanted) {
          yield line
        } else if (flat.includes(wanted)) {
          // Recover the exact stretch of the line, whatever whitespace it uses between the words.
          const words = find.trim().split(/\s+/)
          const match = words.length > 0 ? line.match(new RegExp(words.map(escapeRegExp).join('\\s+'))) : null
          if (match) yield match[0]
        }
      }
      const size = splitLines(find).length
      if (size < 2) return
      for (const [, block] of windows(lines, size)) {
        if (collapseSpace(block.join('\n')) === wanted) yield block.join('\n')
      }
    }
  },
  {
    name: 'different indentation',
    *candidates(content, find) {
      const wanted = dedent(find)
      for (const [, block] of windows(splitLines(content), splitLines(find).length)) {
        if (dedent(block.join('\n')) === wanted) yield block.join('\n')
      }
    }
  },
  {
    name: 'escape sequences',
    *candidates(content, find) {
      const wanted = unescape(find)
      if (content.includes(wanted)) yield wanted
      for (const [, block] of windows(splitLines(content), splitLines(wanted).length)) {
        if (unescape(block.join('\n')) === wanted) yield block.join('\n')
      }
    }
  },
  {
    name: 'surrounding whitespace',
    *candidates(content, find) {
      const wanted = find.trim()
      if (wanted === find) return
      if (content.includes(wanted)) yield wanted
      for (const [, block] of windows(splitLines(content), splitLines(find).length)) {
        if (block.join('\n').trim() === wanted) yield block.join('\n')
      }
    }
  },
  {
    name: 'anchor lines with matching context',
    *candidates(content, find) {
      if (splitLines(find).length < 3) return
      const wanted = findLines(find)
      const lines = splitLines(content)
      for (const [start, end] of anchoredBlocks(lines, wanted)) {
        const block = lines.slice(start, end + 1)
        if (block.length !== wanted.length) continue
        // At least half of the non-blank inner lines must agree exactly (after trimming).
        const inner = block.slice(1, -1).map((line, i) => [line.trim(), wanted[i + 1].trim()])
        const relevant = inner.filter(([a, b]) => a || b)
        const agreeing = relevant.filter(([a, b]) => a === b).length
        if (relevant.length === 0 || agreeing / relevant.length >= 0.5) yield block.join('\n')
      }
    }
  },
  {
    name: 'repeated text',
    *candidates(content, find) {
      for (let at = content.indexOf(find); at !== -1 && find; at = content.indexOf(find, at + find.length)) yield find
    }
  }
]

const TOO_SHORT = [
  'old_string is too short (single line with less than 20 characters).',
  '',
  'CRITICAL: Include MORE context!',
  '- Add 2-3 lines BEFORE the target line',
  '- Add 2-3 lines AFTER the target line',
  '- This makes the match unique and reliable',
  '',
  'Example: Instead of just "  image = preprocessor.normalize(image)"',
  'Include the surrounding code:',
  '  # Load and preprocess image',
  '  image = load_image(image_path)',
  '  image = preprocessor.normalize(image)',
  '  image = preprocessor.resize(image)',
  '  return image'
].join('\n')

/** The message for an old_string that matched nothing: nearby lines, and what to try instead. */
function notFoundHelp(content: string, oldString: string): string {
  const lines = splitLines(content)
  const probe = splitLines(oldString)[0]?.trim().slice(0, 20) ?? ''
  const near = lines
    .map((line, index) => ({ line: line.trim(), index }))
    .filter(({ line }) => line.includes(probe))
    .slice(0, 3)
  const parts = ['old_string not found in content.']

  if (near.length === 0) {
    parts.push(
      '',
      'No similar content found. The text may have been modified or the line numbers may be incorrect.',
      '',
      'CRITICAL: Do NOT try the same approach again!',
      '1. Read the file again to verify current content',
      '2. Search for a unique identifier in the section you want to modify',
      '3. Use a larger context block (5-10 lines) to make the match unique',
      '4. If the file is very different, consider using line numbers to locate the section'
    )
    return parts.join('\n')
  }

  parts.push('', 'Possible similar lines found at:')
  parts.push(...near.map(({ line, index }) => `  Line ${index + 1}: ${line.substring(0, 60)}...`))
  if (near.length === 1) {
    const at = near[0].index
    parts.push(
      '',
      'Suggested old_string to use (with context):',
      '```',
      lines.slice(Math.max(0, at - 2), at + 3).join('\n'),
      '```'
    )
  }
  parts.push(
    '',
    'CRITICAL: Do NOT try the same old_string again!',
    '1. Use the suggested block above (if provided)',
    '2. Include at least 3-5 lines of context around the target line',
    '3. Copy EXACTLY from the read output, preserving all indentation',
    '4. The fuzzy matcher handles minor whitespace differences automatically'
  )
  return parts.join('\n')
}

/**
 * Replaces `oldString` in `content` with `newString`, tolerating the differences described above. With
 * `replaceAll` every occurrence of the first matching stretch is replaced; otherwise the stretch must be unique.
 * Throws with guidance for the model when nothing (or nothing unique) matches.
 */
export function replaceWithFuzzyMatch(
  content: string,
  oldString: string,
  newString: string,
  replaceAll = false
): string {
  if (oldString === newString) throw new Error('old_string and new_string must be different')
  if (!oldString.includes('\n') && oldString.trim().length < 20) throw new Error(TOO_SHORT)

  let ambiguousBy: string | null = null
  for (const strategy of STRATEGIES) {
    for (const stretch of strategy.candidates(content, oldString)) {
      const first = content.indexOf(stretch)
      if (first === -1) continue
      // A function replacement keeps `$&` and friends in new_string literal.
      if (replaceAll) return content.replaceAll(stretch, () => newString)
      if (first === content.lastIndexOf(stretch)) {
        return content.slice(0, first) + newString + content.slice(first + stretch.length)
      }
      ambiguousBy ??= strategy.name
    }
  }

  if (!ambiguousBy) throw new Error(notFoundHelp(content, oldString))
  throw new Error(
    `Found multiple matches for old_string using ${ambiguousBy}. Provide more surrounding lines in old_string to identify the correct match.`
  )
}
