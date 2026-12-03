import type { OpenCodeMessagePart, OpenCodeToolMessagePart } from '../plan-mode/openCodeMessageParts'
import { getBashCommand, getBashExitCode, getToolInput, toText } from '../shared/opencodeParts/utils'

export interface FinishedBashRun {
  toolCallId: string
  command: string
  workdir?: string
  startedAtMs: number
  endedAtMs?: number
  exitCode: number | null
  output: string
}

function asRecord(value: unknown): Record<string, any> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : undefined
}

function getToolTime(part: OpenCodeToolMessagePart): { start?: number; end?: number } {
  const raw = asRecord(asRecord(part.providerMetadata)?.raw)
  const time = asRecord(asRecord(raw?.state)?.time)
  return {
    start: typeof time?.start === 'number' ? time.start : undefined,
    end: typeof time?.end === 'number' ? time.end : undefined
  }
}

/**
 * 编程助手用 OpenCode 原生 Bash 跑完的命令（成功或失败都算）。
 * maxAgeMs：只要最近结束的，避免重新载入会话时把历史命令再记一遍。
 */
export function extractFinishedBashRuns(
  parts: OpenCodeMessagePart[] | undefined,
  options?: { nowMs?: number; maxAgeMs?: number }
): FinishedBashRun[] {
  const nowMs = options?.nowMs ?? Date.now()
  const maxAgeMs = options?.maxAgeMs ?? 10 * 60 * 1000
  const runs: FinishedBashRun[] = []
  for (const part of parts || []) {
    if (part.type !== 'tool' || part.toolName !== 'Bash' || part.status === 'running' || !part.toolCallId) continue
    const command = getBashCommand(part)
    if (!command) continue
    const { start, end } = getToolTime(part)
    const finishedAt = end ?? start
    if (finishedAt === undefined || nowMs - finishedAt > maxAgeMs) continue
    const exitCode = getBashExitCode(part)
    const workdir = getToolInput(part).workdir
    runs.push({
      toolCallId: part.toolCallId,
      command,
      workdir: typeof workdir === 'string' && workdir.trim() ? workdir.trim() : undefined,
      startedAtMs: start ?? finishedAt,
      endedAtMs: end,
      exitCode: typeof exitCode === 'number' ? exitCode : part.status === 'error' ? 1 : null,
      output: toText(part.output || part.error || '')
    })
  }
  return runs
}
