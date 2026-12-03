export const CODE_GRAPH_DEFAULT_IGNORE_DIR_NAMES = [
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.easyidea',
  '.understand-anything'
] as const

export const CODE_GRAPH_CODE_FILE_EXTENSIONS = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'go',
  'rs',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'rb',
  'sql'
] as const

export const CODE_GRAPH_NO_CODE_FILES_MESSAGE =
  '当前 codes 中没有检测到 JS、TS、Python、Go、Rust、Java、C/C++ 等代码文件。请先生成或添加代码文件后，再生成代码地图。'

const CODE_GRAPH_CODE_FILE_EXTENSION_SET = new Set<string>(CODE_GRAPH_CODE_FILE_EXTENSIONS)

export function normalizeCodeGraphRulePath(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim()
}

export function getCodeGraphRulePathExtension(filePath: string): string {
  const normalized = normalizeCodeGraphRulePath(filePath)
  const baseName = normalized.split('/').pop() || ''
  const index = baseName.lastIndexOf('.')
  return index >= 0 ? baseName.slice(index + 1).toLowerCase() : ''
}

export function isCodeGraphIgnoredPath(filePath: string, extraIgnoreDirNames: Iterable<string> = []): boolean {
  const normalized = normalizeCodeGraphRulePath(filePath).toLowerCase()
  if (!normalized) return true
  const ignoredNames = new Set(
    [...CODE_GRAPH_DEFAULT_IGNORE_DIR_NAMES, ...extraIgnoreDirNames].map((item) => item.toLowerCase())
  )
  return normalized.split('/').some((segment) => ignoredNames.has(segment))
}

export function isCodeGraphCodeFilePath(filePath: string): boolean {
  return CODE_GRAPH_CODE_FILE_EXTENSION_SET.has(getCodeGraphRulePathExtension(filePath))
}
