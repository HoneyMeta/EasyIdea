/**
 * LaTeX 工程的确定性读取工具：去注释、展开 \input/\include、解析 BibTeX 与 \bibitem、抽取 \cite。
 * 只做文本解析，不调用 AI；投稿前自查、格式检查、文献综述引用核对共用。
 */

export interface LatexSourceFile {
  path: string
  content: string
}

export interface LatexProjectSource {
  mainPath: string
  /** 按展开顺序排列的 .tex 文件（含主文件） */
  files: LatexSourceFile[]
  /** 实际读到的 .bib 文件 */
  bibFiles: LatexSourceFile[]
  /** 引用了但没读到的文件（\input 或 \bibliography 指向的） */
  missingFiles: string[]
}

export interface BibEntry {
  key: string
  type: string
  fields: Record<string, string>
  file: string
  line: number
}

export interface CitationOccurrence {
  key: string
  command: string
  file: string
  line: number
}

export type ReadTextFn = (path: string) => Promise<string>

/** 删除 LaTeX 注释（保留 \%），保持行号不变 */
export function stripLatexComments(content: string): string {
  return String(content || '')
    .split(/\r?\n/)
    .map((line) => {
      for (let i = 0; i < line.length; i += 1) {
        if (line[i] !== '%') continue
        let backslashes = 0
        for (let j = i - 1; j >= 0 && line[j] === '\\'; j -= 1) backslashes += 1
        if (backslashes % 2 === 0) return line.slice(0, i)
      }
      return line
    })
    .join('\n')
}

export function lineNumberAt(content: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1
  }
  return line
}

function normalizeSlashes(value: string): string {
  return String(value || '').replace(/\\/g, '/')
}

export function dirnameOf(filePath: string): string {
  const normalized = normalizeSlashes(filePath)
  const index = normalized.lastIndexOf('/')
  return index >= 0 ? normalized.slice(0, index) : ''
}

export function joinRelative(baseDir: string, relative: string): string {
  const rel = normalizeSlashes(relative.trim())
  if (/^([a-zA-Z]:\/|\/)/.test(rel)) return rel
  const parts = (baseDir ? `${baseDir}/${rel}` : rel).split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '.' || (part === '' && out.length > 0)) continue
    if (part === '..' && out.length > 0 && out[out.length - 1] !== '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return out.join('/')
}

/** \input{a} / \include{b} / \subfile{c} 的目标（不含扩展名时补 .tex） */
export function extractLatexInputs(content: string): string[] {
  const results: string[] = []
  const pattern = /\\(?:input|include|subfile)\s*\{([^}]+)\}/g
  for (const match of stripLatexComments(content).matchAll(pattern)) {
    const target = match[1].trim()
    if (!target) continue
    results.push(/\.[a-zA-Z0-9]+$/.test(target) ? target : `${target}.tex`)
  }
  return results
}

/** \bibliography{a,b} 与 \addbibresource{x.bib} 指向的 .bib 文件 */
export function extractBibliographyResources(content: string): string[] {
  const text = stripLatexComments(content)
  const results: string[] = []
  for (const match of text.matchAll(/\\bibliography\s*\{([^}]+)\}/g)) {
    for (const name of match[1].split(',')) {
      const trimmed = name.trim()
      if (trimmed) results.push(trimmed.toLowerCase().endsWith('.bib') ? trimmed : `${trimmed}.bib`)
    }
  }
  for (const match of text.matchAll(/\\addbibresource\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)) {
    const trimmed = match[1].trim()
    if (trimmed) results.push(trimmed)
  }
  return results
}

/** 读取主 .tex 并递归展开 \input/\include，同时读取引用的 .bib */
export async function loadLatexProject(
  mainTexPath: string,
  readText: ReadTextFn,
  extraBibPaths: string[] = []
): Promise<LatexProjectSource> {
  const mainPath = normalizeSlashes(mainTexPath)
  const rootDir = dirnameOf(mainPath)
  const files: LatexSourceFile[] = []
  const missingFiles: string[] = []
  const seen = new Set<string>()
  const bibTargets: string[] = []

  const visit = async (filePath: string, depth: number) => {
    const key = filePath.toLowerCase()
    if (seen.has(key) || depth > 20) return
    seen.add(key)
    let content: string
    try {
      content = await readText(filePath)
    } catch {
      missingFiles.push(filePath)
      return
    }
    files.push({ path: filePath, content: String(content ?? '') })
    for (const bib of extractBibliographyResources(content)) {
      bibTargets.push(joinRelative(rootDir, bib))
    }
    for (const input of extractLatexInputs(content)) {
      // LaTeX 相对路径以主文件目录为准
      await visit(joinRelative(rootDir, input), depth + 1)
    }
  }

  await visit(mainPath, 0)

  const bibFiles: LatexSourceFile[] = []
  const seenBib = new Set<string>()
  for (const bibPath of [...bibTargets, ...extraBibPaths.map(normalizeSlashes)]) {
    const key = bibPath.toLowerCase()
    if (seenBib.has(key)) continue
    seenBib.add(key)
    try {
      bibFiles.push({ path: bibPath, content: String((await readText(bibPath)) ?? '') })
    } catch {
      missingFiles.push(bibPath)
    }
  }

  return { mainPath, files, bibFiles, missingFiles }
}

function readBalanced(text: string, start: number, open: string, close: string): { value: string; end: number } | null {
  if (text[start] !== open) return null
  let depth = 0
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      i += 1
      continue
    }
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return { value: text.slice(start + 1, i), end: i + 1 }
    }
  }
  return null
}

function parseBibFields(body: string): Record<string, string> {
  const fields: Record<string, string> = {}
  let i = 0
  while (i < body.length) {
    const nameMatch = /^[\s,]*([A-Za-z][\w-]*)\s*=\s*/.exec(body.slice(i))
    if (!nameMatch) break
    const name = nameMatch[1].toLowerCase()
    i += nameMatch[0].length
    let value = ''
    const parts: string[] = []
    // 值可能是 {..} / ".." / 数字 / 宏，以 # 连接
    while (i < body.length) {
      while (/\s/.test(body[i] || '')) i += 1
      const ch = body[i]
      if (ch === '{') {
        const balanced = readBalanced(body, i, '{', '}')
        if (!balanced) {
          i = body.length
          break
        }
        parts.push(balanced.value)
        i = balanced.end
      } else if (ch === '"') {
        let j = i + 1
        let depth = 0
        for (; j < body.length; j += 1) {
          if (body[j] === '{') depth += 1
          else if (body[j] === '}') depth -= 1
          else if (body[j] === '"' && depth === 0 && body[j - 1] !== '\\') break
        }
        parts.push(body.slice(i + 1, j))
        i = j + 1
      } else {
        const bare = /^[^,#\s}]+/.exec(body.slice(i))
        if (!bare) break
        parts.push(bare[0])
        i += bare[0].length
      }
      while (/\s/.test(body[i] || '')) i += 1
      if (body[i] === '#') {
        i += 1
        continue
      }
      break
    }
    value = parts.join('')
    fields[name] = value.replace(/\s+/g, ' ').trim()
    while (i < body.length && body[i] !== ',') i += 1
    i += 1
  }
  return fields
}

/** 解析 BibTeX：跳过 @comment / @string / @preamble */
export function parseBibtex(content: string, file = ''): BibEntry[] {
  const text = String(content || '')
  const entries: BibEntry[] = []
  const pattern = /@([A-Za-z]+)\s*([{(])/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    const type = match[1].toLowerCase()
    const openIndex = match.index + match[0].length - 1
    const open = match[2]
    const balanced = readBalanced(text, openIndex, open, open === '{' ? '}' : ')')
    if (!balanced) continue
    pattern.lastIndex = balanced.end
    if (type === 'comment' || type === 'string' || type === 'preamble') continue
    const body = balanced.value
    const commaIndex = body.indexOf(',')
    const key = (commaIndex >= 0 ? body.slice(0, commaIndex) : body).trim()
    if (!key) continue
    entries.push({
      key,
      type,
      fields: commaIndex >= 0 ? parseBibFields(body.slice(commaIndex + 1)) : {},
      file,
      line: lineNumberAt(text, match.index)
    })
  }
  return entries
}

/** thebibliography 环境里的 \bibitem{key} 也算参考文献条目 */
export function parseBibitems(file: LatexSourceFile): BibEntry[] {
  const text = stripLatexComments(file.content)
  const entries: BibEntry[] = []
  const matches = [...text.matchAll(/\\bibitem\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)]
  matches.forEach((match, index) => {
    const key = match[1].trim()
    if (!key) return
    const start = (match.index ?? 0) + match[0].length
    const envEnd = text.indexOf('\\end{thebibliography}', start)
    const nextStart = index + 1 < matches.length ? (matches[index + 1].index ?? text.length) : text.length
    const end = envEnd >= 0 ? Math.min(envEnd, nextStart) : nextStart
    entries.push({
      key,
      type: 'bibitem',
      fields: { raw: text.slice(start, end).replace(/\s+/g, ' ').trim() },
      file: file.path,
      line: lineNumberAt(text, match.index ?? 0)
    })
  })
  return entries
}

const CITE_COMMAND_PATTERN = /\\((?:[a-zA-Z]*cite[a-zA-Z]*|nocite)\*?)\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)\}/g

/** 抽取 \cite / \citep / \citet / \parencite / \textcite / \autocite / \nocite 等的键 */
export function extractCitations(files: LatexSourceFile[]): CitationOccurrence[] {
  const results: CitationOccurrence[] = []
  for (const file of files) {
    const text = stripLatexComments(file.content)
    for (const match of text.matchAll(CITE_COMMAND_PATTERN)) {
      const command = match[1]
      const line = lineNumberAt(text, match.index ?? 0)
      for (const rawKey of match[2].split(',')) {
        const key = rawKey.trim()
        if (key) results.push({ key, command, file: file.path, line })
      }
    }
  }
  return results
}

/** 粗略去掉 LaTeX 命令，供标题比对和字数统计用 */
export function latexToPlainText(value: string): string {
  return String(value || '')
    .replace(/\\[a-zA-Z]+\*?\s*(\[[^\]]*\])?/g, ' ')
    .replace(/[{}$~^_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeTitleForCompare(value: string): string {
  return latexToPlainText(value)
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
