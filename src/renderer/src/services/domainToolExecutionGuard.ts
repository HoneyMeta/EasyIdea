/**
 * 领域工具单次调用的时限。
 *
 * 背景：文献助手的“加入文献库”曾挂了 34 分钟，界面只能提示“可能已卡住”。这里给每次领域工具调用
 * 套一个时限：到点后给模型回一条说清原因的工具错误，模型可以换路子继续。工具本身的 Promise 无法
 * 强行取消，后台可能还在跑，所以错误信息里会提醒模型先确认这一步是否已部分完成。
 * （用户手动“跳过这一步”走主进程：EasyIdeaDomainMcpService.skipPendingTool，任何窗口都能触发。）
 */
import { resolveEasyIdeaDomainToolTimeoutMs } from '@shared/easyideaDomainMcp'
import { IpcChannel } from '@shared/IpcChannel'

export class DomainToolTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DomainToolTimeoutError'
  }
}

export function buildDomainToolTimeoutMessage(toolName: string, timeoutMs: number): string {
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
  return `工具 ${toolName} 在 ${minutes} 分钟内没有完成，已停止等待（后台操作可能仍在进行）。请不要原样重试同一调用：先确认这一步是否已部分完成（例如文献是否已入库、文件是否已生成），再换一种方式或分步完成，并如实告诉用户这一步没有完成。`
}

export async function runDomainToolWithGuard<T>(input: {
  toolName: string
  toolArgs?: Record<string, unknown>
  timeoutMs?: number
  run: () => Promise<T>
}): Promise<T> {
  const timeoutMs = input.timeoutMs ?? resolveEasyIdeaDomainToolTimeoutMs(input.toolName, input.toolArgs)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new DomainToolTimeoutError(buildDomainToolTimeoutMessage(input.toolName, timeoutMs)))
    }, timeoutMs)
  })

  try {
    return await Promise.race([input.run(), timedOut])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 让主进程结束卡住的那次领域工具调用（模型会收到“用户跳过了这一步”）；返回是否找到了可跳过的调用 */
export async function skipStuckDomainTool(match: { surfaceSessionKey?: string; toolName?: string }): Promise<boolean> {
  try {
    const result = (await window.electron?.ipcRenderer?.invoke(IpcChannel.EasyIdeaDomainMcp_SkipTool, match)) as
      | { skipped?: boolean }
      | undefined
    return Boolean(result?.skipped)
  } catch {
    return false
  }
}
