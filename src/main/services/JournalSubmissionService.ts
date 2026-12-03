import { exec } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { loggerService } from '@logger'
import { isWin } from '@main/constant'
import { makeSureDirExists } from '@main/utils'
import { isUserInChina } from '@main/utils/ipService'
import { getBinaryPath, runInstallScript } from '@main/utils/process'
import { buildPwshCmdShimArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'
import { HOME_EASYIDEA_DIR } from '@shared/config/constant'
import type { MCPServer } from '@types'
import { app, session } from 'electron'

import mcpService from './MCPService'

const execAsync = promisify(exec)
const logger = loggerService.withContext('JournalSubmissionService')

export const JOURNAL_SUBMISSION_DEBUG_PORT = 9333
export const JOURNAL_SUBMISSION_DEBUG_HOST = '127.0.0.1'
export const JOURNAL_SUBMISSION_BROWSER_URL = `http://${JOURNAL_SUBMISSION_DEBUG_HOST}:${JOURNAL_SUBMISSION_DEBUG_PORT}`
export const JOURNAL_SUBMISSION_MCP_VERSION = '0.20.1'
const JOURNAL_SUBMISSION_MCP_EXECUTABLE = 'chrome-devtools-mcp'
const JOURNAL_SUBMISSION_MCP_PACKAGE = `${JOURNAL_SUBMISSION_MCP_EXECUTABLE}@${JOURNAL_SUBMISSION_MCP_VERSION}`

interface ResolvedSubmissionCommand {
  command: string
  args: string[]
  env?: Record<string, string>
  source: 'bundled-node-script' | 'installed-executable' | 'installed-shim'
}

interface SubmissionInstallMarker {
  packageSpec: string
  version: string
  installedAt: string
  registryUrl: string
}

export interface JournalSubmissionRuntimeInfo {
  sessionId: string
  projectId: string
  browserPartition: string
  userDataDir: string
  mcpServerId: string
  mcpServer: MCPServer
  bootstrapUrl: string
  debugPort: number
  debugHost: string
}

class JournalSubmissionService {
  private readonly runtimeBySessionId = new Map<string, JournalSubmissionRuntimeInfo>()

  private activeAutomationSessionId: string | null = null

  private preparedSubmissionCommand: ResolvedSubmissionCommand | null = null

  private preparingSubmissionCommandPromise: Promise<ResolvedSubmissionCommand> | null = null

  public getBrowserPartition(projectId: string): string {
    return `persist:journal-submit:${projectId}`
  }

  public buildBootstrapUrl(sessionId: string): string {
    const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>EasyIdea Submit ${sessionId}</title>
    <style>
      :root {
        color-scheme: light;
        --page-background:
          radial-gradient(circle at 16% 18%, rgba(59, 130, 246, 0.14), transparent 28%),
          linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%);
        --page-text: #0f172a;
        --status-text: #475569;
        --body-text: #334155;
        --panel-background:
          linear-gradient(135deg, rgba(255, 255, 255, 0.94), rgba(248, 250, 252, 0.98));
        --panel-border: rgba(15, 23, 42, 0.08);
        --panel-shadow: 0 24px 60px rgba(15, 23, 42, 0.12);
        --meta-background: rgba(99, 102, 241, 0.08);
        --meta-border: rgba(99, 102, 241, 0.12);
        --meta-color: #4338ca;
        --spinner-ring: rgba(59, 130, 246, 0.18);
        --spinner-top: #2563eb;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          color-scheme: dark;
          --page-background:
            radial-gradient(circle at 18% 18%, rgba(59, 130, 246, 0.16), transparent 30%),
            radial-gradient(circle at 82% 12%, rgba(236, 72, 153, 0.1), transparent 24%),
            linear-gradient(180deg, #071018 0%, #0b1320 46%, #111827 100%);
          --page-text: #f8fafc;
          --status-text: #cbd5e1;
          --body-text: #cbd5e1;
          --panel-background:
            linear-gradient(135deg, rgba(10, 16, 27, 0.94), rgba(17, 24, 39, 0.98));
          --panel-border: rgba(148, 163, 184, 0.18);
          --panel-shadow:
            0 28px 70px rgba(2, 6, 23, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.04);
          --meta-background: rgba(129, 140, 248, 0.16);
          --meta-border: rgba(129, 140, 248, 0.22);
          --meta-color: #c7d2fe;
          --spinner-ring: rgba(96, 165, 250, 0.18);
          --spinner-top: #60a5fa;
        }
      }
      html[data-host-theme='light'],
      body[data-host-theme='light'] {
        color-scheme: light;
        --page-background:
          radial-gradient(circle at 16% 18%, rgba(59, 130, 246, 0.14), transparent 28%),
          linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%);
        --page-text: #0f172a;
        --status-text: #475569;
        --body-text: #334155;
        --panel-background:
          linear-gradient(135deg, rgba(255, 255, 255, 0.94), rgba(248, 250, 252, 0.98));
        --panel-border: rgba(15, 23, 42, 0.08);
        --panel-shadow: 0 24px 60px rgba(15, 23, 42, 0.12);
        --meta-background: rgba(99, 102, 241, 0.08);
        --meta-border: rgba(99, 102, 241, 0.12);
        --meta-color: #4338ca;
        --spinner-ring: rgba(59, 130, 246, 0.18);
        --spinner-top: #2563eb;
      }
      html[data-host-theme='dark'],
      body[data-host-theme='dark'] {
        color-scheme: dark;
        --page-background:
          radial-gradient(circle at 18% 18%, rgba(59, 130, 246, 0.16), transparent 30%),
          radial-gradient(circle at 82% 12%, rgba(236, 72, 153, 0.1), transparent 24%),
          linear-gradient(180deg, #071018 0%, #0b1320 46%, #111827 100%);
        --page-text: #f8fafc;
        --status-text: #cbd5e1;
        --body-text: #cbd5e1;
        --panel-background:
          linear-gradient(135deg, rgba(10, 16, 27, 0.94), rgba(17, 24, 39, 0.98));
        --panel-border: rgba(148, 163, 184, 0.18);
        --panel-shadow:
          0 28px 70px rgba(2, 6, 23, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.04);
        --meta-background: rgba(129, 140, 248, 0.16);
        --meta-border: rgba(129, 140, 248, 0.22);
        --meta-color: #c7d2fe;
        --spinner-ring: rgba(96, 165, 250, 0.18);
        --spinner-top: #60a5fa;
      }
      html,
      body {
        margin: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
      }
      body {
        background: var(--page-background);
        color: var(--page-text);
        font-family: "SF Pro Display", "PingFang SC", "Microsoft YaHei", sans-serif;
      }
      main {
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        padding: 32px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .panel {
        box-sizing: border-box;
        width: min(720px, 100%);
        padding: 40px 42px;
        border-radius: 24px;
        background: var(--panel-background);
        border: 1px solid var(--panel-border);
        box-shadow: var(--panel-shadow);
        backdrop-filter: blur(18px);
      }
      .meta {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 18px;
        padding: 6px 12px;
        border-radius: 999px;
        background: var(--meta-background);
        border: 1px solid var(--meta-border);
        color: var(--meta-color);
        font-size: 13px;
        font-weight: 600;
      }
      .status {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 18px;
        color: var(--status-text);
        font-size: 14px;
      }
      .spinner {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 2px solid var(--spinner-ring);
        border-top-color: var(--spinner-top);
        animation: spin 0.9s linear infinite;
      }
      h1 {
        margin: 0;
        font-size: 30px;
        line-height: 1.35;
      }
      p {
        margin: 14px 0 0;
        line-height: 1.75;
        color: var(--body-text);
      }
      @media (max-width: 640px) {
        main {
          padding: 20px;
        }
        .panel {
          padding: 28px 24px;
          border-radius: 20px;
        }
        h1 {
          font-size: 24px;
        }
      }
      @keyframes spin {
        from {
          transform: rotate(0deg);
        }
        to {
          transform: rotate(360deg);
        }
      }
    </style>
  </head>
  <body>
    <main>
      <section class="panel">
        <div class="meta">EasyIdea 投稿待命页</div>
        <div class="status">
          <span class="spinner"></span>
          <span>正在准备投稿浏览器</span>
          <span id="elapsed">0 秒</span>
        </div>
        <h1>正在连接 AI 投稿会话并准备进入期刊官网</h1>
        <p>准备完成后，AI 会先联网搜索官网与投稿入口，再自动接管浏览器继续执行投稿流程。</p>
      </section>
      <script>
        const startedAt = Date.now()
        const target = document.getElementById('elapsed')
        window.setInterval(() => {
          const totalSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
          const minutes = Math.floor(totalSeconds / 60)
          const seconds = totalSeconds % 60
          target.textContent = minutes > 0 ? minutes + ' 分 ' + seconds + ' 秒' : seconds + ' 秒'
        }, 1000)
      </script>
    </main>
  </body>
</html>`
    return `data:text/html;charset=UTF-8,${encodeURIComponent(html)}`
  }

  public prepareSession(payload: { projectId: string; sessionId: string }): JournalSubmissionRuntimeInfo {
    const { projectId, sessionId } = payload
    const cached = this.runtimeBySessionId.get(sessionId)
    if (cached) {
      return cached
    }

    const browserPartition = this.getBrowserPartition(projectId)
    session.fromPartition(browserPartition)

    const userDataDir = path.join(app.getPath('userData'), 'journal-submit', projectId)
    const mcpServerId = `journal-submit:${sessionId}`
    const runtimeInfo: JournalSubmissionRuntimeInfo = {
      sessionId,
      projectId,
      browserPartition,
      userDataDir,
      mcpServerId,
      bootstrapUrl: this.buildBootstrapUrl(sessionId),
      debugPort: JOURNAL_SUBMISSION_DEBUG_PORT,
      debugHost: JOURNAL_SUBMISSION_DEBUG_HOST,
      mcpServer: {
        id: mcpServerId,
        name: mcpServerId,
        type: 'stdio',
        command: JOURNAL_SUBMISSION_MCP_EXECUTABLE,
        args: ['--browserUrl', JOURNAL_SUBMISSION_BROWSER_URL, '--experimental-include-all-pages'],
        provider: 'EasyIdea',
        isActive: true,
        isTrusted: true,
        installSource: 'manual',
        timeout: 120,
        longRunning: true,
        description: 'Runtime journal submission automation server',
        reference: 'https://github.com/ChromeDevTools/chrome-devtools-mcp'
      }
    }

    this.runtimeBySessionId.set(sessionId, runtimeInfo)
    logger.info('Prepared journal submission runtime', {
      sessionId,
      projectId,
      browserPartition,
      mcpServerId
    })
    return runtimeInfo
  }

  public getSessionRuntime(payload: { projectId: string; sessionId: string }): JournalSubmissionRuntimeInfo {
    return this.prepareSession(payload)
  }

  public async startAutomation(payload: { projectId: string; sessionId: string }) {
    const runtimeInfo = this.prepareSession(payload)
    if (this.activeAutomationSessionId && this.activeAutomationSessionId !== runtimeInfo.sessionId) {
      throw new Error('已有其他 AI 投稿会话正在运行，请先停止当前会话。')
    }

    this.activeAutomationSessionId = runtimeInfo.sessionId
    logger.info('Started journal submission automation in embedded browser mode', {
      sessionId: runtimeInfo.sessionId,
      projectId: runtimeInfo.projectId,
      browserPartition: runtimeInfo.browserPartition
    })
    return runtimeInfo
  }

  public async flushSessionStorage(payload: { projectId: string; sessionId: string }) {
    const runtimeInfo = this.prepareSession(payload)
    const targetSession = session.fromPartition(runtimeInfo.browserPartition)

    try {
      targetSession.flushStorageData()
      await targetSession.cookies.flushStore()

      logger.debug('Flushed journal submission browser storage', {
        sessionId: runtimeInfo.sessionId,
        projectId: runtimeInfo.projectId,
        browserPartition: runtimeInfo.browserPartition
      })
    } catch (error) {
      logger.warn('Failed to flush journal submission browser storage', error as Error, {
        sessionId: runtimeInfo.sessionId,
        projectId: runtimeInfo.projectId,
        browserPartition: runtimeInfo.browserPartition
      })
    }

    return { success: true, sessionId: runtimeInfo.sessionId, browserPartition: runtimeInfo.browserPartition }
  }

  public async flushAllSessionStorage() {
    const browserPartitions = new Set(
      Array.from(this.runtimeBySessionId.values()).map((runtime) => runtime.browserPartition)
    )
    for (const browserPartition of browserPartitions) {
      const targetSession = session.fromPartition(browserPartition)
      try {
        targetSession.flushStorageData()
        await targetSession.cookies.flushStore()
      } catch (error) {
        logger.warn('Failed to flush journal submission browser storage during shutdown', error as Error, {
          browserPartition
        })
      }
    }
  }
  public async stopAutomation(payload: { projectId: string; sessionId: string }) {
    const runtimeInfo = this.prepareSession(payload)
    try {
      await mcpService.stopServer(runtimeInfo.mcpServer)
    } finally {
      if (this.activeAutomationSessionId === runtimeInfo.sessionId) {
        this.activeAutomationSessionId = null
      }
    }

    await this.flushSessionStorage(payload)

    logger.info('Stopped journal submission automation', {
      sessionId: runtimeInfo.sessionId,
      projectId: runtimeInfo.projectId
    })
    return { success: true, sessionId: runtimeInfo.sessionId }
  }

  public async cleanup() {
    const runtimes = Array.from(this.runtimeBySessionId.values())
    for (const runtimeInfo of runtimes) {
      try {
        await mcpService.stopServer(runtimeInfo.mcpServer)
      } catch (error) {
        logger.warn('Failed to stop journal submission MCP server during cleanup', error as Error, {
          sessionId: runtimeInfo.sessionId
        })
      }
    }
    this.activeAutomationSessionId = null
  }

  public async ensureRuntimeServerCommand(runtimeInfo: JournalSubmissionRuntimeInfo): Promise<void> {
    const resolved = await this.ensureSubmissionCommandPrepared()
    runtimeInfo.mcpServer.command = resolved.command
    runtimeInfo.mcpServer.args = [
      ...resolved.args,
      '--browserUrl',
      JOURNAL_SUBMISSION_BROWSER_URL,
      '--experimental-include-all-pages'
    ]
    runtimeInfo.mcpServer.env = resolved.env
  }

  private async ensureSubmissionCommandPrepared(): Promise<ResolvedSubmissionCommand> {
    const bundledCommand = this.resolveBundledSubmissionCommand()
    if (bundledCommand) {
      this.preparedSubmissionCommand = bundledCommand
      return bundledCommand
    }

    const cachedCommand = this.resolveInstalledSubmissionCommand()
    if (cachedCommand && this.isSubmissionInstallMarkerCurrent()) {
      this.preparedSubmissionCommand = cachedCommand
      return cachedCommand
    }

    if (this.preparedSubmissionCommand) {
      return this.preparedSubmissionCommand
    }

    if (app.isPackaged) {
      throw new Error('投稿引擎准备失败：当前安装包缺少内置 chrome-devtools-mcp，请重新安装或升级 EasyIdea。')
    }

    if (this.preparingSubmissionCommandPromise) {
      return this.preparingSubmissionCommandPromise
    }

    this.preparingSubmissionCommandPromise = this.prepareSubmissionCommandInternal()

    try {
      const prepared = await this.preparingSubmissionCommandPromise
      this.preparedSubmissionCommand = prepared
      return prepared
    } finally {
      this.preparingSubmissionCommandPromise = null
    }
  }

  private async prepareSubmissionCommandInternal(): Promise<ResolvedSubmissionCommand> {
    const bundledCommand = this.resolveBundledSubmissionCommand()
    if (bundledCommand) {
      return bundledCommand
    }

    const bunPath = await this.ensureBunReady()
    const existingCommand = this.resolveInstalledSubmissionCommand()

    if (existingCommand && this.isSubmissionInstallMarkerCurrent()) {
      return existingCommand
    }

    await this.installSubmissionPackageWithBun(bunPath)

    const installedCommand = this.resolveInstalledSubmissionCommand()
    if (!installedCommand) {
      throw new Error('投稿引擎准备失败：已完成自动安装，但没有找到 chrome-devtools-mcp 可执行文件。')
    }

    return installedCommand
  }

  private async resolveAvailableBunPath(): Promise<string | null> {
    const easyIdeaBunPath = await getBinaryPath('bun')
    const officialBunPath = path.join(os.homedir(), '.bun', 'bin', isWin ? 'bun.exe' : 'bun')

    for (const candidate of [easyIdeaBunPath, officialBunPath]) {
      if (candidate && fs.existsSync(candidate)) {
        return candidate
      }
    }

    return null
  }

  private async ensureBunReady(): Promise<string> {
    const existingBunPath = await this.resolveAvailableBunPath()
    if (existingBunPath) {
      return existingBunPath
    }

    logger.info('Bundled bun runtime not found, installing automatically for journal submission')

    let installError: unknown = null
    try {
      await runInstallScript('install-bun.js')
    } catch (error) {
      installError = error
      logger.error('Failed to install bun runtime for journal submission', error as Error)
    }

    const installedBunPath = await this.resolveAvailableBunPath()
    if (installedBunPath) {
      return installedBunPath
    }

    if (installError) {
      throw new Error('投稿引擎准备失败：EasyIdea 无法自动准备 bun 运行时，请检查网络后重试。')
    }

    throw new Error('投稿引擎准备失败：bun 运行时安装未完成，请稍后重试。')
  }

  private async installSubmissionPackageWithBun(bunPath: string): Promise<void> {
    const bunInstallRoot = path.join(os.homedir(), HOME_EASYIDEA_DIR)
    const registryUrls = await this.getSubmissionRegistryCandidates()
    let lastError: unknown = null

    for (const registryUrl of registryUrls) {
      try {
        logger.info('Installing journal submission MCP package with bun', {
          packageSpec: JOURNAL_SUBMISSION_MCP_PACKAGE,
          registryUrl
        })

        await execAsync(`"${bunPath}" install -g ${JOURNAL_SUBMISSION_MCP_PACKAGE}`, {
          env: {
            ...process.env,
            BUN_INSTALL: bunInstallRoot,
            NPM_CONFIG_REGISTRY: registryUrl
          },
          timeout: 180000,
          maxBuffer: 10 * 1024 * 1024,
          windowsHide: true
        })

        this.writeSubmissionInstallMarker({
          packageSpec: JOURNAL_SUBMISSION_MCP_PACKAGE,
          version: JOURNAL_SUBMISSION_MCP_VERSION,
          installedAt: new Date().toISOString(),
          registryUrl
        })

        logger.info('Installed journal submission MCP package successfully', {
          packageSpec: JOURNAL_SUBMISSION_MCP_PACKAGE,
          registryUrl
        })
        return
      } catch (error) {
        lastError = error
        logger.warn('Failed to install journal submission MCP package from registry', error as Error, {
          registryUrl,
          packageSpec: JOURNAL_SUBMISSION_MCP_PACKAGE
        })
      }
    }

    const reason = lastError instanceof Error ? lastError.message : String(lastError || 'unknown error')
    throw new Error(`投稿引擎准备失败：自动下载 chrome-devtools-mcp 失败，请检查网络连接后重试。\n${reason}`)
  }

  private async getSubmissionRegistryCandidates(): Promise<string[]> {
    const candidates: string[] = []

    try {
      const inChina = await isUserInChina()
      candidates.push(inChina ? 'https://registry.npmmirror.com' : 'https://registry.npmjs.org')
    } catch (error) {
      logger.warn(
        'Failed to detect user region for journal submission registry, falling back to China mirror first',
        error as Error
      )
      candidates.push('https://registry.npmmirror.com')
    }

    candidates.push('https://registry.npmmirror.com', 'https://registry.npmjs.org')
    return Array.from(new Set(candidates))
  }

  private resolveBundledSubmissionCommand(): ResolvedSubmissionCommand | null {
    const scriptRelativePath = path.join(
      'node_modules',
      JOURNAL_SUBMISSION_MCP_EXECUTABLE,
      'build',
      'src',
      'bin',
      'chrome-devtools-mcp.js'
    )
    const candidates = [
      path.join(app.getAppPath(), scriptRelativePath),
      path.join(process.cwd(), scriptRelativePath),
      path.join(path.dirname(app.getAppPath()), 'app.asar.unpacked', scriptRelativePath)
    ]

    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) {
        continue
      }

      return {
        command: process.execPath,
        args: [candidate],
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1'
        },
        source: 'bundled-node-script'
      }
    }

    return null
  }

  private resolveInstalledSubmissionCommand(): ResolvedSubmissionCommand | null {
    const binDir = path.join(os.homedir(), HOME_EASYIDEA_DIR, 'bin')
    const baseName = JOURNAL_SUBMISSION_MCP_EXECUTABLE

    const candidates = isWin
      ? [
          path.join(binDir, `${baseName}.exe`),
          path.join(binDir, `${baseName}.cmd`),
          path.join(binDir, `${baseName}.bat`),
          path.join(binDir, baseName)
        ]
      : [path.join(binDir, baseName)]

    for (const candidate of candidates) {
      if (!fs.existsSync(candidate)) {
        continue
      }

      const extension = path.extname(candidate).toLowerCase()
      if (isWin && extension !== '.exe') {
        return {
          command: resolveWindowsPwshExecutable(),
          args: buildPwshCmdShimArgs(candidate, []),
          source: 'installed-shim'
        }
      }

      return {
        command: candidate,
        args: [],
        source: 'installed-executable'
      }
    }

    return null
  }

  private getSubmissionInstallMarkerPath(): string {
    return path.join(os.homedir(), HOME_EASYIDEA_DIR, 'mcp', 'journal-submit', 'chrome-devtools-mcp.json')
  }

  private isSubmissionInstallMarkerCurrent(): boolean {
    try {
      const markerPath = this.getSubmissionInstallMarkerPath()
      if (!fs.existsSync(markerPath)) {
        return false
      }

      const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as SubmissionInstallMarker
      return marker.packageSpec === JOURNAL_SUBMISSION_MCP_PACKAGE && marker.version === JOURNAL_SUBMISSION_MCP_VERSION
    } catch (error) {
      logger.warn('Failed to read journal submission MCP install marker', error as Error)
      return false
    }
  }

  private writeSubmissionInstallMarker(marker: SubmissionInstallMarker): void {
    const markerPath = this.getSubmissionInstallMarkerPath()
    makeSureDirExists(path.dirname(markerPath))
    fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2), 'utf8')
  }
}

export const journalSubmissionService = new JournalSubmissionService()
