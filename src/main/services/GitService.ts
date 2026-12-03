import fs from 'node:fs'
import path from 'node:path'

import { buildFallbackGitIdentity, buildGitIdentityEnv, getGitIdentityAccount } from '@main/utils/gitIdentity'
import { autoDiscoverGit, ensureGitAvailable, findGit } from '@main/utils/process'
import { spawn } from 'child_process'
import type { IpcMainInvokeEvent } from 'electron'

import { ConfigKeys, configManager } from './ConfigManager'

export interface GitLogEntry {
  oid: string
  message: string
  author: string
  timestamp: number
}

export interface GitStatus {
  file: string
  status: string
}

export interface GitRemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface GitRepoInfo {
  isRepo: boolean
  rootPath: string
  currentBranch: string | null
  upstream: string | null
  ahead: number
  behind: number
  remotes: GitRemoteInfo[]
}

export interface GitStatusDetail {
  path: string
  indexStatus: string
  workTreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  renamedFrom?: string
  summary: string
}

export interface GitBranchInfo {
  name: string
  current: boolean
  upstream: string | null
}

export interface GitGraphEntry {
  oid: string
  parents: string[]
  timestamp: number
  author: string
  message: string
  refs: string[]
  isHead: boolean
}

export interface GitResetResult {
  ok: boolean
  backupBranch: string | null
}

export interface GitDiffFileEntry {
  path: string
  /** added | modified | deleted | 其它 git 状态字母 */
  status: string
  additions: number
  deletions: number
  binary: boolean
  /** 旧版本(from)中该文件的字节数，不存在为 null */
  sizeFrom: number | null
  /** 新版本(to)中该文件的字节数，不存在为 null */
  sizeTo: number | null
}

export interface GitRestoreFileResult {
  ok: boolean
  /** 恢复前工作区该文件有未提交改动时，自动备份出的副本路径 */
  backupPath: string | null
}

interface GitRunOptions {
  allowFailure?: boolean
  env?: NodeJS.ProcessEnv
  /** 写入 stdin 的内容（如 cat-file --batch-check 的对象清单） */
  input?: string
}

interface GitRunResult {
  code: number
  stdout: string
  stderr: string
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function trimTrailingNewline(text: string): string {
  return normalizeLineEndings(text).replace(/\n+$/, '')
}

async function runGit(dir: string, args: string[], options: GitRunOptions = {}): Promise<GitRunResult> {
  // IntelliJ 式：没有可用 git 时先自动下载安装托管 git（并发共享同一次安装），
  // 而不是裸 spawn 'git' 抛 ENOENT
  let resolvedGit = autoDiscoverGit() || findGit()
  if (!resolvedGit) {
    resolvedGit = await ensureGitAvailable()
  }
  if (!resolvedGit) {
    throw new Error('未检测到 Git，且自动安装失败（可能是网络不可用）。请手动安装 Git 后重试。')
  }
  const gitExecutable = resolvedGit

  return new Promise((resolve, reject) => {
    // core.quotepath=false：默认 true 时中文等非 ASCII 路径会被输出成 "\346\231\272..." 八进制转义，
    // 前端按 / 拆路径就会炸成一串假的数字目录（用户已踩坑）
    const child = spawn(gitExecutable, ['-c', 'core.quotepath=false', ...args], {
      cwd: dir,
      env: { ...process.env, ...options.env },
      stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe']
    })

    if (options.input !== undefined && child.stdin) {
      child.stdin.write(options.input)
      child.stdin.end()
    }

    let stdout = ''
    let stderr = ''

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })

    child.on('error', (error) => {
      reject(error)
    })

    child.on('close', (code) => {
      const result: GitRunResult = {
        code: code ?? -1,
        stdout: normalizeLineEndings(stdout),
        stderr: normalizeLineEndings(stderr)
      }

      if (result.code === 0 || options.allowFailure) {
        resolve(result)
        return
      }

      const message = trimTrailingNewline(result.stderr || result.stdout) || `git ${args.join(' ')} failed`
      reject(new Error(message))
    })
  })
}

async function isGitRepository(dir: string): Promise<boolean> {
  const result = await runGit(dir, ['rev-parse', '--is-inside-work-tree'], { allowFailure: true })
  return result.code === 0 && trimTrailingNewline(result.stdout) === 'true'
}

function parseStatusSummary(indexStatus: string, workTreeStatus: string): string {
  if (indexStatus === '?' && workTreeStatus === '?') return 'untracked'
  if (indexStatus === 'U' || workTreeStatus === 'U') return 'conflict'
  if (indexStatus === 'A' || workTreeStatus === 'A') return 'added'
  if (indexStatus === 'D' || workTreeStatus === 'D') return 'deleted'
  if (indexStatus === 'R' || workTreeStatus === 'R') return 'renamed'
  if (indexStatus === 'C' || workTreeStatus === 'C') return 'copied'
  if (indexStatus === 'M' || workTreeStatus === 'M') return 'modified'
  return 'unknown'
}

// 反解码 git 的 quoted path（"\346\231\272...docx"）：即使 core.quotepath=false，
// 含引号/控制字符/反斜杠的路径仍会被 git 加引号并做 C 风格转义。八进制序列按字节收集后整体 UTF-8 解码。
export function unquoteGitPath(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    return value
  }
  const inner = trimmed.slice(1, -1)
  const bytes: number[] = []
  let index = 0
  while (index < inner.length) {
    const char = inner[index]
    if (char !== '\\') {
      // 普通字符：按 UTF-8 编码进字节流（可能是多字节）
      const encoded = Buffer.from(char, 'utf8')
      for (const byte of encoded) bytes.push(byte)
      index += 1
      continue
    }
    const next = inner[index + 1]
    if (next >= '0' && next <= '7') {
      // 八进制转义 \NNN（1-3 位）
      let digits = ''
      let cursor = index + 1
      while (cursor < inner.length && digits.length < 3 && inner[cursor] >= '0' && inner[cursor] <= '7') {
        digits += inner[cursor]
        cursor += 1
      }
      bytes.push(parseInt(digits, 8) & 0xff)
      index = cursor
      continue
    }
    const simple: Record<string, string> = {
      n: '\n',
      t: '\t',
      r: '\r',
      '"': '"',
      '\\': '\\',
      a: '\x07',
      b: '\b',
      f: '\f',
      v: '\v'
    }
    if (next !== undefined && next in simple) {
      bytes.push(...Buffer.from(simple[next], 'utf8'))
      index += 2
      continue
    }
    // 未知转义：原样保留反斜杠
    bytes.push(0x5c)
    index += 1
  }
  return Buffer.from(bytes).toString('utf8')
}

function parseStatusDetails(porcelainText: string): GitStatusDetail[] {
  const lines = trimTrailingNewline(porcelainText).split('\n').filter(Boolean)

  return lines.map((line) => {
    const indexStatus = line[0] || ' '
    const workTreeStatus = line[1] || ' '
    let filePath = line.slice(3)
    let renamedFrom: string | undefined

    if ((indexStatus === 'R' || indexStatus === 'C') && filePath.includes(' -> ')) {
      const [fromPath, toPath] = filePath.split(' -> ')
      renamedFrom = unquoteGitPath(fromPath)
      filePath = toPath
    }
    filePath = unquoteGitPath(filePath)

    const untracked = indexStatus === '?' && workTreeStatus === '?'
    const staged = indexStatus !== ' ' && indexStatus !== '?'
    const unstaged = workTreeStatus !== ' '

    return {
      path: filePath,
      indexStatus,
      workTreeStatus,
      staged,
      unstaged,
      untracked,
      renamedFrom,
      summary: parseStatusSummary(indexStatus, workTreeStatus)
    }
  })
}

function parseRemotes(remotesRaw: string): GitRemoteInfo[] {
  const map = new Map<string, GitRemoteInfo>()
  const lines = trimTrailingNewline(remotesRaw).split('\n').filter(Boolean)

  for (const line of lines) {
    const match = line.match(/^([^\s]+)\s+([^\s]+)\s+\((fetch|push)\)$/)
    if (!match) continue

    const [, name, url, type] = match
    const existing = map.get(name) ?? { name, fetchUrl: '', pushUrl: '' }
    if (type === 'fetch') existing.fetchUrl = url
    if (type === 'push') existing.pushUrl = url
    map.set(name, existing)
  }

  return [...map.values()]
}

function parseBranches(branchesRaw: string): GitBranchInfo[] {
  const lines = trimTrailingNewline(branchesRaw).split('\n').filter(Boolean)

  return lines
    .map((line) => {
      const [name = '', upstream = '', headMarker = ''] = line.split('\u001f')
      if (!name) return null
      return {
        name: name.replace(/^refs\/heads\//, ''),
        upstream: upstream || null,
        current: headMarker.trim() === '*'
      } satisfies GitBranchInfo
    })
    .filter((branch): branch is GitBranchInfo => Boolean(branch))
}

function combinedOutput(result: GitRunResult): string {
  return trimTrailingNewline(`${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`.trim())
}

function pathExists(dir: string, relativePath: string): boolean {
  return fs.existsSync(path.join(dir, relativePath))
}

function dirExists(dir: string, relativePath: string): boolean {
  try {
    return fs.statSync(path.join(dir, relativePath)).isDirectory()
  } catch {
    return false
  }
}

function addGitignoreSection(lines: string[], seen: Set<string>, title: string, patterns: string[]): void {
  const normalized = patterns
    .map((entry) => entry.trim())
    .filter(Boolean)
    .filter((entry) => !seen.has(entry))

  if (normalized.length === 0) {
    return
  }

  if (lines.length > 0) {
    lines.push('')
  }

  lines.push(`# ${title}`)
  for (const entry of normalized) {
    seen.add(entry)
    lines.push(entry)
  }
}

function buildDefaultGitignore(dir: string): string {
  const lines: string[] = []
  const seen = new Set<string>()

  const isNodeProject = pathExists(dir, 'package.json')
  const isTypeScriptProject =
    pathExists(dir, 'tsconfig.json') || pathExists(dir, 'tsconfig.node.json') || pathExists(dir, 'tsconfig.web.json')
  const isElectronProject =
    pathExists(dir, 'electron.vite.config.ts') || pathExists(dir, 'electron-builder.yml') || dirExists(dir, 'src/main')
  const usesVitest = pathExists(dir, 'vitest.config.ts') || pathExists(dir, 'vitest.config.js')
  const usesPlaywright = pathExists(dir, 'playwright.config.ts') || pathExists(dir, 'playwright.config.js')
  const hasWranglerState = dirExists(dir, '.wrangler')
  const hasEnvExample = pathExists(dir, '.env.example')

  addGitignoreSection(lines, seen, 'OS', ['.DS_Store', 'Thumbs.db', 'Desktop.ini', 'ehthumbs.db'])
  addGitignoreSection(lines, seen, 'IDE', ['.vscode/', '.idea/', '*.swp', '*.swo', '*.suo'])
  addGitignoreSection(lines, seen, 'Logs', ['*.log', '*.log.*', 'npm-debug.log*', 'yarn-debug.log*', 'pnpm-debug.log*'])

  if (isNodeProject) {
    addGitignoreSection(lines, seen, 'Dependencies', [
      'node_modules/',
      '.pnp',
      '.pnp.js',
      '.pnp.*',
      '.yarn/',
      'package-lock.json',
      'yarn.lock'
    ])
  }

  const buildPatterns: string[] = []
  for (const outputDir of ['dist', 'build', 'out', 'release', 'coverage', 'playwright-report', 'test-results']) {
    if (dirExists(dir, outputDir) || ['dist', 'build', 'out', 'release'].includes(outputDir)) {
      buildPatterns.push(`${outputDir}/`)
    }
  }
  if (isTypeScriptProject) {
    buildPatterns.push('*.tsbuildinfo')
  }
  if (usesVitest) {
    buildPatterns.push('.vitest-cache/')
  }
  if (isElectronProject && dirExists(dir, 'build')) {
    buildPatterns.push('!build/*.png')
  }
  addGitignoreSection(lines, seen, 'Build Output', buildPatterns)

  if (isElectronProject) {
    addGitignoreSection(lines, seen, 'Electron', ['release/'])
  }

  if (usesPlaywright || usesVitest) {
    addGitignoreSection(lines, seen, 'Testing', ['coverage/', 'playwright-report/', 'test-results/'])
  }

  if (hasWranglerState) {
    addGitignoreSection(lines, seen, 'Wrangler', ['.wrangler/'])
  }

  if (
    hasEnvExample ||
    pathExists(dir, '.env') ||
    pathExists(dir, '.env.local') ||
    pathExists(dir, '.env.development') ||
    pathExists(dir, '.env.production')
  ) {
    addGitignoreSection(lines, seen, 'Environment', ['.env', '.env.local', '.env.*.local', '.env.*', '!.env.example'])
  }

  addGitignoreSection(lines, seen, 'Database', ['*.db', '*.db-journal', '*.db-wal'])
  addGitignoreSection(lines, seen, 'Cache', ['.eslintcache', 'stats.html', '*.tgz', '.sessions/'])

  const aiDirs = ['.cursor', '.gemini', '.qwen', '.trae', '.zed', '.codebuddy']
    .filter((entry) => dirExists(dir, entry))
    .map((entry) => `${entry}/`)
  if (aiDirs.length > 0) {
    addGitignoreSection(lines, seen, 'AI Tools', aiDirs)
  }

  const miscPatterns: string[] = []
  if (pathExists(dir, 'nul')) {
    miscPatterns.push('nul')
  }
  if (dirExists(dir, 'local')) {
    miscPatterns.push('local/')
  }
  if (dirExists(dir, 'mcp_server')) {
    miscPatterns.push('mcp_server/')
  }
  addGitignoreSection(lines, seen, 'Misc', miscPatterns)

  lines.unshift('# Generated by EasyIdea')
  return `${lines.join('\n')}\n`
}

function hasEasyIdeaProjectLayout(dir: string): boolean {
  if (dirExists(dir, '.easyidea')) {
    return true
  }

  const standardProjectDirs = ['codes', 'papers', 'references', 'reports', 'datahub']
  const matchedDirs = standardProjectDirs.filter((entry) => dirExists(dir, entry)).length
  return matchedDirs >= 3
}

function getEasyIdeaGitignorePatterns(dir: string): string[] {
  if (!hasEasyIdeaProjectLayout(dir)) {
    return []
  }

  return [
    'opencode.json',
    '.claude/',
    '.easyidea/code-graph/',
    '.easyidea/cache/',
    '.easyidea/git-migration/',
    '.easyidea/tmp/',
    'codes/data/',
    'codes/models/',
    'codes/outputs/',
    'codes/**/outputs/',
    'codes/**/.ipynb_checkpoints/',
    'papers/**/*.aux',
    'papers/**/*.bbl',
    'papers/**/*.blg',
    'papers/**/*.fdb_latexmk',
    'papers/**/*.fls',
    'papers/**/*.log',
    'papers/**/*.out',
    'papers/**/*.synctex.gz',
    'papers/**/*.toc',
    'papers/**/*.xdv',
    'reports/**/releases/',
    'datahub/**/image-generations/',
    '*.ckpt',
    '*.pt',
    '*.pth',
    '*.onnx',
    '*.h5',
    '*.safetensors',
    '*.pkl',
    '*.joblib',
    '*.npy',
    '*.npz',
    '*.zip',
    '*.7z',
    '*.rar',
    '*.tar',
    '*.tar.gz',
    '*.tgz',
    '.venv/',
    'venv/',
    'env/',
    '__pycache__/',
    '.pytest_cache/',
    '.mypy_cache/',
    '.ruff_cache/'
  ]
}

const OBSOLETE_EASYIDEA_GITIGNORE_PATTERNS = new Set([
  'papers/**/*.pdf',
  'references/**/*.pdf',
  'reports/pptx/',
  'reports/**/*.pptx',
  'reports/**/*.pdf',
  'datahub/**/*.png',
  'datahub/**/*.jpg',
  'datahub/**/*.jpeg',
  'datahub/**/*.webp'
])

function removeObsoleteEasyIdeaGitignorePatterns(content: string): string {
  const normalizedContent = normalizeGitignoreContent(content)
  if (!normalizedContent) {
    return ''
  }

  const lines = normalizedContent.replace(/\n+$/, '').split('\n')
  const keptLines = lines.filter((line) => !OBSOLETE_EASYIDEA_GITIGNORE_PATTERNS.has(line.trim()))
  return keptLines.length > 0 ? `${keptLines.join('\n')}\n` : ''
}

function appendGitignoreSectionIfMissing(content: string, title: string, patterns: string[]): string {
  const normalizedContent = normalizeGitignoreContent(content)
  const normalizedPatterns = patterns.map((entry) => entry.trim()).filter(Boolean)
  if (normalizedPatterns.length === 0) {
    return normalizedContent
  }

  const seen = new Set(
    normalizedContent
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  )
  const missing = normalizedPatterns.filter((entry) => !seen.has(entry))
  if (missing.length === 0) {
    return normalizedContent
  }

  const lines = normalizedContent ? normalizedContent.replace(/\n+$/, '').split('\n') : []
  if (lines.length > 0) {
    lines.push('')
  }
  lines.push(`# ${title}`, ...missing)
  return `${lines.join('\n')}\n`
}

function isNoCommitHeadError(result: GitRunResult): boolean {
  const output = combinedOutput(result)
  return /ambiguous argument 'HEAD'|unknown revision|does not have any commits/i.test(output)
}

async function hasNestedRepositoryCommits(dir: string): Promise<boolean> {
  const countResult = await runGit(dir, ['rev-list', '--count', 'HEAD'], { allowFailure: true })
  if (countResult.code === 0) {
    return (Number(trimTrailingNewline(countResult.stdout)) || 0) > 0
  }

  if (isNoCommitHeadError(countResult)) {
    return false
  }

  return true
}

async function hasNestedRepositoryRemote(dir: string): Promise<boolean> {
  const remoteResult = await runGit(dir, ['remote'], { allowFailure: true })
  return remoteResult.code === 0 && Boolean(trimTrailingNewline(remoteResult.stdout))
}

function buildLegacyNestedGitBackupPath(projectDir: string, relativeDir: string): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const safeRelativeDir = relativeDir.replace(/[\\/]+/g, '-')
  return path.join(projectDir, '.easyidea', 'git-migration', `${safeRelativeDir}-dot-git-${stamp}`)
}

async function getAvailableDirectoryPath(basePath: string): Promise<string> {
  if (!fs.existsSync(basePath)) {
    return basePath
  }

  for (let index = 1; index < 1000; index += 1) {
    const candidate = `${basePath}-${index}`
    if (!fs.existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error(`Unable to allocate backup path for ${basePath}`)
}

async function migrateLegacyNestedGitRepositories(dir: string): Promise<void> {
  if (!hasEasyIdeaProjectLayout(dir)) {
    return
  }

  for (const relativeDir of ['codes']) {
    const nestedDir = path.join(dir, relativeDir)
    const nestedGitDir = path.join(nestedDir, '.git')
    if (!dirExists(dir, relativeDir) || !dirExists(nestedDir, '.git')) {
      continue
    }

    const insideResult = await runGit(nestedDir, ['rev-parse', '--is-inside-work-tree'], { allowFailure: true })
    if (insideResult.code !== 0 || trimTrailingNewline(insideResult.stdout) !== 'true') {
      continue
    }

    const [hasCommits, hasRemote] = await Promise.all([
      hasNestedRepositoryCommits(nestedDir),
      hasNestedRepositoryRemote(nestedDir)
    ])
    if (hasCommits || hasRemote) {
      continue
    }

    const backupRoot = path.join(dir, '.easyidea', 'git-migration')
    await fs.promises.mkdir(backupRoot, { recursive: true })
    const backupPath = await getAvailableDirectoryPath(buildLegacyNestedGitBackupPath(dir, relativeDir))
    await fs.promises.rename(nestedGitDir, backupPath)
  }
}

function normalizeGitignoreContent(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n')
  if (!normalized.trim()) {
    return ''
  }
  return normalized.endsWith('\n') ? normalized : `${normalized}\n`
}

function getConfiguredGitignoreTemplate(): string | null {
  const template = configManager.get<string | null>(ConfigKeys.GitIgnoreTemplate) ?? null
  if (!template) {
    return null
  }

  const normalized = normalizeGitignoreContent(template)
  if (!normalized) {
    return null
  }

  return normalized
}

async function ensureDefaultGitignore(dir: string): Promise<void> {
  const gitignorePath = path.join(dir, '.gitignore')
  const safetyPatterns = getEasyIdeaGitignorePatterns(dir)

  if (fs.existsSync(gitignorePath)) {
    const currentContent = await fs.promises.readFile(gitignorePath, 'utf8')
    const migratedContent =
      safetyPatterns.length > 0 ? removeObsoleteEasyIdeaGitignorePatterns(currentContent) : currentContent
    const nextContent = appendGitignoreSectionIfMissing(
      migratedContent,
      'EasyIdea generated data and large artifacts',
      safetyPatterns
    )
    if (nextContent !== normalizeGitignoreContent(currentContent)) {
      await fs.promises.writeFile(gitignorePath, nextContent, 'utf8')
    }
    return
  }

  const configuredTemplate = getConfiguredGitignoreTemplate()
  const baseContent = configuredTemplate || buildDefaultGitignore(dir)
  const content = appendGitignoreSectionIfMissing(
    baseContent,
    'EasyIdea generated data and large artifacts',
    safetyPatterns
  )
  await fs.promises.writeFile(gitignorePath, content, 'utf8')
}

async function init(_: IpcMainInvokeEvent, dir: string): Promise<void> {
  await runGit(dir, ['init'])
  await migrateLegacyNestedGitRepositories(dir)
  await ensureDefaultGitignore(dir)
}

async function addAll(_: IpcMainInvokeEvent, dir: string): Promise<void> {
  await runGit(dir, ['add', '-A'])
}

async function readGitConfigValue(dir: string, key: string): Promise<string> {
  const result = await runGit(dir, ['config', '--get', key], { allowFailure: true })
  return result.code === 0 ? trimTrailingNewline(result.stdout).trim() : ''
}

/**
 * 会产生提交的命令（commit / revert / pull 合并）用：用户没配置 user.name / user.email 时
 * 用账号昵称 + 占位邮箱兜底，否则全新环境下一律 "Author identity unknown"。
 * 已配置的字段不放进环境变量（环境变量优先级高于 git 配置）。
 */
async function resolveCommitIdentityEnv(dir: string): Promise<Record<string, string>> {
  const [name, email] = await Promise.all([readGitConfigValue(dir, 'user.name'), readGitConfigValue(dir, 'user.email')])
  if (name && email) {
    return {}
  }
  return buildGitIdentityEnv({ name, email }, buildFallbackGitIdentity(getGitIdentityAccount()))
}

async function commit(
  _: IpcMainInvokeEvent,
  dir: string,
  message: string,
  authorName?: string,
  authorEmail?: string
): Promise<string> {
  const args = ['commit', '-m', message]

  if (authorName && authorEmail) {
    args.push('--author', `${authorName} <${authorEmail}>`)
  }

  await runGit(dir, args, { env: await resolveCommitIdentityEnv(dir) })
  const head = await runGit(dir, ['rev-parse', 'HEAD'])
  return trimTrailingNewline(head.stdout)
}

async function log(_: IpcMainInvokeEvent, dir: string, depth = 50): Promise<GitLogEntry[]> {
  if (!(await isGitRepository(dir))) {
    return []
  }

  const format = '%H%x1f%ct%x1f%an%x1f%s%x1e'
  const result = await runGit(dir, ['log', `--max-count=${depth}`, `--pretty=format:${format}`], { allowFailure: true })
  if (result.code !== 0 || !trimTrailingNewline(result.stdout)) {
    return []
  }

  return trimTrailingNewline(result.stdout)
    .split('\u001e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [oid = '', timestamp = '0', author = '', message = ''] = entry.split('\u001f')
      return {
        oid,
        message,
        author,
        timestamp: Number(timestamp) || 0
      }
    })
    .filter((entry) => Boolean(entry.oid))
}

async function graphLog(_: IpcMainInvokeEvent, dir: string, depth = 200): Promise<GitGraphEntry[]> {
  if (!(await isGitRepository(dir))) {
    return []
  }

  // %H 提交, %P 父提交(空格分隔), %ct 时间, %an 作者, %D 引用装饰(分支/标签/HEAD), %s 标题
  const unitSep = String.fromCharCode(31)
  const recordSep = String.fromCharCode(30)
  const format = '%H%x1f%P%x1f%ct%x1f%an%x1f%D%x1f%s%x1e'
  const result = await runGit(
    dir,
    ['log', '--all', '--date-order', `--max-count=${depth}`, `--pretty=format:${format}`],
    { allowFailure: true }
  )
  if (result.code !== 0 || !trimTrailingNewline(result.stdout)) {
    return []
  }

  return trimTrailingNewline(result.stdout)
    .split(recordSep)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [oid = '', parentsRaw = '', timestamp = '0', author = '', decorate = '', message = ''] =
        entry.split(unitSep)
      const parents = parentsRaw
        .split(' ')
        .map((value) => value.trim())
        .filter(Boolean)
      const refs = decorate
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
      const isHead = refs.some((ref) => ref === 'HEAD' || ref.startsWith('HEAD ->'))
      return {
        oid,
        parents,
        timestamp: Number(timestamp) || 0,
        author,
        message,
        refs,
        isHead
      }
    })
    .filter((entry) => Boolean(entry.oid))
}

async function status(_: IpcMainInvokeEvent, dir: string): Promise<GitStatus[]> {
  const details = await statusDetailed(_, dir)
  return details.map((item) => ({
    file: item.path,
    status: item.summary
  }))
}

async function checkout(_: IpcMainInvokeEvent, dir: string, ref: string): Promise<void> {
  await runGit(dir, ['checkout', ref])
}

async function getRepoInfo(_: IpcMainInvokeEvent, dir: string): Promise<GitRepoInfo> {
  if (!(await isGitRepository(dir))) {
    return {
      isRepo: false,
      rootPath: dir,
      currentBranch: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      remotes: []
    }
  }

  const [rootResult, branchResult, upstreamResult, remotesResult] = await Promise.all([
    runGit(dir, ['rev-parse', '--show-toplevel']),
    runGit(dir, ['branch', '--show-current']),
    runGit(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { allowFailure: true }),
    runGit(dir, ['remote', '-v'], { allowFailure: true })
  ])

  const upstream = upstreamResult.code === 0 ? trimTrailingNewline(upstreamResult.stdout) : null

  let ahead = 0
  let behind = 0

  if (upstream) {
    const aheadBehindResult = await runGit(dir, ['rev-list', '--left-right', '--count', `${upstream}...HEAD`], {
      allowFailure: true
    })
    if (aheadBehindResult.code === 0) {
      const [behindRaw = '0', aheadRaw = '0'] = trimTrailingNewline(aheadBehindResult.stdout).split(/\s+/)
      behind = Number(behindRaw) || 0
      ahead = Number(aheadRaw) || 0
    }
  }

  return {
    isRepo: true,
    rootPath: trimTrailingNewline(rootResult.stdout) || dir,
    currentBranch: trimTrailingNewline(branchResult.stdout) || null,
    upstream,
    ahead,
    behind,
    remotes: remotesResult.code === 0 ? parseRemotes(remotesResult.stdout) : []
  }
}

async function statusDetailed(_: IpcMainInvokeEvent, dir: string): Promise<GitStatusDetail[]> {
  if (!(await isGitRepository(dir))) {
    return []
  }

  const result = await runGit(dir, ['status', '--porcelain'])
  return parseStatusDetails(result.stdout)
}

async function listBranches(_: IpcMainInvokeEvent, dir: string): Promise<GitBranchInfo[]> {
  if (!(await isGitRepository(dir))) {
    return []
  }

  const result = await runGit(dir, [
    'for-each-ref',
    '--format=%(refname:short)%1f%(upstream:short)%1f%(HEAD)',
    'refs/heads'
  ])
  return parseBranches(result.stdout)
}

async function diff(
  _: IpcMainInvokeEvent,
  dir: string,
  options?: {
    filePath?: string
    staged?: boolean
  }
): Promise<string> {
  if (!(await isGitRepository(dir))) {
    return ''
  }

  const args = ['diff']
  if (options?.staged) args.push('--cached')
  if (options?.filePath) args.push('--', options.filePath)

  const result = await runGit(dir, args, { allowFailure: true })
  return result.code === 0 ? result.stdout : ''
}

async function stage(_: IpcMainInvokeEvent, dir: string, files: string[]): Promise<void> {
  if (!files || files.length === 0) {
    await runGit(dir, ['add', '-A'])
    return
  }
  await runGit(dir, ['add', '--', ...files])
}

async function unstage(_: IpcMainInvokeEvent, dir: string, files: string[]): Promise<void> {
  if (!files || files.length === 0) {
    await runGit(dir, ['reset'])
    return
  }
  await runGit(dir, ['reset', 'HEAD', '--', ...files])
}

async function discard(_: IpcMainInvokeEvent, dir: string, files: string[]): Promise<void> {
  if (!files || files.length === 0) {
    return
  }

  await runGit(dir, ['restore', '--staged', '--worktree', '--source=HEAD', '--', ...files], { allowFailure: true })
  await runGit(dir, ['clean', '-fd', '--', ...files], { allowFailure: true })
}

async function fetch(_: IpcMainInvokeEvent, dir: string, remote?: string): Promise<string> {
  const args = ['fetch']
  if (remote) args.push(remote)
  const result = await runGit(dir, args)
  return combinedOutput(result)
}

async function pull(_: IpcMainInvokeEvent, dir: string, remote?: string, branch?: string): Promise<string> {
  const args = ['pull']
  if (remote) args.push(remote)
  if (branch) args.push(branch)
  const result = await runGit(dir, args, { env: await resolveCommitIdentityEnv(dir) })
  return combinedOutput(result)
}

async function push(
  _: IpcMainInvokeEvent,
  dir: string,
  remote?: string,
  branch?: string,
  setUpstream?: boolean
): Promise<string> {
  const args = ['push']
  if (setUpstream && remote && branch) {
    args.push('-u', remote, branch)
  } else {
    if (remote) args.push(remote)
    if (branch) args.push(branch)
  }

  const result = await runGit(dir, args)
  return combinedOutput(result)
}

async function addRemote(_: IpcMainInvokeEvent, dir: string, name: string, url: string): Promise<void> {
  const remoteName = name.trim()
  const remoteUrl = url.trim()

  if (!remoteName) {
    throw new Error('Remote name is required')
  }
  if (!remoteUrl) {
    throw new Error('Remote URL is required')
  }

  await runGit(dir, ['remote', 'add', remoteName, remoteUrl])
}

async function setRemoteUrl(_: IpcMainInvokeEvent, dir: string, name: string, url: string): Promise<void> {
  const remoteName = name.trim()
  const remoteUrl = url.trim()

  if (!remoteName) {
    throw new Error('Remote name is required')
  }
  if (!remoteUrl) {
    throw new Error('Remote URL is required')
  }

  await runGit(dir, ['remote', 'set-url', remoteName, remoteUrl])
}

async function removeRemote(_: IpcMainInvokeEvent, dir: string, name: string): Promise<void> {
  const remoteName = name.trim()
  if (!remoteName) {
    throw new Error('Remote name is required')
  }

  await runGit(dir, ['remote', 'remove', remoteName])
}

async function createBranch(_: IpcMainInvokeEvent, dir: string, name: string, fromRef?: string): Promise<void> {
  const args = ['checkout', '-b', name]
  if (fromRef) args.push(fromRef)
  await runGit(dir, args)
}

async function deleteBranch(_: IpcMainInvokeEvent, dir: string, name: string, force?: boolean): Promise<void> {
  await runGit(dir, ['branch', force ? '-D' : '-d', name])
}

async function showCommit(_: IpcMainInvokeEvent, dir: string, commitOid: string): Promise<string> {
  if (!(await isGitRepository(dir))) {
    return ''
  }
  const result = await runGit(dir, ['show', '--patch', '--stat', '--pretty=fuller', commitOid])
  return result.stdout
}

// git 的空树对象：根提交没有父提交时，用它作为 diff 的 from 端
const GIT_EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

function mapNameStatus(letter: string): string {
  switch (letter[0]) {
    case 'A':
      return 'added'
    case 'M':
      return 'modified'
    case 'D':
      return 'deleted'
    case 'R':
      return 'renamed'
    case 'C':
      return 'copied'
    default:
      return 'modified'
  }
}

// 批量取一组 <ref>:<path> 的对象字节数；missing 返回 null。超过上限直接跳过（性能保护）。
async function batchObjectSizes(dir: string, specs: string[]): Promise<(number | null)[]> {
  if (specs.length === 0 || specs.length > 400) {
    return specs.map(() => null)
  }
  const result = await runGit(dir, ['cat-file', '--batch-check=%(objectsize)'], {
    allowFailure: true,
    input: `${specs.join('\n')}\n`
  })
  if (result.code !== 0) {
    return specs.map(() => null)
  }
  const lines = trimTrailingNewline(result.stdout).split('\n')
  return specs.map((_, index) => {
    const line = (lines[index] || '').trim()
    return /^\d+$/.test(line) ? Number(line) : null
  })
}

// 对比任意两个版本（fromRef 为空表示根提交，与空树比较）：文件级 新增/修改/删除 + 行数 + 两侧文件大小
async function diffRange(
  _: IpcMainInvokeEvent,
  dir: string,
  fromRef: string,
  toRef: string
): Promise<GitDiffFileEntry[]> {
  const from = fromRef?.trim() || GIT_EMPTY_TREE
  const to = toRef?.trim()
  if (!to) {
    throw new Error('toRef is required')
  }

  const [nameStatusResult, numstatResult] = await Promise.all([
    runGit(dir, ['diff', '--name-status', from, to], { allowFailure: true }),
    runGit(dir, ['diff', '--numstat', from, to], { allowFailure: true })
  ])
  if (nameStatusResult.code !== 0) {
    throw new Error(trimTrailingNewline(nameStatusResult.stderr) || 'git diff failed')
  }

  const numstatByPath = new Map<string, { additions: number; deletions: number; binary: boolean }>()
  for (const line of trimTrailingNewline(numstatResult.stdout).split('\n')) {
    const [adds = '', dels = '', ...rest] = line.split('\t')
    const filePath = rest.join('\t')
    if (!filePath) continue
    const binary = adds === '-' || dels === '-'
    numstatByPath.set(filePath, {
      additions: binary ? 0 : Number(adds) || 0,
      deletions: binary ? 0 : Number(dels) || 0,
      binary
    })
  }

  const entries: Array<Omit<GitDiffFileEntry, 'sizeFrom' | 'sizeTo'>> = []
  for (const line of trimTrailingNewline(nameStatusResult.stdout).split('\n')) {
    const [letter = '', ...rest] = line.split('\t')
    const filePath = rest[rest.length - 1] || ''
    if (!letter || !filePath) continue
    const stat = numstatByPath.get(filePath)
    entries.push({
      path: filePath,
      status: mapNameStatus(letter),
      additions: stat?.additions ?? 0,
      deletions: stat?.deletions ?? 0,
      binary: stat?.binary ?? false
    })
  }

  // 两侧文件大小（新增只有 to 侧，删除只有 from 侧）
  const fromSpecs = entries.map((entry) => `${from}:${entry.path}`)
  const toSpecs = entries.map((entry) => `${to}:${entry.path}`)
  const [fromSizes, toSizes] = await Promise.all([batchObjectSizes(dir, fromSpecs), batchObjectSizes(dir, toSpecs)])

  return entries.map((entry, index) => ({
    ...entry,
    sizeFrom: entry.status === 'added' ? null : fromSizes[index],
    sizeTo: entry.status === 'deleted' ? null : toSizes[index]
  }))
}

// 取两个版本之间单个文件的补丁文本（IntelliJ 式点击文件看具体变动）
async function diffRangeFile(
  _: IpcMainInvokeEvent,
  dir: string,
  fromRef: string,
  toRef: string,
  filePath: string
): Promise<string> {
  const from = fromRef?.trim() || GIT_EMPTY_TREE
  const to = toRef?.trim()
  if (!to || !filePath) {
    throw new Error('toRef and filePath are required')
  }
  const result = await runGit(dir, ['diff', from, to, '--', filePath], { allowFailure: true })
  if (result.code !== 0) {
    throw new Error(trimTrailingNewline(result.stderr) || 'git diff failed')
  }
  return trimTrailingNewline(result.stdout)
}

// 取某个版本中单个文件的完整内容（side-by-side 对比用）；文件在该版本不存在返回 null
async function getFileAtRef(_: IpcMainInvokeEvent, dir: string, ref: string, filePath: string): Promise<string | null> {
  if (!ref || !filePath) {
    throw new Error('ref and filePath are required')
  }
  const normalized = filePath.replace(/\\/g, '/')
  const result = await runGit(dir, ['show', `${ref}:${normalized}`], { allowFailure: true })
  if (result.code !== 0) {
    return null
  }
  return result.stdout
}

// 从指定版本恢复单个文件到工作区；若该文件当前有未提交改动，先自动备份一份副本
async function restoreFile(
  _: IpcMainInvokeEvent,
  dir: string,
  ref: string,
  filePath: string
): Promise<GitRestoreFileResult> {
  if (!ref || !filePath) {
    throw new Error('ref and filePath are required')
  }

  let backupPath: string | null = null
  const statusResult = await runGit(dir, ['status', '--porcelain', '--', filePath], { allowFailure: true })
  const isDirty = statusResult.code === 0 && Boolean(trimTrailingNewline(statusResult.stdout))
  const absolutePath = path.join(dir, filePath)
  if (isDirty && fs.existsSync(absolutePath)) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    backupPath = `${absolutePath}.bak-${stamp}`
    try {
      await fs.promises.copyFile(absolutePath, backupPath)
    } catch {
      backupPath = null
    }
  }

  await runGit(dir, ['checkout', ref, '--', filePath])
  return { ok: true, backupPath }
}

// 安全回滚：为指定提交生成一个反向提交（不改写历史）。合并提交需指定 mainline=1。
async function revertCommit(_: IpcMainInvokeEvent, dir: string, commitOid: string): Promise<string> {
  if (!commitOid) {
    throw new Error('commitOid is required')
  }
  // 先判断是否为合并提交（有多个父）以决定是否需要 -m 1
  const parentsResult = await runGit(dir, ['rev-list', '--parents', '-n', '1', commitOid], { allowFailure: true })
  const parentCount = trimTrailingNewline(parentsResult.stdout).split(' ').filter(Boolean).length - 1
  const args = ['revert', '--no-edit']
  if (parentCount > 1) {
    args.push('-m', '1')
  }
  args.push(commitOid)
  const result = await runGit(dir, args, { env: await resolveCommitIdentityEnv(dir) })
  return combinedOutput(result)
}

// 强制回退：reset --hard 到指定提交，但回退前自动创建备份分支 backup/<shortSha>-<n>，确保历史不会真正丢失。
async function resetToCommit(_: IpcMainInvokeEvent, dir: string, commitOid: string): Promise<GitResetResult> {
  if (!commitOid) {
    throw new Error('commitOid is required')
  }

  // 生成一个尚未占用的备份分支名，指向当前 HEAD
  const shortResult = await runGit(dir, ['rev-parse', '--short', 'HEAD'], { allowFailure: true })
  const shortSha = trimTrailingNewline(shortResult.stdout) || 'head'
  const existingResult = await runGit(dir, ['branch', '--list', `backup/${shortSha}*`], { allowFailure: true })
  const existingCount = trimTrailingNewline(existingResult.stdout).split('\n').filter(Boolean).length
  const backupBranch = `backup/${shortSha}-${existingCount + 1}`

  let backupCreated = false
  const branchResult = await runGit(dir, ['branch', backupBranch, 'HEAD'], { allowFailure: true })
  backupCreated = branchResult.code === 0

  await runGit(dir, ['reset', '--hard', commitOid])
  return { ok: true, backupBranch: backupCreated ? backupBranch : null }
}

export const GitService = {
  init,
  addAll,
  commit,
  log,
  status,
  checkout,
  getRepoInfo,
  statusDetailed,
  listBranches,
  diff,
  stage,
  unstage,
  discard,
  fetch,
  pull,
  push,
  addRemote,
  setRemoteUrl,
  removeRemote,
  createBranch,
  deleteBranch,
  showCommit,
  graphLog,
  revertCommit,
  resetToCommit,
  diffRange,
  diffRangeFile,
  getFileAtRef,
  restoreFile
}
