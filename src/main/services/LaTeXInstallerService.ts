import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { net, shell } from 'electron'

import { configManager } from './ConfigManager'
import { buildMiKTeXRegistryQuery } from './miktexRegistryQuery'

const logger = loggerService.withContext('LaTeXInstallerService')

const CONFIG_KEY_COMPILER_PATH = 'latexPdflatexPath'
const MIKTEX_DOWNLOAD_PAGE = 'https://miktex.org/download'
const MIKTEX_WINDOWS_INSTALLER_URL = 'https://miktex.org/download/win/basic-miktex-x64.exe'
const BASICTEX_DOWNLOAD_PAGE = 'https://tug.org/mactex/morepackages.html'
const BASICTEX_MACOS_INSTALLER_URL = 'https://mirror.ctan.org/systems/mac/mactex/BasicTeX.pkg'
const MIKTEX_DOWNLOAD_TIMEOUT_MS = 120000
const WAIT_INTERVAL_MS = 5000

type LatexInstallTarget = 'miktex' | 'basictex'

export interface LatexInstallerStatus {
  platform: NodeJS.Platform
  arch: string
  supportedInstallPlatform: boolean
  installTarget: LatexInstallTarget | null
  distribution: {
    name: string
    version: string
    path: string
  } | null
  configuredCompilerPath: string | null
  detectedXelatexPath: string | null
  recommendedAction: 'ready' | 'configure_xelatex' | 'install_tex_distribution' | 'unsupported_platform'
  message: string
}

export interface LatexInstallerActionResult {
  success: boolean
  message: string
  installerPath?: string
  configuredPath?: string
  status?: LatexInstallerStatus
  manualSteps?: string[]
  manualDownloadUrl?: string
}

class LaTeXInstallerService {
  public async getStatus(): Promise<LatexInstallerStatus> {
    const configuredCompilerPath = this.getConfiguredCompilerPath()
    const detectedXelatexPath = await this.autoDiscoverXeLaTeX()
    const distribution = await this.detectDistribution(detectedXelatexPath || configuredCompilerPath)
    const installTarget = this.getInstallTarget()
    const installTargetName = installTarget ? this.getInstallTargetDisplayName(installTarget) : 'TeX'
    const distributionName = distribution?.name || installTargetName

    if (!this.isSupportedInstallPlatform()) {
      return {
        platform: process.platform,
        arch: process.arch,
        supportedInstallPlatform: false,
        installTarget,
        distribution,
        configuredCompilerPath,
        detectedXelatexPath,
        recommendedAction: 'unsupported_platform',
        message: 'Automatic TeX installation is only supported on Windows and macOS.'
      }
    }

    if (detectedXelatexPath && configuredCompilerPath && this.samePath(detectedXelatexPath, configuredCompilerPath)) {
      return {
        platform: process.platform,
        arch: process.arch,
        supportedInstallPlatform: true,
        installTarget,
        distribution,
        configuredCompilerPath,
        detectedXelatexPath,
        recommendedAction: 'ready',
        message: `${distributionName} and xelatex are ready to use in EasyIdea.`
      }
    }

    if (detectedXelatexPath) {
      return {
        platform: process.platform,
        arch: process.arch,
        supportedInstallPlatform: true,
        installTarget,
        distribution,
        configuredCompilerPath,
        detectedXelatexPath,
        recommendedAction: 'configure_xelatex',
        message: `${distributionName} is detectable, but EasyIdea should still switch the configured compiler to xelatex.`
      }
    }

    return {
      platform: process.platform,
      arch: process.arch,
      supportedInstallPlatform: true,
      installTarget,
      distribution,
      configuredCompilerPath,
      detectedXelatexPath,
      recommendedAction: 'install_tex_distribution',
      message: `${installTargetName} or xelatex is not ready yet. Install ${installTargetName} first.`
    }
  }

  public async installTeXDistribution(): Promise<LatexInstallerActionResult> {
    const currentStatus = await this.getStatus()
    const installTarget = currentStatus.installTarget
    const installTargetName = installTarget ? this.getInstallTargetDisplayName(installTarget) : 'TeX'
    const manualDownloadUrl = this.getManualDownloadUrl()

    if (currentStatus.recommendedAction === 'unsupported_platform') {
      return {
        success: false,
        message: currentStatus.message,
        status: currentStatus,
        manualDownloadUrl
      }
    }

    const tempDir = path.join(os.tmpdir(), 'easyidea-latex-installer')
    const installerPath = path.join(tempDir, this.getInstallerFilename())

    try {
      fs.mkdirSync(tempDir, { recursive: true })

      if (this.isExistingInstallerUsable(installerPath)) {
        const openExistingError = await shell.openPath(installerPath)
        if (!openExistingError) {
          return {
            success: true,
            message:
              process.platform === 'win32'
                ? 'An existing MiKTeX installer was found locally and has been opened.'
                : 'An existing BasicTeX installer package was found locally and has been opened.',
            installerPath,
            status: await this.getStatus(),
            manualSteps: this.buildInstallManualSteps(),
            manualDownloadUrl
          }
        }
        logger.warn(
          `Failed to open existing ${installTargetName} installer, will re-download`,
          new Error(openExistingError)
        )
      }

      const abortController = new AbortController()
      const timeout = setTimeout(() => abortController.abort(), MIKTEX_DOWNLOAD_TIMEOUT_MS)

      try {
        const response = await net.fetch(this.getInstallerUrl(), { signal: abortController.signal })
        if (!response.ok) {
          throw new Error(`Failed to download ${installTargetName} installer: ${response.status}`)
        }

        const buffer = Buffer.from(await response.arrayBuffer())
        fs.writeFileSync(installerPath, buffer)
      } finally {
        clearTimeout(timeout)
      }

      const openError = await shell.openPath(installerPath)
      if (openError) {
        throw new Error(openError)
      }

      return {
        success: true,
        message:
          process.platform === 'win32'
            ? 'MiKTeX installer has been downloaded and opened. The user may still need to click through the installer.'
            : 'BasicTeX installer package has been downloaded and opened. The user may still need to finish the macOS Installer steps.',
        installerPath,
        status: await this.getStatus(),
        manualSteps: this.buildInstallManualSteps(),
        manualDownloadUrl
      }
    } catch (error) {
      logger.error(`Failed to install ${installTargetName}`, error as Error)
      const timedOut = this.isAbortError(error)
      const status = await this.getStatus()
      return {
        success: false,
        message: timedOut
          ? `Timed out while downloading the ${installTargetName} installer after ${Math.round(MIKTEX_DOWNLOAD_TIMEOUT_MS / 1000)} seconds. Please check the network and use the official ${installTargetName} link to download manually.`
          : error instanceof Error
            ? error.message
            : String(error),
        installerPath: this.isExistingInstallerUsable(installerPath) ? installerPath : undefined,
        status,
        manualSteps: timedOut
          ? [
              'Check the current network connection and retry if needed.',
              `If the download still fails, open the official ${installTargetName} page: ${manualDownloadUrl}`,
              this.isExistingInstallerUsable(installerPath)
                ? `You can also try the partially or previously downloaded installer at: ${installerPath}`
                : 'Download the installer manually and complete the setup wizard.',
              'After installation finishes, return to EasyIdea and let ResearchClaw continue xelatex detection and configuration.'
            ]
          : [
              'If automatic download fails, check the network connection.',
              `Open the official ${installTargetName} page manually: ${manualDownloadUrl}`,
              `Download and install ${installTargetName}, then return to EasyIdea to continue xelatex configuration.`
            ],
        manualDownloadUrl
      }
    }
  }

  public async installMiKTeX(): Promise<LatexInstallerActionResult> {
    return this.installTeXDistribution()
  }

  public async waitUntilReady(timeoutMs = 10 * 60 * 1000, autoConfigure = true): Promise<LatexInstallerActionResult> {
    const deadline = Date.now() + Math.max(timeoutMs, WAIT_INTERVAL_MS)

    while (Date.now() < deadline) {
      const detectedXelatexPath = await this.autoDiscoverXeLaTeX()
      if (detectedXelatexPath) {
        if (autoConfigure) {
          return this.configureXeLaTeX(detectedXelatexPath)
        }

        return {
          success: true,
          message: 'xelatex is now detectable.',
          configuredPath: detectedXelatexPath,
          status: await this.getStatus()
        }
      }

      await new Promise((resolve) => setTimeout(resolve, WAIT_INTERVAL_MS))
    }

    return {
      success: false,
      message: 'Timed out while waiting for xelatex to become available.',
      status: await this.getStatus()
    }
  }

  public async configureXeLaTeX(preferredPath?: string): Promise<LatexInstallerActionResult> {
    const candidatePath = preferredPath?.trim() || (await this.autoDiscoverXeLaTeX())
    const installTargetName = this.getInstallTargetDisplayName()
    if (!candidatePath) {
      return {
        success: false,
        message: `Unable to locate xelatex. Finish ${installTargetName} installation first, then retry configuration.`,
        status: await this.getStatus()
      }
    }

    configManager.set(CONFIG_KEY_COMPILER_PATH, candidatePath)
    const distribution = await this.detectDistribution(candidatePath)
    if (distribution?.name === 'MiKTeX') {
      await this.enableMiKTeXAutoInstall(candidatePath)
    }

    return {
      success: true,
      message: 'EasyIdea has been configured to use xelatex.',
      configuredPath: candidatePath,
      status: await this.getStatus()
    }
  }

  public async openManualDownloadPage(): Promise<LatexInstallerActionResult> {
    const manualDownloadUrl = this.getManualDownloadUrl()
    await shell.openExternal(manualDownloadUrl)
    return {
      success: true,
      message: `Opened the official ${this.getInstallTargetDisplayName()} download page.`,
      status: await this.getStatus(),
      manualDownloadUrl
    }
  }

  private buildInstallManualSteps(): string[] {
    return process.platform === 'win32'
      ? [
          'Follow the MiKTeX installer wizard.',
          'Finish the installer and return to EasyIdea.',
          'Let ResearchClaw continue with xelatex detection and configuration.',
          'If EasyIdea still does not continue automatically, paste the final xelatex path back into ResearchClaw so it can write the EasyIdea TeX setting.'
        ]
      : [
          'Finish the BasicTeX installation in the opened macOS Installer.',
          'If prompted by macOS, approve the installer steps and any required permissions.',
          'Return to EasyIdea so ResearchClaw can detect and configure xelatex.',
          'If EasyIdea still does not continue automatically, paste the final xelatex path back into ResearchClaw so it can write the EasyIdea TeX setting.'
        ]
  }

  private isExistingInstallerUsable(installerPath: string): boolean {
    try {
      return fs.existsSync(installerPath) && fs.statSync(installerPath).size > 0
    } catch {
      return false
    }
  }

  private isAbortError(error: unknown): boolean {
    if (!error) {
      return false
    }

    const message = error instanceof Error ? error.message : String(error)
    return error instanceof Error
      ? error.name === 'AbortError' || /aborted|abort/i.test(message)
      : /aborted|abort/i.test(message)
  }

  private getConfiguredCompilerPath(): string | null {
    const configuredPath = configManager.get<string | null>(CONFIG_KEY_COMPILER_PATH)
    if (!configuredPath) {
      return null
    }

    try {
      return fs.existsSync(configuredPath) ? configuredPath : null
    } catch {
      return null
    }
  }

  private async autoDiscoverXeLaTeX(): Promise<string | null> {
    const configuredPath = this.getConfiguredCompilerPath()
    const candidates: string[] = []

    if (configuredPath) {
      if (path.basename(configuredPath).toLowerCase().startsWith('xelatex')) {
        candidates.push(configuredPath)
      }
      candidates.push(this.resolveSiblingExecutable(configuredPath, 'xelatex'))
    }

    if (process.platform === 'win32') {
      candidates.push(...(await this.getWindowsInstalledAppXeLaTeXCandidates()))
    }

    candidates.push(...this.getCommonXeLaTeXCandidates())

    for (const candidate of candidates) {
      if (!candidate) {
        continue
      }
      try {
        if (fs.existsSync(candidate)) {
          return candidate
        }
      } catch {
        // Ignore inaccessible candidates.
      }
    }

    const whichCommand = process.platform === 'win32' ? 'where' : 'which'
    try {
      const discovered = await this.execCommand(whichCommand, ['xelatex'])
      const firstLine = discovered
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean)
      return firstLine || null
    } catch {
      return null
    }
  }

  private getCommonXeLaTeXCandidates(): string[] {
    const candidates: string[] = []

    if (process.platform === 'win32') {
      const programFiles = process.env.ProgramFiles
      const localAppData = process.env.LOCALAPPDATA
      const programFilesX86 = process.env['ProgramFiles(x86)']

      if (programFiles) {
        candidates.push(path.join(programFiles, 'MiKTeX', 'miktex', 'bin', 'x64', 'xelatex.exe'))
        candidates.push(path.join(programFiles, 'MiKTeX', 'miktex', 'bin', 'xelatex.exe'))
      }
      if (programFilesX86) {
        candidates.push(path.join(programFilesX86, 'MiKTeX', 'miktex', 'bin', 'xelatex.exe'))
      }
      if (localAppData) {
        candidates.push(path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64', 'xelatex.exe'))
        candidates.push(path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin', 'xelatex.exe'))
      }
      candidates.push(...this.getWindowsVersionedMiKTeXCandidates())
    } else if (process.platform === 'darwin') {
      const homeDir = os.homedir()
      candidates.push(path.join(homeDir, 'bin', 'xelatex'))
      candidates.push('/usr/local/bin/xelatex')
      candidates.push('/Library/TeX/texbin/xelatex')
      candidates.push(...this.getDarwinVersionedTeXLiveCandidates())
    } else {
      candidates.push('/usr/bin/xelatex')
      candidates.push('/usr/local/bin/xelatex')
    }

    return candidates
  }

  private getDarwinVersionedTeXLiveCandidates(): string[] {
    if (process.platform !== 'darwin') {
      return []
    }

    const root = '/usr/local/texlive'
    const candidates: string[] = []

    try {
      const entries = fs.readdirSync(root, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isDirectory()) {
          continue
        }

        const binRoot = path.join(root, entry.name, 'bin')
        candidates.push(path.join(binRoot, 'universal-darwin', 'xelatex'))
        candidates.push(path.join(binRoot, 'arm64-darwin', 'xelatex'))
        candidates.push(path.join(binRoot, 'x86_64-darwin', 'xelatex'))
      }
    } catch {
      // Ignore unreadable TeX Live roots.
    }

    return candidates
  }

  private async getWindowsInstalledAppXeLaTeXCandidates(): Promise<string[]> {
    if (process.platform !== 'win32') {
      return []
    }

    try {
      const output = await this.execCommand('powershell.exe', ['-NoProfile', '-Command', buildMiKTeXRegistryQuery()])
      return this.collectXeLaTeXCandidatesFromHints(output.split(/\r?\n/))
    } catch (error) {
      logger.debug('Failed to query MiKTeX uninstall registry entries', error as Error)
      return []
    }
  }

  private getWindowsVersionedMiKTeXCandidates(): string[] {
    if (process.platform !== 'win32') {
      return []
    }

    const searchRoots = [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : null
    ].filter(Boolean) as string[]

    const discoveredRoots: string[] = []
    for (const root of searchRoots) {
      try {
        const entries = fs.readdirSync(root, { withFileTypes: true })
        for (const entry of entries) {
          if (entry.isDirectory() && /^miktex/i.test(entry.name)) {
            discoveredRoots.push(path.join(root, entry.name))
          }
        }
      } catch {
        // Ignore unreadable folders.
      }
    }

    return this.collectXeLaTeXCandidatesFromHints(discoveredRoots)
  }

  private collectXeLaTeXCandidatesFromHints(hints: Array<string | null | undefined>): string[] {
    const normalized = new Set<string>()
    const candidates: string[] = []

    const pushCandidate = (candidate: string) => {
      const trimmed = candidate.trim()
      if (!trimmed) {
        return
      }

      const key = path.normalize(trimmed).replace(/\\/g, '/').toLowerCase()
      if (normalized.has(key)) {
        return
      }

      normalized.add(key)
      candidates.push(trimmed)
    }

    for (const hint of hints) {
      if (!hint) {
        continue
      }

      const rawValue = hint.trim()
      if (!rawValue) {
        continue
      }

      const cleanedValue = rawValue.replace(/^"|"$/g, '').replace(/,\d+$/, '')
      const looksLikeExecutable = /\.exe$/i.test(cleanedValue)

      if (looksLikeExecutable) {
        const executablePath = cleanedValue
        if (path.basename(executablePath).toLowerCase() === 'xelatex.exe') {
          pushCandidate(executablePath)
        }
        pushCandidate(this.resolveSiblingExecutable(executablePath, 'xelatex'))
        pushCandidate(path.join(path.dirname(executablePath), 'x64', 'xelatex.exe'))
        pushCandidate(path.join(path.dirname(path.dirname(executablePath)), 'xelatex.exe'))
        continue
      }

      const basePath = cleanedValue.replace(/[\\/]+$/, '')
      pushCandidate(path.join(basePath, 'xelatex.exe'))
      pushCandidate(path.join(basePath, 'bin', 'xelatex.exe'))
      pushCandidate(path.join(basePath, 'bin', 'x64', 'xelatex.exe'))
      pushCandidate(path.join(basePath, 'miktex', 'bin', 'xelatex.exe'))
      pushCandidate(path.join(basePath, 'miktex', 'bin', 'x64', 'xelatex.exe'))
    }

    return candidates
  }

  private resolveSiblingExecutable(baseExecutablePath: string, executableName: string): string {
    const ext = process.platform === 'win32' ? '.exe' : ''
    return path.join(path.dirname(baseExecutablePath), `${executableName}${ext}`)
  }

  private async detectDistribution(executablePath: string | null): Promise<LatexInstallerStatus['distribution']> {
    if (!executablePath) {
      return null
    }

    try {
      const resolvedExecutablePath = this.resolveRealPath(executablePath)
      const versionOutput = await this.execCommand(executablePath, ['--version'])
      const firstLine = versionOutput.split(/\r?\n/)[0] || ''
      const isMiKTeX = /miktex/i.test(firstLine)
      const normalizedResolvedPath = resolvedExecutablePath.replace(/\\/g, '/').toLowerCase()
      const isBasicTeX = process.platform === 'darwin' && /\/texlive\/\d{4}basic\/bin\//i.test(normalizedResolvedPath)
      const isTeXLive = /tex live/i.test(firstLine) || /\/texlive\//i.test(normalizedResolvedPath)
      const versionMatch = firstLine.match(/(\d{4}[\w./-]*)/)
      return {
        name: isMiKTeX ? 'MiKTeX' : isBasicTeX ? 'BasicTeX' : isTeXLive ? 'TeX Live' : 'TeX',
        version: versionMatch?.[1] || 'unknown',
        path: executablePath
      }
    } catch {
      return {
        name: 'TeX',
        version: 'unknown',
        path: executablePath
      }
    }
  }

  private async enableMiKTeXAutoInstall(xelatexPath: string): Promise<void> {
    const initexmfPath = this.resolveSiblingExecutable(xelatexPath, 'initexmf')
    try {
      if (!fs.existsSync(initexmfPath)) {
        return
      }

      await this.execCommand(initexmfPath, ['--set-config-value=[MPM]AutoInstall=1'])
    } catch (error) {
      logger.warn('Failed to enable MiKTeX automatic package install', {
        xelatexPath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private getInstallerUrl(): string {
    return this.getInstallTarget() === 'basictex' ? BASICTEX_MACOS_INSTALLER_URL : MIKTEX_WINDOWS_INSTALLER_URL
  }

  private getInstallerFilename(): string {
    return this.getInstallTarget() === 'basictex' ? 'BasicTeX.pkg' : 'basic-miktex-x64.exe'
  }

  private isSupportedInstallPlatform(): boolean {
    return process.platform === 'win32' || process.platform === 'darwin'
  }

  private getInstallTarget(): LatexInstallTarget | null {
    if (!this.isSupportedInstallPlatform()) {
      return null
    }

    return process.platform === 'darwin' ? 'basictex' : 'miktex'
  }

  private getInstallTargetDisplayName(target = this.getInstallTarget()): string {
    if (target === 'basictex') {
      return 'BasicTeX'
    }

    if (target === 'miktex') {
      return 'MiKTeX'
    }

    return 'TeX'
  }

  private getManualDownloadUrl(): string {
    return this.getInstallTarget() === 'basictex' ? BASICTEX_DOWNLOAD_PAGE : MIKTEX_DOWNLOAD_PAGE
  }

  private resolveRealPath(filePath: string): string {
    try {
      return fs.realpathSync(filePath)
    } catch {
      return filePath
    }
  }

  private samePath(left: string, right: string): boolean {
    const normalize = (value: string) => path.normalize(this.resolveRealPath(value)).replace(/\\/g, '/').toLowerCase()
    return normalize(left) === normalize(right)
  }

  private execCommand(command: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(command, args, { windowsHide: true }, (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || stdout || error.message))
          return
        }
        resolve(String(stdout || stderr || ''))
      })
    })
  }
}

export const latexInstallerService = new LaTeXInstallerService()
