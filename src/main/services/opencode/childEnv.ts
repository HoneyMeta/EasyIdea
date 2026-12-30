import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { applyGitEmailFallback, getGitIdentityAccount } from '@main/utils/gitIdentity'
import { resolveManagedGitRoot } from '@main/utils/managedGit'
import { applyPythonBytecodeCache, getBundledPythonPackagesDir } from '@main/utils/pythonPackages'
import { getRipgrepDir } from '@main/utils/ripgrep'
import { app } from 'electron'

let cachedRipgrepDir: string | null | undefined
let cachedGitDir: string | null | undefined

/**
 * EasyIdea 不内置 git 二进制，GitService 用 autoDiscoverGit()（环境变量 → 设置 →
 * PATH/常见安装目录）找用户已装的 git 并按绝对路径调用。但 OpenCode 会话里 AI 的
 * bash 是裸调 `git`，若 git 装在常见目录却不在 PATH（或仅配置在 EasyIdea 设置里），
 * 就会 spawn git ENOENT。这里把已发现的 git 目录并入子进程 PATH，让两边一致。
 * 用户完全没装 git 时保持原样（AI 会得到 ENOENT 并如实汇报）。
 */
function resolveDiscoveredGitDir(): string | null {
  if (cachedGitDir !== undefined) {
    return cachedGitDir ?? null
  }

  cachedGitDir = null
  try {
    const candidates: string[] = []
    const envOverride = process.env.EASYIDEA_GIT_PATH
    if (envOverride) {
      candidates.push(envOverride)
    }
    if (process.platform === 'win32') {
      const roots = [
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git'),
        ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Programs', 'Git')] : [])
      ]
      for (const root of roots) {
        candidates.push(path.join(root, 'cmd', 'git.exe'))
      }
    } else {
      // 刻意不含 /usr/bin/git：macOS 未装 CLT 时它是会报错的占位 stub，
      // 留给内置 git 兜底；真装了 CLT 的机器 PATH 天然继承，无需在此显式发现
      candidates.push('/opt/homebrew/bin/git', '/usr/local/bin/git')
    }
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) {
        cachedGitDir = path.dirname(candidate)
        break
      }
    }
  } catch {
    // git 发现失败不阻塞 OpenCode 启动
  }

  return cachedGitDir ?? null
}

/**
 * OpenCode (1.17.x) resolves ripgrep at instance boot via: system `rg(.exe)` on
 * PATH -> `<state>/opencode/bin/rg` -> **download from GitHub**. On networks where
 * GitHub is slow/blocked the download hangs and the agent loop never starts
 * (verified). EasyIdea ships the ripgrep release binary as an extra resource
 * (`<resources>/ripgrep/rg[.exe]`, a real file outside app.asar); expose it on the
 * session child PATH so OpenCode uses it and skips the download.
 */
function resolveBundledRipgrepDir(): string | null {
  if (cachedRipgrepDir !== undefined) {
    return cachedRipgrepDir ?? null
  }

  try {
    cachedRipgrepDir = getRipgrepDir()
  } catch {
    // No ripgrep found — leave OpenCode's own resolution (system PATH / managed download) in place.
    cachedRipgrepDir = null
  }

  return cachedRipgrepDir ?? null
}

export function prependPath(env: NodeJS.ProcessEnv, dir: string): void {
  const sep = process.platform === 'win32' ? ';' : ':'
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') || 'PATH'
  const current = env[key] || ''
  if (current.split(sep).some((entry) => entry && path.resolve(entry) === path.resolve(dir))) {
    return
  }
  env[key] = current ? `${dir}${sep}${current}` : dir
}

const CHINA_NPM_REGISTRY = 'https://registry.npmmirror.com'
let npmRegistryCountry: string | undefined
let npmRegistryCountryProbe: Promise<void> | undefined

function primeNpmRegistryCountry(): void {
  if (npmRegistryCountryProbe) {
    return
  }
  npmRegistryCountryProbe = import('@main/utils/ipService')
    .then(({ getIpCountry }) => getIpCountry())
    .then((country) => {
      npmRegistryCountry = country
    })
    .catch(() => {})
}

function hasUserNpmRegistry(env: NodeJS.ProcessEnv, homeDir: string): boolean {
  if (env.npm_config_registry || env.NPM_CONFIG_REGISTRY) {
    return true
  }
  try {
    return /^\s*registry\s*=/m.test(fs.readFileSync(path.join(homeDir, '.npmrc'), 'utf8'))
  } catch {
    return false
  }
}

/**
 * OpenCode installs `@opencode-ai/plugin` into every config dir it loads (its global config dir,
 * `~/.opencode` — where the OpenCode CLI installer lives — and project `.opencode` dirs), and plugin
 * init waits for those installs whenever a plugin is configured (EasyIdea always configures
 * opencode-mem). Against registry.npmjs.org from a China network that stalls the first AI turn for
 * minutes. Use the npmmirror registry for China (an unknown
 * country counts as China, like getIpCountry's own fallback) unless the user configured a registry,
 * and cap retries so an unreachable registry fails fast instead of hanging the session.
 */
export function applyOpenCodeNpmDefaults(
  env: NodeJS.ProcessEnv,
  country: string | undefined = npmRegistryCountry,
  homeDir: string = os.homedir()
): void {
  if (!hasUserNpmRegistry(env, homeDir) && (!country || country.toLowerCase() === 'cn')) {
    env.npm_config_registry = CHINA_NPM_REGISTRY
  }
  env.npm_config_fetch_retries = env.npm_config_fetch_retries || env.NPM_CONFIG_FETCH_RETRIES || '1'
  env.npm_config_fetch_retry_maxtimeout =
    env.npm_config_fetch_retry_maxtimeout || env.NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT || '15000'
}

function ensureLoopbackNoProxy(env: NodeJS.ProcessEnv): void {
  // The OpenCode sidecar is always reached over loopback; never route it through a
  // proxy (mirrors packages/desktop/src/main/sidecar.ts ensureLoopbackNoProxy).
  const loopback = ['127.0.0.1', 'localhost', '::1']
  for (const key of ['NO_PROXY', 'no_proxy']) {
    const items = (env[key] || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean)
    for (const host of loopback) {
      if (!items.some((v) => v.toLowerCase() === host)) {
        items.push(host)
      }
    }
    env[key] = items.join(',')
  }
}

/**
 * AI 用得到的命令行工具目录：内置 ripgrep、git（用户已装优先，托管 git 兜底）、~/.easyidea/bin
 * （托管 bun/uv）。OpenCode 会话和编程模块终端（AI 的 terminal_exec 在那里执行）共用。
 */
export function applyBundledToolPaths(env: NodeJS.ProcessEnv): void {
  const ripgrepDir = resolveBundledRipgrepDir()
  if (ripgrepDir) {
    prependPath(env, ripgrepDir)
  }

  // git 优先级：用户已装（PATH 天然继承 / 常见安装目录）→ 托管 git（按需自动下载）兜底
  const gitDir = resolveDiscoveredGitDir()
  if (gitDir) {
    prependPath(env, gitDir)
  } else {
    const managedGitRoot = resolveManagedGitRoot()
    if (managedGitRoot) {
      if (process.platform === 'win32') {
        prependPath(env, path.join(managedGitRoot, 'cmd'))
      } else {
        prependPath(env, path.join(managedGitRoot, 'bin'))
        // 便携 git 在非安装前缀下运行需要显式指到自带的子命令/模板目录
        env.GIT_EXEC_PATH = env.GIT_EXEC_PATH || path.join(managedGitRoot, 'libexec', 'git-core')
        const templateDir = path.join(managedGitRoot, 'share', 'git-core', 'templates')
        if (fs.existsSync(templateDir)) {
          env.GIT_TEMPLATE_DIR = env.GIT_TEMPLATE_DIR || templateDir
        }
      }
    }
  }

  // 没配 user.email 的环境里 AI 跑 `git commit` 会报 "Author identity unknown"；
  // EMAIL 只在 git 配置里没有邮箱时才生效，不会覆盖用户自己的身份
  applyGitEmailFallback(env, getGitIdentityAccount())

  // EasyIdea 托管的 bun/uv 装在 ~/.easyidea/bin（MCP stdio 服务就是用这里的 bun 跑的），
  // 一并暴露给会话，AI 可用 bun 跑 JS 脚本、uv 管 python 包
  try {
    const easyideaBinDir = path.join(os.homedir(), '.easyidea', 'bin')
    if (fs.existsSync(easyideaBinDir)) {
      prependPath(env, easyideaBinDir)
    }
  } catch {
    // homedir 解析失败时忽略
  }
}

export function buildOpenCodeChildEnv(extraEnv: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv
  }

  applyBundledToolPaths(env)

  // 内置 python-packages（当前含 lxml）暴露给会话里的 python
  const pythonPackagesDir = getBundledPythonPackagesDir()
  if (pythonPackagesDir) {
    const sep = process.platform === 'win32' ? ';' : ':'
    env.PYTHONPATH = env.PYTHONPATH ? `${pythonPackagesDir}${sep}${env.PYTHONPATH}` : pythonPackagesDir
  }
  // On Chinese Windows a piped Python writes GBK, which the AI's shell output (read as UTF-8) garbles.
  // Only the standard streams: open() keeps the system encoding, so the user's scripts behave as usual
  env.PYTHONIOENCODING = env.PYTHONIOENCODING || 'utf-8'
  // Python's bytecode of those packages (and of the bundled interpreter) goes to userData, not into the app
  applyPythonBytecodeCache(env, app.getPath('userData'))

  const proxy =
    env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy || ''
  const noProxy = env.NO_PROXY || env.no_proxy || ''

  if (proxy) {
    env.NODE_USE_ENV_PROXY = env.NODE_USE_ENV_PROXY || '1'
    env.npm_config_https_proxy = env.npm_config_https_proxy || env.HTTPS_PROXY || env.https_proxy || proxy
    env.npm_config_proxy = env.npm_config_proxy || env.HTTP_PROXY || env.http_proxy || proxy
  }

  if (noProxy) {
    env.NO_PROXY = noProxy
    env.no_proxy = noProxy
  }

  primeNpmRegistryCountry()
  applyOpenCodeNpmDefaults(env)

  ensureLoopbackNoProxy(env)

  return env
}
