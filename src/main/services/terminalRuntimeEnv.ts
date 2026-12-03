import { execFile } from 'node:child_process'
import path from 'node:path'

import { loggerService } from '@logger'
import { applyBundledToolPaths, prependPath } from '@main/services/opencode/childEnv'
import { applyPythonBytecodeCache } from '@main/utils/pythonPackages'
import { app } from 'electron'

const logger = loggerService.withContext('TerminalRuntimeEnv')

let systemPythonProbe: Promise<boolean> | undefined

/**
 * 系统 PATH 上的 python 能否真正运行。Windows 自带的应用商店占位 python.exe、指向已卸载版本的
 * 启动器都会失败，此时就算"装了 python"也等于没有。一个应用会话只探测一次。
 */
export function isSystemPythonUsable(env: NodeJS.ProcessEnv): Promise<boolean> {
  systemPythonProbe ??= new Promise<boolean>((resolve) => {
    execFile(
      process.platform === 'win32' ? 'python' : 'python3',
      ['--version'],
      { env, timeout: 5_000, windowsHide: true },
      (error, stdout, stderr) => {
        resolve(!error && /Python \d/.test(`${stdout}${stderr}`))
      }
    )
  })
  return systemPythonProbe
}

/**
 * 编程模块终端的环境。AI 的 terminal_exec 也在这个终端里执行，所以它要和 AI 会话一样能找到
 * EasyIdea 内置/托管的 git、ripgrep、bun/uv 和 Python；但这也是用户自己的终端，用户装的 python
 * （conda 等）必须优先，只有系统 python 不可用时才把内置解释器放到 PATH 最前面。
 */
export async function buildTerminalRuntimeEnv(baseEnv: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  applyBundledToolPaths(env)

  try {
    // 动态导入：PythonRuntimeService 依赖链较重（configManager/electron）
    const { pythonRuntimeService } = await import('@main/services/PythonRuntimeService')
    const runtime = await pythonRuntimeService.getRuntimeInfo()
    if (runtime.health === 'ready' && runtime.executablePath) {
      env.EASYIDEA_PYTHON = runtime.executablePath
      if (!(await isSystemPythonUsable(baseEnv))) {
        prependPath(env, path.dirname(runtime.executablePath))
      }
      // the bundled interpreter imports the packages shipped in the app; keep their bytecode out of it
      if (runtime.source === 'bundled') applyPythonBytecodeCache(env, app.getPath('userData'))
    }
  } catch (error) {
    logger.warn('Failed to add the EasyIdea Python runtime to the terminal environment', error as Error)
  }

  return env
}
