/**
 * TerminalService - 集成终端服务
 * 使用 node-pty 创建真正的伪终端（PTY）会话
 * 支持多终端实例、输入/输出流、命令执行
 * 跨平台：Windows (pwsh host)、macOS (zsh)、Linux (bash)
 */
import { loggerService } from '@logger'
import { buildTerminalRuntimeEnv } from '@main/services/terminalRuntimeEnv'
import { buildPwshCommandArgs, buildPwshInteractiveArgs, resolveWindowsPwshExecutable } from '@main/utils/pwsh'
import { spawn, spawnSync } from 'child_process'
import type { BrowserWindow } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'

const logger = loggerService.withContext('TerminalService')

// node-pty 是原生模块，需要动态 require

const pty = require('node-pty')
const NODE_PTY_SPAWN_HELPER_MODE = 0o755
let nodePtySpawnHelperChecked = false

function normalizeNodePtyCandidatePath(filePath: string): string {
  return filePath
    .replace(/app\.asar([\\/])/g, 'app.asar.unpacked$1')
    .replace(/node_modules\.asar([\\/])/g, 'node_modules.asar.unpacked$1')
}

function getNodePtySpawnHelperCandidates(): string[] {
  if (process.platform === 'win32') {
    return []
  }

  try {
    const packageRoot = path.dirname(require.resolve('node-pty/package.json'))
    const candidates = [
      path.join(packageRoot, 'build', 'Release', 'spawn-helper'),
      path.join(packageRoot, 'build', 'Debug', 'spawn-helper'),
      path.join(packageRoot, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper')
    ]

    return Array.from(
      new Set(
        candidates.flatMap((candidate) => {
          const normalized = normalizeNodePtyCandidatePath(candidate)
          return normalized === candidate ? [candidate] : [candidate, normalized]
        })
      )
    )
  } catch (error) {
    logger.warn('Failed to resolve node-pty package root while checking spawn-helper permissions', {
      error: error instanceof Error ? error.message : String(error)
    })
    return []
  }
}

function ensureNodePtySpawnHelperExecutable(): void {
  if (process.platform === 'win32' || nodePtySpawnHelperChecked) {
    return
  }
  nodePtySpawnHelperChecked = true

  const candidates = getNodePtySpawnHelperCandidates()
  let locatedHelper = false

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) {
      continue
    }

    locatedHelper = true

    try {
      const currentMode = fs.statSync(candidate).mode & 0o777
      if ((currentMode & 0o111) === 0o111) {
        continue
      }

      fs.chmodSync(candidate, NODE_PTY_SPAWN_HELPER_MODE)
      logger.info('Fixed node-pty spawn-helper executable permissions', {
        helperPath: candidate,
        previousMode: currentMode.toString(8),
        nextMode: NODE_PTY_SPAWN_HELPER_MODE.toString(8)
      })
    } catch (error) {
      logger.warn('Failed to fix node-pty spawn-helper permissions', {
        helperPath: candidate,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  if (!locatedHelper) {
    logger.warn('Unable to locate node-pty spawn-helper on this installation', {
      candidates
    })
  }
}

export interface TerminalSession {
  id: string
  pid: number
  cwd: string
  shell: string
  createdAt: number
}

export interface ExecCleanResult {
  stdout: string
  stderr: string
  exitCode: number
}

interface TerminalInstance {
  id: string
  ptyProcess: any
  cwd: string
  shell: string
  outputBuffer: string
  createdAt: number
}

const MAX_BUFFER_SIZE = 100000

class TerminalService {
  private terminals: Map<string, TerminalInstance> = new Map()
  private mainWindow: BrowserWindow | null = null

  setMainWindow(win: BrowserWindow) {
    this.mainWindow = win
  }

  /**
   * 验证 shell 路径是否存在且可执行
   */
  private validateShellPath(shellPath: string): boolean {
    const target = shellPath.trim()
    if (!target) {
      return false
    }

    if (process.platform === 'win32') {
      // Windows allows launching shell commands by name (resolved from PATH).
      const hasPathSeparator = /[\\/]/.test(target) || /^[a-zA-Z]:/.test(target)
      if (hasPathSeparator) {
        try {
          return fs.statSync(target).isFile()
        } catch {
          return false
        }
      }

      const whereResult = spawnSync('where', [target], {
        stdio: 'ignore',
        windowsHide: true
      })
      return whereResult.status === 0
    }

    try {
      const stat = fs.statSync(target)
      // 检查是否是文件且可执行
      return stat.isFile() && !!(stat.mode & fs.constants.S_IXUSR)
    } catch {
      return false
    }
  }

  /**
   * 获取默认 shell，带回退机制
   */
  private getDefaultShell(): string {
    if (process.platform === 'win32') {
      const shell = resolveWindowsPwshExecutable()
      if (this.validateShellPath(shell)) {
        logger.info(`Using shell: ${shell}`)
        return shell
      }

      logger.error('Resolved Windows pwsh host is not executable, falling back to pwsh.exe', {
        resolvedShell: shell,
        PWSH_PATH: process.env.PWSH_PATH,
        PWSH: process.env.PWSH
      })
      return 'pwsh.exe'
    }

    // macOS/Linux: 尝试多个 shell 路径
    const candidates = [
      process.env.SHELL, // 用户配置的 shell
      '/bin/zsh', // macOS 默认
      '/bin/bash', // 通用回退
      '/usr/bin/bash', // 某些系统的 bash 位置
      '/bin/sh' // 最后的回退
    ].filter((s): s is string => !!s)

    for (const shell of candidates) {
      if (this.validateShellPath(shell)) {
        logger.info(`Using shell: ${shell}`)
        return shell
      }
    }

    // 如果所有候选都失败，记录错误并使用 /bin/sh
    logger.error('No valid shell found, falling back to /bin/sh', {
      candidates,
      SHELL: process.env.SHELL
    })
    return '/bin/sh'
  }

  async create(options: { id: string; cwd?: string; shell?: string }): Promise<TerminalSession> {
    return this.createWithEnv(options, await buildTerminalRuntimeEnv())
  }

  private createWithEnv(
    options: { id: string; cwd?: string; shell?: string },
    env: NodeJS.ProcessEnv
  ): TerminalSession {
    const { id, cwd, shell } = options
    const resolvedShell = shell || this.getDefaultShell()
    const resolvedCwd = cwd || os.homedir()

    logger.info('Creating terminal', { id, cwd: resolvedCwd, shell: resolvedShell })

    if (this.terminals.has(id)) {
      logger.info('Terminal already exists, killing old instance', { id })
      this.kill(id)
    }

    // 验证 cwd 是否存在
    if (!fs.existsSync(resolvedCwd)) {
      logger.warn('CWD does not exist, using home directory', { cwd: resolvedCwd })
      const fallbackCwd = os.homedir()
      return this.createWithEnv({ id, cwd: fallbackCwd, shell: resolvedShell }, env)
    }

    // 验证 shell 路径
    if (!this.validateShellPath(resolvedShell)) {
      const error = new Error(`Shell not found or not executable: ${resolvedShell}`)
      logger.error('Failed to validate shell', { shell: resolvedShell, error })
      throw error
    }

    const shellArgs = this.getShellArgs(resolvedShell)

    try {
      ensureNodePtySpawnHelperExecutable()
      const ptyProcess = pty.spawn(resolvedShell, shellArgs, {
        name: 'xterm-256color',
        cols: 120,
        rows: 30,
        cwd: resolvedCwd,
        env: {
          ...env,
          LANG: 'en_US.UTF-8',
          ...(process.platform === 'win32' ? { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } : {})
        }
      })

      const instance: TerminalInstance = {
        id,
        ptyProcess,
        cwd: resolvedCwd,
        shell: resolvedShell,
        outputBuffer: '',
        createdAt: Date.now()
      }

      ptyProcess.onData((data: string) => {
        instance.outputBuffer += data
        if (instance.outputBuffer.length > MAX_BUFFER_SIZE) {
          instance.outputBuffer = instance.outputBuffer.slice(-MAX_BUFFER_SIZE)
        }
        this.sendToRenderer('terminal-output', { id, data })
      })

      ptyProcess.onExit(({ exitCode, signal }: { exitCode: number; signal?: number }) => {
        logger.info('Terminal exited', { id, exitCode, signal })
        this.sendToRenderer('terminal-exit', { id, code: exitCode, signal })
        this.terminals.delete(id)
      })

      this.terminals.set(id, instance)

      logger.info('Terminal created successfully', {
        id,
        pid: ptyProcess.pid,
        cwd: resolvedCwd,
        shell: resolvedShell
      })

      return {
        id,
        pid: ptyProcess.pid,
        cwd: resolvedCwd,
        shell: resolvedShell,
        createdAt: instance.createdAt
      }
    } catch (error) {
      logger.error('Failed to spawn PTY process', {
        shell: resolvedShell,
        cwd: resolvedCwd,
        error: error instanceof Error ? error.message : String(error)
      })
      throw new Error(`Failed to create terminal: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  write(id: string, data: string): boolean {
    const instance = this.terminals.get(id)
    if (!instance) return false
    instance.ptyProcess.write(data)
    return true
  }

  resize(id: string, cols: number, rows: number): boolean {
    const instance = this.terminals.get(id)
    if (!instance) return false
    try {
      instance.ptyProcess.resize(cols, rows)
    } catch {
      // ignore
    }
    return true
  }

  async exec(id: string, command: string, timeoutMs = 30000): Promise<string> {
    const instance = this.terminals.get(id)
    if (!instance) {
      throw new Error(`Terminal ${id} not found`)
    }

    const startPos = instance.outputBuffer.length
    instance.ptyProcess.write(command + '\r')

    return new Promise<string>((resolve) => {
      let lastLength = startPos
      let stableCount = 0
      const checkInterval = 500

      const timer = setInterval(() => {
        const currentLength = instance.outputBuffer.length
        if (currentLength === lastLength) {
          stableCount++
          if (stableCount >= 2) {
            clearInterval(timer)
            clearTimeout(timeout)
            resolve(instance.outputBuffer.slice(startPos))
          }
        } else {
          stableCount = 0
          lastLength = currentLength
        }
      }, checkInterval)

      const timeout = setTimeout(() => {
        clearInterval(timer)
        resolve(instance.outputBuffer.slice(startPos) + '\n[命令执行超时]')
      }, timeoutMs)
    })
  }

  /**
   * 使用 child_process.spawn 直接执行命令，返回干净的 stdout/stderr。
   * 不经过 PTY，避免回显、ANSI 转义、prompt 等污染。
   * 同时将输出实时转发到关联的 PTY 终端面板（如果有的话）。
   */
  async execClean(cwd: string, command: string, terminalId?: string, timeoutMs = 30000): Promise<ExecCleanResult> {
    const isWin = process.platform === 'win32'
    const shell = isWin ? resolveWindowsPwshExecutable() : '/bin/bash'
    const shellArgs = isWin ? buildPwshCommandArgs(command) : ['-c', command]
    const runtimeEnv = await buildTerminalRuntimeEnv()

    return new Promise<ExecCleanResult>((resolve) => {
      let stdout = ''
      let stderr = ''
      let settled = false

      const child = spawn(shell, shellArgs, {
        cwd,
        env: {
          ...runtimeEnv,
          LANG: 'en_US.UTF-8',
          PYTHONIOENCODING: 'utf-8',
          ...(isWin ? { PYTHONUTF8: '1' } : {})
        },
        windowsHide: true
      })

      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')

      // 找到关联的 PTY 终端，用于实时转发输出到终端面板
      const ptyInstance = terminalId ? this.terminals.get(terminalId) : null

      child.stdout?.on('data', (data: string) => {
        const text = data
        stdout += text
        // 转发到终端面板显示
        if (ptyInstance) {
          this.sendToRenderer('terminal-output', { id: terminalId, data: text })
        }
      })

      child.stderr?.on('data', (data: string) => {
        const text = data
        stderr += text
        if (ptyInstance) {
          this.sendToRenderer('terminal-output', { id: terminalId, data: text })
        }
      })

      const finish = (exitCode: number) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        resolve({ stdout, stderr, exitCode })
      }

      child.on('close', (code) => finish(code ?? 1))
      child.on('error', (err) => {
        stderr += err.message
        finish(1)
      })

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true
          try {
            child.kill('SIGTERM')
          } catch {
            // ignore
          }
          resolve({ stdout, stderr: stderr + '\n[命令执行超时]', exitCode: 124 })
        }
      }, timeoutMs)
    })
  }

  /**
   * 在 PTY 终端中执行命令（用户可在终端面板中看到实时输出）
   * 返回去除 ANSI 转义和命令回显后的干净输出
   * @param background 如果为 true，不等待命令完成，等待初始输出后即返回
   */
  async execInPty(
    id: string,
    command: string,
    options?: { timeoutMs?: number; background?: boolean; cwd?: string }
  ): Promise<ExecCleanResult> {
    const instance = this.terminals.get(id)
    if (!instance) {
      throw new Error(`Terminal ${id} not found`)
    }

    const timeoutMs = options?.timeoutMs || 30000
    const background = options?.background || false

    // 如果指定了 cwd，先 cd 到目标目录
    if (options?.cwd) {
      instance.ptyProcess.write(`cd "${options.cwd}"\r`)
      // 等待 cd 完成
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    // 记录当前 buffer 位置
    const startPos = instance.outputBuffer.length

    // 写入命令到 PTY（用户会在终端面板看到）
    instance.ptyProcess.write(command + '\r')

    return new Promise<ExecCleanResult>((resolve) => {
      let lastLength = startPos
      let stableCount = 0
      // 后台模式：500ms 检查一次，稳定1次即返回（快速返回初始输出）
      // 前台模式：500ms 检查一次，稳定3次即返回（等待命令完成）
      const stableThreshold = background ? 1 : 3
      const checkInterval = 500

      const timer = setInterval(() => {
        const currentLength = instance.outputBuffer.length
        if (currentLength === lastLength && currentLength > startPos) {
          stableCount++
          if (stableCount >= stableThreshold) {
            clearInterval(timer)
            clearTimeout(timeout)
            const rawOutput = instance.outputBuffer.slice(startPos)
            const cleaned = this.cleanPtyOutput(rawOutput, command)
            resolve({
              stdout: cleaned,
              stderr: '',
              exitCode: background ? -1 : 0
            })
          }
        } else {
          stableCount = 0
          lastLength = currentLength
        }
      }, checkInterval)

      const timeout = setTimeout(
        () => {
          clearInterval(timer)
          const rawOutput = instance.outputBuffer.slice(startPos)
          const cleaned = this.cleanPtyOutput(rawOutput, command)
          resolve({
            stdout: cleaned,
            stderr: background ? '' : '[命令执行超时]',
            exitCode: background ? -1 : 124
          })
        },
        background ? Math.min(timeoutMs, 8000) : timeoutMs
      )
    })
  }

  /**
   * 读取终端最近的输出（去除 ANSI 转义），供 AI 检查后台命令状态
   */
  readBufferClean(id: string, lastN = 5000): string {
    const instance = this.terminals.get(id)
    if (!instance) return ''
    const raw = instance.outputBuffer.slice(-lastN)
    return this.stripAnsi(raw)
  }

  /** 去除 ANSI 转义序列 */
  private stripAnsi(text: string): string {
    const ESC = String.fromCharCode(0x1b)
    const BEL = String.fromCharCode(0x07)
    // CSI sequences: ESC [ ... letter
    const csiRe = new RegExp(ESC + '\\[[0-9;]*[a-zA-Z]', 'g')
    // OSC sequences: ESC ] ... BEL
    const oscRe = new RegExp(ESC + '\\][^' + BEL + ']*' + BEL, 'g')
    // Charset sequences: ESC ( digit/letter
    const charsetRe = new RegExp(ESC + '[()][0-9A-B]', 'g')
    return text.replace(csiRe, '').replace(oscRe, '').replace(charsetRe, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  }

  /** 清理 PTY 输出：去除 ANSI、命令回显、shell prompt */
  private cleanPtyOutput(raw: string, command: string): string {
    const cleaned = this.stripAnsi(raw)
    // 去除命令回显（第一行通常是命令本身）
    const lines = cleaned.split('\n')
    const cmdTrimmed = command.trim()
    // 找到命令回显行并移除
    let startIdx = 0
    for (let i = 0; i < Math.min(lines.length, 3); i++) {
      if (lines[i].trim().endsWith(cmdTrimmed) || lines[i].trim() === cmdTrimmed) {
        startIdx = i + 1
        break
      }
    }
    // 去除末尾的 shell prompt 行（通常包含 $, >, PS 等）
    let endIdx = lines.length
    for (let i = lines.length - 1; i >= startIdx; i--) {
      const line = lines[i].trim()
      if (!line) {
        endIdx = i
        continue
      }
      // 常见 prompt 模式
      if (/^(PS\s|.*[$#>%]\s*$|.*>\s*$)/.test(line) && line.length < 200) {
        endIdx = i
        continue
      }
      break
    }
    return lines.slice(startIdx, endIdx).join('\n').trim()
  }

  kill(id: string): boolean {
    const instance = this.terminals.get(id)
    if (!instance) return false
    try {
      instance.ptyProcess.kill()
    } catch {
      // ignore
    }
    this.terminals.delete(id)
    return true
  }

  killAll(): void {
    for (const id of this.terminals.keys()) {
      this.kill(id)
    }
  }

  list(): TerminalSession[] {
    return Array.from(this.terminals.values()).map((t) => ({
      id: t.id,
      pid: t.ptyProcess.pid,
      cwd: t.cwd,
      shell: t.shell,
      createdAt: t.createdAt
    }))
  }

  readBuffer(id: string, lastN = 5000): string {
    const instance = this.terminals.get(id)
    if (!instance) return ''
    return instance.outputBuffer.slice(-lastN)
  }

  private getShellArgs(shell: string): string[] {
    const name = path.basename(shell).toLowerCase()
    if (name.includes('powershell') || name.includes('pwsh')) {
      return buildPwshInteractiveArgs()
    }
    return []
  }

  private sendToRenderer(channel: string, data: any) {
    try {
      this.mainWindow?.webContents?.send(channel, data)
    } catch {
      // window may be destroyed
    }
  }
}

export const terminalService = new TerminalService()
