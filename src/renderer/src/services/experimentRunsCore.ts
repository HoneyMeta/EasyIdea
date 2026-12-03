/**
 * 实验记录（编程模块每次运行代码的记录）的确定性部分：判断命令是不是一次实验运行、解析参数、
 * 从结果文件里取指标、合并 runs.jsonl、对比多次运行。不读写文件。
 */

export type ExperimentRunSource = 'assistant-bash' | 'assistant-terminal' | 'run-profile'

export interface ExperimentRunMetricSource {
  path: string
  keys: string[]
}

export interface ExperimentRunConfigFile {
  path: string
  hash: string
}

export interface ExperimentRun {
  id: string
  /** 项目内递增编号，显示为 #N */
  seq: number
  source: ExperimentRunSource
  command: string
  cwd?: string
  profileName?: string
  /** 脚本之后的命令行参数 */
  args: string[]
  /** 从参数里解析出的 --key value / --flag */
  params: Record<string, string>
  configFiles?: ExperimentRunConfigFile[]
  startedAt: string
  endedAt?: string
  durationMs?: number
  /** null 表示拿不到可靠的退出码（本地终端面板运行） */
  exitCode: number | null
  background?: boolean
  commit?: string
  dirty?: boolean
  metrics: Record<string, number>
  metricSources: ExperimentRunMetricSource[]
  artifacts: string[]
  outputTail?: string
  /** 结果是重新读取的（不是运行结束时读取的） */
  resultsRefreshedAt?: string
}

const RUNNER_PATTERNS: RegExp[] = [
  /^(?:python[\d.]*|py|python3?\.exe|pythonw)$/i,
  /^(?:uv|poetry|pipenv|conda|pixi)$/i,
  /^(?:node|tsx|ts-node|deno|bun)$/i,
  /^(?:rscript|julia|octave|matlab)$/i,
  /^(?:java|go|cargo|dotnet|mvn|gradle)$/i,
  /^(?:torchrun|accelerate|deepspeed|mpirun|srun)$/i,
  /^(?:bash|sh|zsh|pwsh|powershell)$/i,
  /^(?:make)$/i
]

/** 这些子命令不算实验运行（装依赖、查版本、跑 git 之类） */
const NON_RUN_PATTERNS: RegExp[] = [
  /^\s*(?:pip|pip3|npm|pnpm|yarn)\s+(?:install|uninstall|list|show|freeze|i|add|remove)\b/i,
  /^\s*(?:python[\d.]*|py)\s+-m\s+(?:pip|venv|ensurepip|pytest|unittest|http\.server|json\.tool)\b/i,
  /^\s*(?:python[\d.]*|py|node)\s+(?:-V|--version|-c\s)/i,
  /^\s*(?:node|python[\d.]*|py)\s*$/i,
  /^\s*(?:conda|uv|poetry|pipenv|pixi)\s+(?:install|add|remove|create|lock|sync|env|init|list|activate|update|pip\s+install)\b/i,
  /^\s*(?:go|cargo|dotnet)\s+(?:build|test|fmt|vet|get|mod|add|restore|check|clippy)\b/i,
  /^\s*(?:bash|sh|zsh|pwsh|powershell)\s*$/i,
  /^\s*(?:bash|sh|zsh)\s+-c\s+["']?\s*(?:ls|cat|cd|echo|git|pip|grep)\b/i,
  /^\s*make\s+(?:clean|install|help)\b/i
]

const SCRIPT_EXTENSIONS = /\.(?:py|ipynb|r|jl|m|js|mjs|cjs|ts|sh|bash|ps1|go|java|rb|pl|lua)$/i

/** 拆分 shell 命令（支持单双引号）；只处理第一段（&& ; | 之后的不算参数） */
export function tokenizeCommand(command: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  const text = String(command || '').trim()
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) {
        quote = null
      } else {
        current += char
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      hasToken = true
      continue
    }
    if (/\s/.test(char)) {
      if (hasToken || current) tokens.push(current)
      current = ''
      hasToken = false
      continue
    }
    current += char
    hasToken = true
  }
  if (hasToken || current) tokens.push(current)
  return tokens
}

function splitCommandSegments(command: string): string[] {
  return String(command || '')
    .split(/\s*(?:&&|\|\||;|\r?\n)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean)
}

function stripEnvPrefix(tokens: string[]): string[] {
  let index = 0
  while (index < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index])) index += 1
  return tokens.slice(index)
}

function baseName(token: string): string {
  return token.split(/[\\/]/).pop() || token
}

function isRunSegment(segment: string): boolean {
  if (NON_RUN_PATTERNS.some((pattern) => pattern.test(segment))) return false
  const tokens = stripEnvPrefix(tokenizeCommand(segment))
  if (tokens.length === 0) return false
  const program = baseName(tokens[0]).replace(/\.exe$/i, '')
  if (/^\.{1,2}[\\/]/.test(tokens[0]) || SCRIPT_EXTENSIONS.test(tokens[0])) return true
  if (!RUNNER_PATTERNS.some((pattern) => pattern.test(program))) return false
  if (/^(?:uv|poetry|pipenv|conda|pixi)$/i.test(program)) return tokens[1] === 'run'
  if (/^(?:go|cargo|dotnet)$/i.test(program)) return tokens[1] === 'run'
  if (/^(?:mvn|gradle)$/i.test(program)) return tokens.slice(1).some((token) => /run|exec/i.test(token))
  if (/^make$/i.test(program)) return true
  // python foo.py / python -m pkg.train / node train.js / Rscript a.R
  return tokens.slice(1).some((token) => SCRIPT_EXTENSIONS.test(token) || token === '-m')
}

/** 是否把这条命令记为一次实验运行：运行脚本/程序算，装依赖、git、查看文件不算 */
export function isExperimentRunCommand(command: string): boolean {
  const segments = splitCommandSegments(command)
  return segments.some((segment) => {
    if (/^\s*(?:cd|pushd|set|export|source|\.)\s/i.test(segment)) return false
    if (/^\s*(?:conda|source)\s+activate\b/i.test(segment)) return false
    return isRunSegment(segment)
  })
}

/** 找到被运行的那一段，取脚本（或 -m 模块）之后的参数，并解析 --key value / --key=value / -k value / --flag */
export function parseRunParameters(command: string): {
  script: string
  args: string[]
  params: Record<string, string>
} {
  const segment = splitCommandSegments(command).find((item) => isRunSegment(item)) || ''
  const tokens = stripEnvPrefix(tokenizeCommand(segment))
  let scriptIndex = tokens.findIndex((token, index) => index > 0 && SCRIPT_EXTENSIONS.test(token))
  const moduleIndex = tokens.indexOf('-m')
  if (scriptIndex < 0 && moduleIndex >= 0 && moduleIndex + 1 < tokens.length) {
    scriptIndex = moduleIndex + 1
  }
  if (scriptIndex < 0 && tokens.length > 0 && (/^\.{1,2}[\\/]/.test(tokens[0]) || SCRIPT_EXTENSIONS.test(tokens[0]))) {
    scriptIndex = 0
  }
  if (scriptIndex < 0) {
    // uv run / cargo run / make target 等：程序和子命令之后都算参数
    scriptIndex = tokens.length > 1 && /^(?:run|exec)$/i.test(tokens[1]) ? 1 : 0
  }
  const script = tokens[scriptIndex] || ''
  const args = tokens.slice(scriptIndex + 1)
  const params: Record<string, string> = {}
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]
    const longMatch = token.match(/^--([^=\s]+)(?:=(.*))?$/)
    const shortMatch = token.match(/^-([A-Za-z])$/)
    const key = longMatch?.[1] || shortMatch?.[1]
    if (!key) continue
    if (longMatch?.[2] !== undefined) {
      params[key] = longMatch[2]
      continue
    }
    const next = args[index + 1]
    if (next !== undefined && (!next.startsWith('-') || /^-\d/.test(next))) {
      params[key] = next
      index += 1
    } else {
      params[key] = 'true'
    }
  }
  return { script, args, params }
}

const CONFIG_FILE = /\.(?:ya?ml|json|toml|cfg|ini|conf)$/i

/** 参数里引用的配置文件（相对路径按 cwd 解析由调用方处理） */
export function findConfigFileArgs(args: string[]): string[] {
  const files: string[] = []
  for (const token of args) {
    const value = token.includes('=') && token.startsWith('-') ? token.slice(token.indexOf('=') + 1) : token
    if (!value.startsWith('-') && CONFIG_FILE.test(value) && !files.includes(value)) files.push(value)
  }
  return files
}

/** FNV-1a 32 位，用于给配置文件内容记一个短指纹 */
export function hashText(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const METRIC_FILE_NAMES = new Set([
  'metrics.json',
  'results.json',
  'result.json',
  'scores.json',
  'eval.json',
  'evaluation.json',
  'summary.json'
])
const RESULT_DIR_NAMES = new Set(['results', 'result', 'outputs', 'output', 'runs', 'metrics', 'logs'])
const ARTIFACT_EXTENSIONS = /\.(?:png|jpe?g|svg|pdf|gif|webp|bmp|tiff?)$/i

function pathSegments(filePath: string): string[] {
  return String(filePath || '')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
}

/** results/*.json、metrics.json、*metrics*.json 之类算指标文件 */
export function isMetricsFile(relativePath: string): boolean {
  const segments = pathSegments(relativePath)
  const name = (segments[segments.length - 1] || '').toLowerCase()
  if (!name.endsWith('.json')) return false
  if (METRIC_FILE_NAMES.has(name) || /(?:^|[._-])(?:metrics?|scores?|results?|eval)(?:[._-]|\.json$)/.test(name)) {
    return true
  }
  return segments.slice(0, -1).some((segment) => RESULT_DIR_NAMES.has(segment.toLowerCase()))
}

export function isArtifactFile(relativePath: string): boolean {
  const segments = pathSegments(relativePath)
  return (
    ARTIFACT_EXTENSIONS.test(relativePath) &&
    segments
      .slice(0, -1)
      .some((segment) => RESULT_DIR_NAMES.has(segment.toLowerCase()) || segment.toLowerCase() === 'figures')
  )
}

/**
 * 把 JSON 里的数值摊平成 a.b.c → number。数值数组只取最后一个（通常是最后一个 epoch），记为 key.last；
 * 字符串形式的数字也接受。最多 maxKeys 个，深度不超过 maxDepth。
 */
export function extractMetricsFromJson(
  value: unknown,
  options?: { maxKeys?: number; maxDepth?: number }
): Record<string, number> {
  const maxKeys = options?.maxKeys ?? 60
  const maxDepth = options?.maxDepth ?? 4
  const metrics: Record<string, number> = {}
  let count = 0

  const add = (key: string, raw: unknown) => {
    if (count >= maxKeys || !key) return
    const numeric =
      typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && /^-?\d+(?:\.\d+)?(?:e-?\d+)?$/i.test(raw.trim())
          ? Number(raw)
          : NaN
    if (!Number.isFinite(numeric)) return
    metrics[key] = numeric
    count += 1
  }

  const walk = (node: unknown, prefix: string, depth: number) => {
    if (count >= maxKeys) return
    if (Array.isArray(node)) {
      if (node.length > 0 && node.every((item) => typeof item === 'number')) {
        add(prefix ? `${prefix}.last` : 'last', node[node.length - 1])
        return
      }
      // 每个 epoch 一个对象的列表：取最后一个
      const last = node[node.length - 1]
      if (last && typeof last === 'object' && depth < maxDepth)
        walk(last, prefix ? `${prefix}.last` : 'last', depth + 1)
      return
    }
    if (node && typeof node === 'object') {
      if (depth >= maxDepth) return
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        walk(child, prefix ? `${prefix}.${key}` : key, depth + 1)
      }
      return
    }
    add(prefix, node)
  }

  walk(value, '', 0)
  return metrics
}

/** 多个指标文件合并：只有一个文件时不加前缀，多个时用文件名（去掉 .json）作前缀 */
export function mergeMetricSources(sources: Array<{ path: string; metrics: Record<string, number> }>): {
  metrics: Record<string, number>
  metricSources: ExperimentRunMetricSource[]
} {
  const usable = sources.filter((source) => Object.keys(source.metrics).length > 0)
  const metrics: Record<string, number> = {}
  const metricSources: ExperimentRunMetricSource[] = []
  for (const source of usable) {
    const segments = pathSegments(source.path)
    const prefix = usable.length > 1 ? (segments[segments.length - 1] || source.path).replace(/\.json$/i, '') : ''
    const keys: string[] = []
    for (const [key, value] of Object.entries(source.metrics)) {
      const finalKey = prefix ? `${prefix}/${key}` : key
      metrics[finalKey] = value
      keys.push(finalKey)
    }
    metricSources.push({ path: source.path, keys })
  }
  return { metrics, metricSources }
}

/** runs.jsonl 每行一个完整记录；同一 id 后写的覆盖先写的（重新读取结果时追加一行） */
export function parseRunLog(text: string): ExperimentRun[] {
  const byId = new Map<string, ExperimentRun>()
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as ExperimentRun
      if (parsed && typeof parsed.id === 'string' && typeof parsed.command === 'string') {
        byId.set(parsed.id, {
          ...parsed,
          args: Array.isArray(parsed.args) ? parsed.args : [],
          params: parsed.params && typeof parsed.params === 'object' ? parsed.params : {},
          metrics: parsed.metrics && typeof parsed.metrics === 'object' ? parsed.metrics : {},
          metricSources: Array.isArray(parsed.metricSources) ? parsed.metricSources : [],
          artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts : []
        })
      }
    } catch {
      // 跳过写坏的行
    }
  }
  return Array.from(byId.values()).sort((left, right) => left.seq - right.seq)
}

export function nextRunSeq(runs: ExperimentRun[]): number {
  return runs.reduce((max, run) => Math.max(max, Number(run.seq) || 0), 0) + 1
}

export function formatRunCitation(run: Pick<ExperimentRun, 'seq' | 'commit' | 'dirty'>): string {
  const commit = run.commit ? `, commit ${run.commit}${run.dirty ? ' (未提交改动)' : ''}` : ''
  return `run #${run.seq}${commit}`
}

export interface ExperimentRunComparison {
  runIds: string[]
  metrics: Array<{ key: string; values: Array<number | null>; differs: boolean }>
  params: Array<{ key: string; values: Array<string | null>; differs: boolean }>
  commits: Array<string | null>
}

/** 并排对比多次运行：指标与参数各取并集，标出不同的行（相同的排后面） */
export function compareRuns(runs: ExperimentRun[]): ExperimentRunComparison {
  const metricKeys = Array.from(new Set(runs.flatMap((run) => Object.keys(run.metrics || {}))))
  const paramKeys = Array.from(new Set(runs.flatMap((run) => Object.keys(run.params || {}))))
  const metrics = metricKeys.map((key) => {
    const values = runs.map((run) => (typeof run.metrics?.[key] === 'number' ? run.metrics[key] : null))
    return { key, values, differs: new Set(values.map((value) => String(value))).size > 1 }
  })
  const params = paramKeys.map((key) => {
    const values = runs.map((run) => (run.params && key in run.params ? String(run.params[key]) : null))
    return { key, values, differs: new Set(values.map((value) => String(value))).size > 1 }
  })
  const byDiffers = <T extends { key: string; differs: boolean }>(left: T, right: T) =>
    Number(right.differs) - Number(left.differs) || left.key.localeCompare(right.key)
  return {
    runIds: runs.map((run) => run.id),
    metrics: metrics.sort(byDiffers),
    params: params.sort(byDiffers),
    commits: runs.map((run) => run.commit || null)
  }
}

/** 输出末尾一段（去 ANSI），存进记录方便回看 */
export function tailOutput(output: string, maxChars = 2000): string {
  const cleaned = String(output || '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
  return cleaned.length > maxChars ? cleaned.slice(cleaned.length - maxChars) : cleaned
}
