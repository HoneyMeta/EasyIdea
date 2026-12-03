import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import fsAsync from 'node:fs/promises'
import path from 'node:path'

import { loggerService } from '@logger'
import { applyPythonBytecodeCache, getBundledPythonPackagesDir } from '@main/utils/pythonPackages'
import {
  BUNDLED_PYTHON_VERSION,
  type BundledPythonManifest,
  type PythonRuntimeInfo,
  type ValidatePythonRuntimeResult
} from '@shared/pythonRuntime'
import { app } from 'electron'
import StreamZip from 'node-stream-zip'

import { configManager } from './ConfigManager'

const logger = loggerService.withContext('PythonRuntimeService')

const CUSTOM_PATH_CONFIG_KEY = 'pythonRuntime.customPath'
const EMBEDDED_PACKAGES_MARKER = '# EasyIdea bundled python-packages (rewritten on start)'
const VALIDATION_TIMEOUT_MS = 12_000
const SCRIPT_OUTPUT_LIMIT = 16_384

const SUPPORTED_VERSIONS = /^Python\s+(\d+\.\d+\.\d+)/i

function appendProcessOutput(current: string, chunk: string): string {
  const next = `${current}${chunk}`
  if (next.length <= SCRIPT_OUTPUT_LIMIT) {
    return next
  }

  return next.slice(-SCRIPT_OUTPUT_LIMIT)
}

function buildScriptFailureMessage(
  stdout: string,
  stderr: string,
  code: number | null,
  signal: NodeJS.Signals | null
): string {
  const output = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n').trim()
  if (output) {
    return output
  }

  if (signal) {
    return `Script terminated with signal ${signal}`
  }

  return `Script exited with code ${code ?? 'null'}`
}

class PythonRuntimeService {
  private extractPromise: Promise<{ executablePath: string; runtimeRoot: string } | null> | null = null

  public async getRuntimeInfo(): Promise<PythonRuntimeInfo> {
    const configuredCustomPath = this.getConfiguredCustomPath()

    if (configuredCustomPath) {
      const customValidation = await this.validateExecutable(configuredCustomPath)
      if (customValidation.valid && customValidation.executablePath) {
        return {
          source: 'custom',
          health: 'ready',
          version: customValidation.version,
          executablePath: customValidation.executablePath,
          runtimeRoot: path.dirname(customValidation.executablePath),
          managedRoot: this.getManagedRoot(),
          bundledVersion: BUNDLED_PYTHON_VERSION,
          configuredCustomPath,
          message: null
        }
      }

      logger.warn('Configured custom Python is not valid, falling back to bundled runtime', {
        configuredCustomPath,
        message: customValidation.message
      })
    }

    const bundled = await this.getBundledExecutable()
    if (bundled) {
      const validation = await this.validateExecutable(bundled.executablePath)
      if (validation.valid && validation.executablePath) {
        return {
          source: 'bundled',
          health: 'ready',
          version: validation.version,
          executablePath: validation.executablePath,
          runtimeRoot: bundled.runtimeRoot,
          managedRoot: this.getManagedRoot(),
          bundledVersion: BUNDLED_PYTHON_VERSION,
          configuredCustomPath,
          message: configuredCustomPath && !validation.message ? '自定义解释器无效，已自动回退到内置 Python。' : null
        }
      }
    }

    return {
      source: 'missing',
      health: 'missing',
      version: null,
      executablePath: null,
      runtimeRoot: null,
      managedRoot: this.getManagedRoot(),
      bundledVersion: BUNDLED_PYTHON_VERSION,
      configuredCustomPath,
      message: '未找到可用 Python 运行时，请重新打包应用或手动选择解释器。'
    }
  }

  public async validateCustomInterpreter(
    _: Electron.IpcMainInvokeEvent,
    executablePath: string
  ): Promise<ValidatePythonRuntimeResult> {
    return this.validateExecutable(executablePath)
  }

  public async selectCustomInterpreter(
    _: Electron.IpcMainInvokeEvent,
    executablePath: string
  ): Promise<PythonRuntimeInfo> {
    const validation = await this.validateExecutable(executablePath)
    if (!validation.valid || !validation.executablePath) {
      throw new Error(validation.message || '所选 Python 解释器不可用。')
    }

    configManager.set(CUSTOM_PATH_CONFIG_KEY, validation.executablePath)
    logger.info('Selected custom Python interpreter', {
      executablePath: validation.executablePath,
      version: validation.version
    })

    return this.getRuntimeInfo()
  }

  public async restoreBundledInterpreter(): Promise<PythonRuntimeInfo> {
    configManager.set(CUSTOM_PATH_CONFIG_KEY, null)
    logger.info('Restored bundled Python runtime')
    return this.getRuntimeInfo()
  }

  public async getBundledRuntimeInfo(): Promise<PythonRuntimeInfo> {
    const bundled = await this.getBundledExecutable()
    if (bundled) {
      const validation = await this.validateExecutable(bundled.executablePath)
      if (validation.valid && validation.executablePath) {
        return {
          source: 'bundled',
          health: 'ready',
          version: validation.version,
          executablePath: validation.executablePath,
          runtimeRoot: bundled.runtimeRoot,
          managedRoot: this.getManagedRoot(),
          bundledVersion: BUNDLED_PYTHON_VERSION,
          configuredCustomPath: this.getConfiguredCustomPath(),
          message: null
        }
      }

      return {
        source: 'bundled',
        health: 'invalid',
        version: validation.version,
        executablePath: null,
        runtimeRoot: bundled.runtimeRoot,
        managedRoot: this.getManagedRoot(),
        bundledVersion: BUNDLED_PYTHON_VERSION,
        configuredCustomPath: this.getConfiguredCustomPath(),
        message: validation.message || '内置 Python 不可用。'
      }
    }

    return {
      source: 'missing',
      health: 'missing',
      version: null,
      executablePath: null,
      runtimeRoot: null,
      managedRoot: this.getManagedRoot(),
      bundledVersion: BUNDLED_PYTHON_VERSION,
      configuredCustomPath: this.getConfiguredCustomPath(),
      message: '未找到内置 Python 运行时，请先准备应用内置运行时。'
    }
  }

  public async buildProcessEnv(baseEnv: Record<string, string | undefined> = {}) {
    const runtime = await this.getRuntimeInfo()
    return this.buildProcessEnvForRuntime(runtime, baseEnv)
  }

  public async buildBundledProcessEnv(baseEnv: Record<string, string | undefined> = {}) {
    const runtime = await this.getBundledRuntimeInfo()
    return this.buildProcessEnvForRuntime(runtime, baseEnv)
  }

  private buildProcessEnvForRuntime(runtime: PythonRuntimeInfo, baseEnv: Record<string, string | undefined> = {}) {
    if (runtime.health !== 'ready' || !runtime.executablePath) {
      return { ...baseEnv }
    }

    const executableDir = path.dirname(runtime.executablePath)
    const nextPath = [executableDir, baseEnv.PATH, process.env.PATH].filter(Boolean).join(path.delimiter)

    const nextEnv: Record<string, string> = {
      ...Object.fromEntries(Object.entries(baseEnv).filter(([, value]) => typeof value === 'string')),
      PATH: nextPath,
      EASYIDEA_PYTHON: runtime.executablePath,
      PYTHON_EXECUTABLE: runtime.executablePath,
      UV_PYTHON: runtime.executablePath
    }

    if (runtime.source === 'bundled' && runtime.runtimeRoot) {
      nextEnv.PYTHONHOME = runtime.runtimeRoot
    }

    // the scripts EasyIdea runs live in the app; their bytecode must not be written there
    applyPythonBytecodeCache(nextEnv, app.getPath('userData'))

    return nextEnv
  }

  private getConfiguredCustomPath(): string | null {
    const value = configManager.get<string | null>(CUSTOM_PATH_CONFIG_KEY, null)
    return typeof value === 'string' && value.trim() ? value.trim() : null
  }

  private getManagedRoot() {
    return path.join(app.getPath('userData'), 'python-runtime')
  }

  private getResourcesRoot() {
    if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
      return process.resourcesPath
    }

    return path.join(app.getPath('userData'), 'resources')
  }

  private getBundledManifestCandidates() {
    const candidates = [path.join(this.getResourcesRoot(), 'python', 'manifest.json')]

    if (!app.isPackaged) {
      candidates.push(
        path.join(process.cwd(), 'build', 'python-runtime', `${process.platform}-${process.arch}`, 'manifest.json')
      )
    }

    return candidates
  }

  private isCurrentBundledManifest(manifest: BundledPythonManifest): boolean {
    return (
      manifest.version === BUNDLED_PYTHON_VERSION &&
      manifest.platform === process.platform &&
      manifest.arch === process.arch
    )
  }

  private async readBundledManifest(): Promise<{ manifest: BundledPythonManifest; rootDir: string } | null> {
    for (const manifestPath of this.getBundledManifestCandidates()) {
      if (!fs.existsSync(manifestPath)) {
        continue
      }

      try {
        const parsed = JSON.parse(await fsAsync.readFile(manifestPath, 'utf8')) as BundledPythonManifest
        if (!parsed?.archiveName || !parsed.entryPath || !parsed.runtimeRoot) {
          continue
        }

        if (!this.isCurrentBundledManifest(parsed)) {
          logger.info('Ignoring stale bundled Python manifest', {
            manifestPath,
            expectedVersion: BUNDLED_PYTHON_VERSION,
            actualVersion: parsed.version,
            manifestPlatform: parsed.platform,
            manifestArch: parsed.arch,
            currentPlatform: process.platform,
            currentArch: process.arch
          })
          continue
        }

        return {
          manifest: parsed,
          rootDir: path.dirname(manifestPath)
        }
      } catch (error) {
        logger.error('Failed to parse bundled Python manifest', error as Error, { manifestPath })
      }
    }

    if (!app.isPackaged) {
      await this.prepareDevBundledRuntime().catch((error) => {
        logger.warn('Failed to prepare dev bundled Python runtime', error as Error)
      })

      for (const manifestPath of this.getBundledManifestCandidates()) {
        if (!fs.existsSync(manifestPath)) {
          continue
        }

        try {
          const parsed = JSON.parse(await fsAsync.readFile(manifestPath, 'utf8')) as BundledPythonManifest
          if (!parsed?.archiveName || !parsed.entryPath || !parsed.runtimeRoot) {
            continue
          }

          if (!this.isCurrentBundledManifest(parsed)) {
            logger.info('Ignoring stale prepared dev bundled Python manifest', {
              manifestPath,
              expectedVersion: BUNDLED_PYTHON_VERSION,
              actualVersion: parsed.version,
              manifestPlatform: parsed.platform,
              manifestArch: parsed.arch,
              currentPlatform: process.platform,
              currentArch: process.arch
            })
            continue
          }

          return {
            manifest: parsed,
            rootDir: path.dirname(manifestPath)
          }
        } catch (error) {
          logger.error('Failed to parse prepared dev bundled Python manifest', error as Error, { manifestPath })
        }
      }
    }

    return null
  }

  private async getBundledExecutable(): Promise<{ executablePath: string; runtimeRoot: string } | null> {
    const manifestEntry = await this.readBundledManifest()
    if (!manifestEntry) {
      return null
    }

    const { manifest, rootDir } = manifestEntry

    const runtimeDir = path.join(this.getManagedRoot(), manifest.version, `${manifest.platform}-${manifest.arch}`)
    const executablePath = path.join(runtimeDir, manifest.entryPath)
    const runtimeRoot = path.join(runtimeDir, manifest.runtimeRoot)

    if (fs.existsSync(executablePath)) {
      await this.ensureEmbeddedPackagesPath(path.dirname(executablePath))
      return { executablePath, runtimeRoot }
    }

    if (!this.extractPromise) {
      this.extractPromise = this.extractBundledRuntime(manifest, rootDir, runtimeDir)
    }

    try {
      const extracted = await this.extractPromise
      if (extracted) await this.ensureEmbeddedPackagesPath(path.dirname(extracted.executablePath))
      return extracted
    } finally {
      this.extractPromise = null
    }
  }

  /**
   * The Windows embeddable Python ships a pythonXY._pth file, which makes it ignore PYTHONPATH, so the
   * bundled python-packages (lxml for DOCX validation) were never importable on Windows. The folder is
   * listed in the ._pth instead. It is rewritten on every start because the install folder can change
   * between versions while the extracted runtime is reused. Python reads the file as UTF-8.
   */
  private async ensureEmbeddedPackagesPath(executableDir: string): Promise<void> {
    if (process.platform !== 'win32') return
    const packagesDir = getBundledPythonPackagesDir()
    if (!packagesDir) return
    try {
      const pthName = (await fsAsync.readdir(executableDir)).find((name) => /^python\d+\._pth$/i.test(name))
      if (!pthName) return
      const pthPath = path.join(executableDir, pthName)
      const original = await fsAsync.readFile(pthPath, 'utf8')
      const kept: string[] = []
      const lines = original.split(/\r?\n/)
      for (let index = 0; index < lines.length; index++) {
        if (lines[index] === EMBEDDED_PACKAGES_MARKER) {
          index++ // drop the marker and the path written after it
          continue
        }
        kept.push(lines[index])
      }
      while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop()
      const next = [...kept, EMBEDDED_PACKAGES_MARKER, packagesDir, ''].join('\r\n')
      if (next !== original) {
        await fsAsync.writeFile(pthPath, next, 'utf8')
        logger.info('Added bundled python-packages to the embedded Python search path', { pthPath, packagesDir })
      }
    } catch (error) {
      logger.warn('Failed to add bundled python-packages to the embedded Python search path', error as Error)
    }
  }

  private async extractBundledRuntime(
    manifest: BundledPythonManifest,
    archiveRootDir: string,
    runtimeDir: string
  ): Promise<{ executablePath: string; runtimeRoot: string } | null> {
    const archivePath = path.join(archiveRootDir, manifest.archiveName)
    if (!fs.existsSync(archivePath)) {
      logger.warn('Bundled Python archive is missing', { archivePath })
      return null
    }

    const tempDir = `${runtimeDir}.tmp`
    await fsAsync.rm(tempDir, { recursive: true, force: true })
    await fsAsync.mkdir(tempDir, { recursive: true })

    logger.info('Extracting bundled Python runtime', {
      archivePath,
      runtimeDir,
      archiveKind: manifest.archiveKind
    })

    try {
      if (manifest.archiveKind === 'zip') {
        const zip = new StreamZip.async({ file: archivePath })
        await zip.extract(null, tempDir)
        await zip.close()
      } else {
        const result = spawnSync('tar', ['-xzf', archivePath, '-C', tempDir], {
          encoding: 'utf8'
        })

        if (result.status !== 0) {
          throw new Error(result.stderr || result.stdout || `tar exited with ${result.status}`)
        }
      }

      await fsAsync.rm(runtimeDir, { recursive: true, force: true })
      await fsAsync.rename(tempDir, runtimeDir)

      const executablePath = path.join(runtimeDir, manifest.entryPath)
      const runtimeRoot = path.join(runtimeDir, manifest.runtimeRoot)
      if (!fs.existsSync(executablePath)) {
        throw new Error(`Python executable not found after extraction: ${executablePath}`)
      }

      if (process.platform !== 'win32') {
        await fsAsync.chmod(executablePath, 0o755)
      }

      return { executablePath, runtimeRoot }
    } catch (error) {
      await fsAsync.rm(tempDir, { recursive: true, force: true })
      await fsAsync.rm(runtimeDir, { recursive: true, force: true })
      logger.error('Failed to extract bundled Python runtime', error as Error)
      return null
    }
  }

  private async prepareDevBundledRuntime(): Promise<void> {
    const scriptPath = path.join(process.cwd(), 'scripts', 'prepare-python-runtime.js')
    if (!fs.existsSync(scriptPath)) {
      return
    }

    logger.info('Preparing bundled Python runtime for dev mode', {
      scriptPath,
      platform: process.platform,
      arch: process.arch
    })

    await new Promise<void>((resolve, reject) => {
      const child = spawn(process.execPath, [scriptPath, '--platform', process.platform, '--arch', process.arch], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })

      let stdout = ''
      let stderr = ''

      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString()
        stdout = appendProcessOutput(stdout, text)
      })

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString()
        stderr = appendProcessOutput(stderr, text)
      })

      child.once('error', reject)
      child.once('close', (code, signal) => {
        if (code === 0) {
          resolve()
          return
        }

        reject(new Error(buildScriptFailureMessage(stdout, stderr, code, signal)))
      })
    })
  }

  private async validateExecutable(executablePath: string): Promise<ValidatePythonRuntimeResult> {
    const normalizedPath = executablePath.trim()
    if (!normalizedPath) {
      return {
        valid: false,
        version: null,
        executablePath: null,
        message: '请选择一个 Python 可执行文件。'
      }
    }

    if (!fs.existsSync(normalizedPath)) {
      return {
        valid: false,
        version: null,
        executablePath: null,
        message: '所选路径不存在。'
      }
    }

    return new Promise((resolve) => {
      const child = spawn(normalizedPath, ['--version'], {
        stdio: ['ignore', 'pipe', 'pipe']
      })

      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill('SIGKILL')
        resolve({
          valid: false,
          version: null,
          executablePath: null,
          message: '校验解释器超时。'
        })
      }, VALIDATION_TIMEOUT_MS)

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString()
      })

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString()
      })

      child.on('error', (error) => {
        clearTimeout(timeout)
        resolve({
          valid: false,
          version: null,
          executablePath: null,
          message: error.message
        })
      })

      child.on('close', (code) => {
        clearTimeout(timeout)
        const output = `${stdout}\n${stderr}`.trim()
        const version = output.match(SUPPORTED_VERSIONS)?.[1] ?? null

        if (code !== 0 || !version) {
          resolve({
            valid: false,
            version,
            executablePath: null,
            message: output || `解释器校验失败，退出码 ${code}`
          })
          return
        }

        resolve({
          valid: true,
          version,
          executablePath: normalizedPath,
          message: null
        })
      })
    })
  }
}

export const pythonRuntimeService = new PythonRuntimeService()
