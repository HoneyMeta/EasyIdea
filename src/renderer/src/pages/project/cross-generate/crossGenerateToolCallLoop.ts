/**
 * crossGenerateToolCallLoop.ts - 跨模块工具调用循环
 * 使用多轮对话 + 分步工具调用 + 实时进度显示
 */
import { type CrossToolCall, executeCrossTool } from './crossGenerateTools'

const MAX_ITERATIONS: number | null = null

/**
 * 从文本中提取平衡的JSON对象（括号计数法）
 * 比正则更可靠，能正确处理嵌套的引号和转义字符
 */
function extractBalancedJson(text: string, startIdx: number): string | null {
  if (text[startIdx] !== '{') return null
  let depth = 0
  let inString = false
  let escape = false
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i]
    if (escape) {
      escape = false
      continue
    }
    if (ch === '\\' && inString) {
      escape = true
      continue
    }
    if (ch === '"') {
      inString = !inString
      continue
    }
    if (inString) continue
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return text.substring(startIdx, i + 1)
    }
  }
  return null
}

function normalizeLegacyToolParamValue(rawValue: string): any {
  const trimmedValue = rawValue.trim()
  const cleanedValue = trimmedValue.replace(/(?:<\/[a-z0-9_:-]+>\s*)+$/i, '').trim()
  if (!cleanedValue) {
    return ''
  }

  if (/^(?:true|false|null|-?\d+(?:\.\d+)?)$/.test(cleanedValue)) {
    try {
      return JSON.parse(cleanedValue)
    } catch {
      /* fall through */
    }
  }

  if (
    (cleanedValue.startsWith('{') && cleanedValue.endsWith('}')) ||
    (cleanedValue.startsWith('[') && cleanedValue.endsWith(']')) ||
    (cleanedValue.startsWith('"') && cleanedValue.endsWith('"'))
  ) {
    const parsedValue = tryParseJsonWithFallback(cleanedValue)
    if (parsedValue !== null) {
      return parsedValue
    }
  }

  return cleanedValue
}

/** 尝试解析tool_calls，支持单引号JSON的自动修复 */
const LATEX_LIKE_COMMANDS = new Set([
  'alpha',
  'approx',
  'author',
  'begin',
  'beta',
  'caption',
  'cdot',
  'cdots',
  'centering',
  'cite',
  'date',
  'documentclass',
  'emph',
  'end',
  'figure',
  'frac',
  'gamma',
  'geq',
  'includegraphics',
  'int',
  'item',
  'label',
  'lambda',
  'ldots',
  'left',
  'leq',
  'maketitle',
  'mathbb',
  'mathbf',
  'mathrm',
  'mathit',
  'neq',
  'operatorname',
  'overline',
  'paragraph',
  'pm',
  'ref',
  'right',
  'section',
  'sqrt',
  'subsection',
  'subsubsection',
  'sum',
  'table',
  'text',
  'textbf',
  'textit',
  'textrm',
  'theta',
  'times',
  'title',
  'underline',
  'usepackage'
])

function shouldEscapeLooseJsonBackslash(jsonStr: string, index: number): boolean {
  const next = jsonStr[index + 1]
  if (!next) {
    return true
  }

  if (next === '"' || next === '\\' || next === '/') {
    return false
  }

  if (next === 'u') {
    return !/^[0-9a-fA-F]{4}$/.test(jsonStr.slice(index + 2, index + 6))
  }

  const commandMatch = jsonStr.slice(index + 1).match(/^([A-Za-z]+)/)
  if (commandMatch) {
    const command = commandMatch[1]
    if (LATEX_LIKE_COMMANDS.has(command)) {
      return true
    }
  }

  return !/[bfnrt]/.test(next)
}

function sanitizeLooseJsonText(jsonStr: string): string {
  let result = ''
  let inString = false
  let escape = false

  for (let i = 0; i < jsonStr.length; i++) {
    const ch = jsonStr[i]

    if (escape) {
      result += ch
      escape = false
      continue
    }

    if (ch === '"') {
      result += ch
      inString = !inString
      continue
    }

    if (inString) {
      if (ch === '\\') {
        if (shouldEscapeLooseJsonBackslash(jsonStr, i)) {
          result += '\\\\'
        } else {
          result += ch
          escape = true
        }
        continue
      }

      if (ch === '\n') {
        result += '\\n'
        continue
      }

      if (ch === '\r') {
        result += '\\r'
        continue
      }

      if (ch === '\t') {
        result += '\\t'
        continue
      }
    }

    result += ch
  }

  return result
}

function tryParseJsonWithFallback(jsonStr: string): any | null {
  const fixedQuotes = jsonStr.replace(/'/g, '"')
  const parseCandidates = [jsonStr, sanitizeLooseJsonText(jsonStr), fixedQuotes, sanitizeLooseJsonText(fixedQuotes)]

  for (const candidate of parseCandidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      /* fall through */
    }
  }

  return null
}

/** ????tool_calls??????JSON???????????? */
function tryParseToolCalls(jsonStr: string): CrossToolCall[] | null {
  const parsed = tryParseJsonWithFallback(jsonStr)
  const calls = parsed?.tool_calls || parsed
  if (Array.isArray(calls) && calls.length > 0 && calls[0].tool) return calls
  return null
}

function sanitizeCrossAnalysisText(text: string): string {
  const rawText = String(text || '')
  if (!rawText.trim()) return ''

  let removedJsonLikeContent = false
  const keptLines = rawText.split('\n').filter((line) => {
    const trimmed = line.trim()
    const jsonKeyCount = (trimmed.match(/"[^"]+"\s*:/g) || []).length
    const looksLikeLongJsonLine =
      trimmed.length > 180 &&
      (jsonKeyCount >= 2 ||
        /(?:[A-Za-z]:\\|plotlyCharts|diagramXmlPath|renderedImagePath|plotlyManifestPath|specPath|pngPath)/.test(
          trimmed
        ))
    if (looksLikeLongJsonLine) {
      removedJsonLikeContent = true
      return false
    }
    return true
  })

  let cleaned = keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  cleaned = cleaned.replace(/\{[\s\S]{280,}?\}/g, (match) => {
    const jsonKeyCount = (match.match(/"[^"]+"\s*:/g) || []).length
    if (jsonKeyCount >= 4) {
      removedJsonLikeContent = true
      return '[已省略原始 JSON 详情]'
    }
    return match
  })

  if (removedJsonLikeContent && !cleaned.includes('[已省略原始 JSON 详情]')) {
    cleaned = `${cleaned}${cleaned ? '\n\n' : ''}[已省略原始 JSON 详情]`
  }

  return cleaned.trim()
}

function truncateCrossToolResultForModel(result: string, maxChars = 4000): string {
  if (result.length <= maxChars) return result
  return `${result.slice(0, maxChars)}

⚠️ [工具结果已截断，省略后续 ${result.length - maxChars} 字符]`
}

function summarizeCrossToolResultForModel(toolName: string, result: string): string {
  if (!result) return result

  const parsed = tryParseJsonWithFallback(result)
  if (toolName === 'datahub_get_item' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const item = parsed as Record<string, any>
    const plotlyCharts = Array.isArray(item.plotlyCharts)
      ? item.plotlyCharts.slice(0, 8).map((chart: Record<string, any>) => ({
          chartId: chart.chartId || chart.chartid || '',
          title: chart.title || '',
          chartType: chart.chartType || '',
          summary: chart.summary || '',
          specPath: chart.specPath || '',
          pngPath: chart.pngPath || ''
        }))
      : []

    return JSON.stringify(
      {
        id: item.id || '',
        type: item.type || '',
        editorType: item.editorType || '',
        name: item.name || '',
        description: item.description || '',
        diagramXmlPath: item.diagramXmlPath || '',
        previewSvgPath: item.previewSvgPath || '',
        renderedImagePath: item.renderedImagePath || '',
        plotlyManifestPath: item.plotlyManifestPath || '',
        plotlyChartCount: Array.isArray(item.plotlyCharts) ? item.plotlyCharts.length : item.plotlyChartCount || 0,
        plotlyCharts,
        dataFileCount: Array.isArray(item.dataFilePaths) ? item.dataFilePaths.length : 0,
        dataFilePaths: Array.isArray(item.dataFilePaths) ? item.dataFilePaths.slice(0, 5) : []
      },
      null,
      2
    )
  }

  if (toolName === 'datahub_get_items' && Array.isArray(parsed)) {
    return JSON.stringify(
      parsed.slice(0, 20).map((item: Record<string, any>) => ({
        id: item.id || '',
        name: item.name || '',
        type: item.type || '',
        editorType: item.editorType || ''
      })),
      null,
      2
    )
  }

  return truncateCrossToolResultForModel(result)
}

/** ??AI?????????? tool_calls */

function tryParseProviderPrefixedToolCalls(text: string): {
  type: 'tool_calls'
  toolCalls: CrossToolCall[]
  analysisText: string
  rawText: string
} | null {
  const prefixPattern = /<?[a-z0-9_-]+:tool_call>?/gi
  if (!prefixPattern.test(text)) {
    return null
  }

  prefixPattern.lastIndex = 0
  const toolCalls: CrossToolCall[] = []
  const ranges: Array<{ start: number; end: number }> = []
  let match: RegExpExecArray | null

  while ((match = prefixPattern.exec(text)) !== null) {
    let payloadStart = match.index + match[0].length
    while (payloadStart < text.length && /\s/.test(text[payloadStart])) {
      payloadStart += 1
    }

    if (payloadStart >= text.length || text[payloadStart] !== '{') {
      return null
    }

    const jsonStr = extractBalancedJson(text, payloadStart)
    if (!jsonStr) {
      return null
    }

    try {
      const parsed = tryParseJsonWithFallback(jsonStr)
      if (!parsed || !parsed.tool || typeof parsed.tool !== 'string') {
        return null
      }
      toolCalls.push({ tool: parsed.tool, args: parsed.args && typeof parsed.args === 'object' ? parsed.args : {} })
    } catch {
      return null
    }

    let rangeEnd = payloadStart + jsonStr.length
    while (rangeEnd < text.length && /\s/.test(text[rangeEnd])) {
      rangeEnd += 1
    }
    const closingTagMatch = text.slice(rangeEnd).match(/^<\/[a-z0-9:_-]+>/i)
    if (closingTagMatch) {
      rangeEnd += closingTagMatch[0].length
    }

    ranges.push({ start: match.index, end: rangeEnd })
    prefixPattern.lastIndex = rangeEnd
  }

  if (toolCalls.length === 0) {
    return null
  }

  let analysis = ''
  let cursor = 0
  for (const range of ranges) {
    analysis += text.slice(cursor, range.start)
    cursor = range.end
  }
  analysis += text.slice(cursor)

  return { type: 'tool_calls', toolCalls, analysisText: analysis.trim(), rawText: text }
}

function tryParseLegacyXmlToolCalls(text: string): {
  type: 'tool_calls'
  toolCalls: CrossToolCall[]
  analysisText: string
  rawText: string
} | null {
  if (!text.includes('<tool_call>')) {
    return null
  }

  const toolCallPattern = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi
  const toolCalls: CrossToolCall[] = []
  const ranges: Array<{ start: number; end: number }> = []
  let match: RegExpExecArray | null

  while ((match = toolCallPattern.exec(text)) !== null) {
    const block = match[1]
    const functionMatch = block.match(/<function=([^>\r\n]+)>/i)
    if (!functionMatch) {
      return null
    }

    const args: Record<string, any> = {}
    const paramPattern = /<parameter=([^>\r\n]+)>\s*([\s\S]*?)(?=(?:<parameter=[^>\r\n]+>)|(?:<\/[a-z0-9_:-]+>)|$)/gi
    let paramMatch: RegExpExecArray | null

    while ((paramMatch = paramPattern.exec(block)) !== null) {
      args[paramMatch[1].trim()] = normalizeLegacyToolParamValue(paramMatch[2])
    }

    toolCalls.push({ tool: functionMatch[1].trim(), args })
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }

  if (toolCalls.length === 0) {
    return null
  }

  let analysis = ''
  let cursor = 0
  for (const range of ranges) {
    analysis += text.slice(cursor, range.start)
    cursor = range.end
  }
  analysis += text.slice(cursor)

  return { type: 'tool_calls', toolCalls, analysisText: analysis.trim(), rawText: text }
}

export function parseCrossToolCallResponse(text: string): {
  type: 'tool_calls' | 'text'
  toolCalls?: CrossToolCall[]
  analysisText: string
  rawText: string
} {
  // 策略1：提取代码块中的JSON
  const codeBlockRegex = /```(?:json)?\s*\n?\s*/g
  let cbMatch: RegExpExecArray | null
  while ((cbMatch = codeBlockRegex.exec(text)) !== null) {
    const contentStart = cbMatch.index + cbMatch[0].length
    // 找代码块内的 { 开头
    const braceIdx = text.indexOf('{', contentStart)
    const endBlock = text.indexOf('```', contentStart)
    if (braceIdx !== -1 && (endBlock === -1 || braceIdx < endBlock)) {
      const blockContent = endBlock !== -1 ? text.substring(braceIdx, endBlock).trim() : null
      if (blockContent) {
        const calls = tryParseToolCalls(blockContent)
        if (calls) {
          const analysis = text.substring(0, cbMatch.index).trim()
          return { type: 'tool_calls', toolCalls: calls, analysisText: analysis, rawText: text }
        }
      }
    }
  }

  // 策略2：用括号计数法提取包含 "tool_calls" 的JSON对象
  const toolCallsKeyword = '"tool_calls"'
  let searchFrom = 0
  while (true) {
    const keyIdx = text.indexOf(toolCallsKeyword, searchFrom)
    if (keyIdx === -1) break
    // 向前找最近的 {
    let braceStart = -1
    for (let i = keyIdx - 1; i >= 0; i--) {
      if (text[i] === '{') {
        braceStart = i
        break
      }
    }
    if (braceStart !== -1) {
      const jsonStr = extractBalancedJson(text, braceStart)
      if (jsonStr) {
        const calls = tryParseToolCalls(jsonStr)
        if (calls) {
          const analysis = text.substring(0, braceStart).trim()
          return { type: 'tool_calls', toolCalls: calls, analysisText: analysis, rawText: text }
        }
      }
    }
    searchFrom = keyIdx + toolCallsKeyword.length
  }

  // 策略3：单引号版本的 'tool_calls' 关键字
  const singleQuoteKeyword = "'tool_calls'"
  searchFrom = 0
  while (true) {
    const keyIdx = text.indexOf(singleQuoteKeyword, searchFrom)
    if (keyIdx === -1) break
    let braceStart = -1
    for (let i = keyIdx - 1; i >= 0; i--) {
      if (text[i] === '{') {
        braceStart = i
        break
      }
    }
    if (braceStart !== -1) {
      const jsonStr = extractBalancedJson(text, braceStart)
      if (jsonStr) {
        const calls = tryParseToolCalls(jsonStr)
        if (calls) {
          const analysis = text.substring(0, braceStart).trim()
          return { type: 'tool_calls', toolCalls: calls, analysisText: analysis, rawText: text }
        }
      }
    }
    searchFrom = keyIdx + singleQuoteKeyword.length
  }

  // 纯文本响应
  const providerPrefixed = tryParseProviderPrefixedToolCalls(text)
  if (providerPrefixed) {
    return providerPrefixed
  }

  const legacyXml = tryParseLegacyXmlToolCalls(text)
  if (legacyXml) {
    return legacyXml
  }

  return { type: 'text', analysisText: cleanToolCallsFromText(text), rawText: text }
}

export interface CrossToolCallLoopCallbacks {
  /** 更新聊天消息内容（实时进度） */
  onMessageUpdate?: (displayText: string) => void
  /** 流式文本回调（最终输出阶段） */
  onStreamingText?: (text: string) => void
}

type ChatMessage = { role: 'user' | 'assistant'; content: string }

/** 格式化工具调用的用户友好显示 */
/** 转义 HTML 特殊字符 */
function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 格式化工具调用的用户友好显示（返回 label + detail） */
function formatCrossToolParts(toolName: string, args: Record<string, any>): { label: string; detail: string } {
  switch (toolName) {
    case 'file_touch':
      return { label: '创建空文件', detail: args.filePath || '未知' }
    case 'file_create':
      return { label: '创建文件', detail: args.filePath || '未知' }
    case 'file_append':
      return { label: '追加内容到', detail: args.filePath || '未知' }
    case 'file_read':
      return { label: '读取文件', detail: args.filePath || '未知' }
    case 'file_read_lines': {
      const range = ` (第${args.startLine || 1}-${args.endLine || '?'}行)`
      return { label: '读取文件', detail: (args.filePath || '未知') + range }
    }
    case 'file_mkdir':
      return { label: '创建目录', detail: args.dirPath || '未知' }
    case 'file_delete':
      return { label: '删除文件', detail: args.filePath || '未知' }
    case 'file_list':
      return { label: '列出目录', detail: args.dirPath || '未知' }
    case 'terminal_exec': {
      const cmd = (args.command || '').substring(0, 80) + ((args.command || '').length > 80 ? '...' : '')
      return { label: '执行命令', detail: cmd }
    }
    case 'terminal_exec_background': {
      const cmd = (args.command || '').substring(0, 80) + ((args.command || '').length > 80 ? '...' : '')
      return { label: '后台执行', detail: cmd }
    }
    case 'terminal_read':
      return { label: '读取终端输出', detail: '' }
    case 'terminal_kill':
      return { label: '关闭终端', detail: '' }
    default:
      return { label: '调用', detail: toolName }
  }
}

/** 生成工具状态 HTML */
function crossToolStatusHtml(status: 'running' | 'done', toolName: string, args: Record<string, any>): string {
  const { label, detail } = formatCrossToolParts(toolName, args)
  const cls = status === 'done' ? 'tool-done' : 'tool-running'
  const iconCls = status === 'done' ? 'done' : 'running'
  const detailHtml = detail ? ` <code>${escapeHtml(detail)}</code>` : ''
  return `<div class="tool-status ${cls}"><span class="tool-icon ${iconCls}"></span><span class="tool-label">${escapeHtml(label)}</span>${detailHtml}</div>`
}

/**
 * 运行跨模块工具调用循环（多轮对话版本）
 * 使用真正的 messages 数组保持上下文，支持分步进度显示
 */
export async function runCrossToolCallLoop(options: {
  /** 非流式生成函数（工具调用阶段） */
  generateFn: (messages: ChatMessage[]) => Promise<string>
  /** 流式生成函数（最终文本输出阶段） */
  streamingGenerateFn?: (messages: ChatMessage[]) => Promise<string>
  initialUserPrompt: string
  context: { projectId: string; projectDataPath: string }
  callbacks?: CrossToolCallLoopCallbacks
}): Promise<{ responseText: string; messages: ChatMessage[] }> {
  const { generateFn, streamingGenerateFn, initialUserPrompt, context, callbacks } = options

  // 多轮对话消息数组
  const messages: ChatMessage[] = [{ role: 'user', content: initialUserPrompt }]
  // 用于在聊天气泡中显示的累积文本
  let displayText = ''
  let finalText = ''
  let hasCompletedToolCalls = false

  for (let iteration = 0; MAX_ITERATIONS === null || iteration < MAX_ITERATIONS; iteration++) {
    // 选择生成函数：工具调用完成后用流式版本
    const generate = hasCompletedToolCalls && streamingGenerateFn ? streamingGenerateFn : generateFn
    const responseText = await generate(messages)

    const parsed = parseCrossToolCallResponse(responseText)

    const safeAnalysisText = sanitizeCrossAnalysisText(parsed.analysisText)

    if (parsed.type === 'text') {
      // AI 输出纯文本 → 结束循环
      finalText = safeAnalysisText
      messages.push({ role: 'assistant', content: safeAnalysisText || cleanToolCallsFromText(responseText) })
      break
    }

    // AI 输出了分析文本 + tool_calls
    const assistantToolContext = `[已请求工具: ${(parsed.toolCalls || []).map((tc) => tc.tool).join(', ')}]`
    messages.push({
      role: 'assistant',
      content: safeAnalysisText ? `${safeAnalysisText}\n\n${assistantToolContext}` : assistantToolContext
    })

    // 将分析文本追加到显示内容
    if (safeAnalysisText) {
      displayText += (displayText ? '\n\n' : '') + safeAnalysisText
      callbacks?.onMessageUpdate?.(displayText)
    }

    // 逐个执行工具调用，实时显示进度
    if (parsed.toolCalls && parsed.toolCalls.length > 0) {
      hasCompletedToolCalls = true
      const toolResults: string[] = []

      for (const tc of parsed.toolCalls) {
        // 显示 running 状态
        const runningHtml = crossToolStatusHtml('running', tc.tool, tc.args || {})
        callbacks?.onMessageUpdate?.(displayText + '\n\n' + runningHtml)

        const result = await executeCrossTool(tc.tool, tc.args || {}, context)
        const resultForModel = summarizeCrossToolResultForModel(tc.tool, result)
        toolResults.push(`[${tc.tool}] 结果:
${resultForModel}`)

        // 替换为 done 状态
        const doneHtml = crossToolStatusHtml('done', tc.tool, tc.args || {})
        displayText += '\n\n' + doneHtml
        callbacks?.onMessageUpdate?.(displayText)
      }

      // 将工具结果作为 user 消息注入对话
      const toolResultsText = toolResults.join('\n\n')
      const hasError = toolResults.some((r) => r.includes('"error"') || r.includes('"blocked"'))
      messages.push({
        role: 'user',
        content: hasError
          ? `以下是工具执行结果：\n\n${toolResultsText}\n\n⚠️ 部分工具执行失败，请仔细阅读错误信息，调整策略后继续完成任务。不要放弃，根据错误提示修改参数或换用其他工具重试。`
          : `以下是工具执行结果：\n\n${toolResultsText}\n\n请分析以上结果，决定下一步操作。`
      })
    }
  }

  // 如果循环结束仍无纯文本输出，用最后一轮的回复
  if (!finalText && messages.length > 0) {
    const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
    if (lastAssistant) {
      finalText = sanitizeCrossAnalysisText(cleanToolCallsFromText(lastAssistant.content))
    }
  }

  return { responseText: finalText, messages }
}

/** 清理文本中残留的 tool_calls JSON 块 */
export function cleanToolCallsFromText(text: string): string {
  // 移除代码块中的tool_calls
  let cleaned = text.replace(/```(?:json)?\s*\n?[\s\S]*?tool_calls[\s\S]*?```/g, '')
  cleaned = cleaned.replace(/<?[a-z0-9_-]+:tool_call>?\s*\{[\s\S]*?\}(?:\s*<\/[a-z0-9:_-]+>)?/gi, '')
  // 移除裸JSON中的tool_calls（用括号计数法找到完整JSON）
  const keywords = ['"tool_calls"', "'tool_calls'"]
  for (const kw of keywords) {
    let idx = cleaned.indexOf(kw)
    while (idx !== -1) {
      let braceStart = -1
      for (let i = idx - 1; i >= 0; i--) {
        if (cleaned[i] === '{') {
          braceStart = i
          break
        }
      }
      if (braceStart !== -1) {
        const jsonStr = extractBalancedJson(cleaned, braceStart)
        if (jsonStr) {
          cleaned = cleaned.substring(0, braceStart) + cleaned.substring(braceStart + jsonStr.length)
          idx = cleaned.indexOf(kw)
          continue
        }
      }
      idx = cleaned.indexOf(kw, idx + kw.length)
    }
  }
  return cleaned.trim()
}
