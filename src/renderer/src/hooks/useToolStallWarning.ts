/**
 * useToolStallWarning - 检测"工具调用运行中且长时间无任何流事件"的疑似卡死状态。
 *
 * 满足全部条件时返回 stall 信息（否则为 null）：
 * 1. generating 为 true（本轮仍在生成）
 * 2. 有工具处于运行态
 * 3. 距最后一次流事件超过阈值（默认 5 分钟）
 * 4. 不在"继续等待"静默期内
 */
import StreamActivityTracker from '@renderer/services/StreamActivityTracker'
import { useEffect, useState } from 'react'

export const TOOL_STALL_THRESHOLD_MS = 5 * 60_000
export const TOOL_STALL_SNOOZE_MS = 5 * 60_000
const CHECK_INTERVAL_MS = 10_000

export type ToolStallState = {
  toolName: string
  /** 距最后一次流事件的毫秒数 */
  silentMs: number
  /** 该工具已运行的毫秒数 */
  runningMs: number
}

export function useToolStallWarning(topicId: string | undefined, generating: boolean): ToolStallState | null {
  const [stall, setStall] = useState<ToolStallState | null>(null)

  useEffect(() => {
    if (!topicId || !generating) {
      setStall(null)
      return
    }

    const check = () => {
      const snapshot = StreamActivityTracker.getSnapshot(topicId)
      const now = Date.now()
      if (
        !snapshot.runningTool ||
        !snapshot.lastActivityAt ||
        now - snapshot.lastActivityAt < TOOL_STALL_THRESHOLD_MS ||
        now < StreamActivityTracker.getSnoozedUntil(topicId)
      ) {
        setStall(null)
        return
      }
      setStall({
        toolName: snapshot.runningTool.name,
        silentMs: now - snapshot.lastActivityAt,
        runningMs: now - snapshot.runningTool.startedAt
      })
    }

    check()
    const timer = window.setInterval(check, CHECK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [topicId, generating])

  return stall
}

export function snoozeToolStallWarning(topicId: string): void {
  StreamActivityTracker.snooze(topicId, TOOL_STALL_SNOOZE_MS)
}
