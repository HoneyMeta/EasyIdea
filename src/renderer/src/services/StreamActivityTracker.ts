/**
 * StreamActivityTracker - 按 topic 跟踪流式生成的"最后活动时间"与运行中的工具调用。
 *
 * 背景：看门狗在工具运行期间不计时（长任务合法），因此工具真卡死时 UI 会永远显示
 * "执行中"。本服务在 chunk 层埋点，供 useToolStallWarning 判断"工具运行中且长时间
 * 无任何流事件"，提示用户选择继续等待或中断重试。
 */
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'

type ToolResponseLike = { id?: string; tool?: { name?: string }; toolName?: string }

/** Chunks that announce running tools, and chunks after which nothing runs any more. */
const TOOLS_STARTING = new Set<string>([ChunkType.MCP_TOOL_PENDING, ChunkType.MCP_TOOL_IN_PROGRESS])
const RUN_OVER = new Set<string>([ChunkType.LLM_RESPONSE_COMPLETE, ChunkType.BLOCK_COMPLETE, ChunkType.ERROR])

export type ToolStallSnapshot = {
  /** 最后一次收到任意流事件的时间戳（ms） */
  lastActivityAt: number
  /** 当前处于运行态的工具（最早开始的那个），无则为 null */
  runningTool: { name: string; startedAt: number } | null
  /** 运行中的工具数量 */
  runningToolCount: number
}

type TopicActivity = {
  lastActivityAt: number
  runningTools: Map<string, { name: string; startedAt: number }>
  snoozedUntil: number
}

const activities = new Map<string, TopicActivity>()

function ensure(topicId: string): TopicActivity {
  let entry = activities.get(topicId)
  if (!entry) {
    entry = { lastActivityAt: Date.now(), runningTools: new Map(), snoozedUntil: 0 }
    activities.set(topicId, entry)
  }
  return entry
}

function toolKeyOf(toolResponse: { id?: string; tool?: { name?: string } } | undefined, index: number): string {
  return String(toolResponse?.id || `tool-${index}`)
}

function toolNameOf(toolResponse: { tool?: { name?: string }; toolName?: string } | undefined): string {
  const raw = toolResponse?.tool?.name || (toolResponse as { toolName?: string } | undefined)?.toolName || ''
  return String(raw || 'tool')
}

const StreamActivityTracker = {
  /** 任意流事件（含无法映射为 ChunkType 的原始 OpenCode chunk）都应调用，刷新活动时间 */
  touch(topicId: string): void {
    ensure(topicId).lastActivityAt = Date.now()
  },

  /** 处理映射后的 chunk：刷新活动时间并维护运行中工具集合 */
  recordChunk(topicId: string, chunk: Chunk): void {
    const entry = ensure(topicId)
    entry.lastActivityAt = Date.now()

    const responses = (chunk as { responses?: ToolResponseLike[] }).responses
    if (TOOLS_STARTING.has(chunk.type)) {
      responses?.forEach((toolResponse, index) => {
        const key = toolKeyOf(toolResponse, index)
        if (!entry.runningTools.has(key)) {
          entry.runningTools.set(key, { name: toolNameOf(toolResponse), startedAt: Date.now() })
        }
      })
    } else if (chunk.type === ChunkType.MCP_TOOL_COMPLETE) {
      responses?.forEach((toolResponse, index) => entry.runningTools.delete(toolKeyOf(toolResponse, index)))
    } else if (RUN_OVER.has(chunk.type)) {
      entry.runningTools.clear()
    }
  },

  /**
   * 直接声明当前运行中的工具（模块聊天走 OpenCode 原始 chunk + parts builder，
   * 不经过 ChunkType 映射，用此接口同步运行态）。传 null 表示无工具在运行。
   */
  setRunningTool(topicId: string, toolName: string | null): void {
    const entry = ensure(topicId)
    if (!toolName) {
      entry.runningTools.clear()
      return
    }
    const existing = entry.runningTools.get('__direct__')
    if (!existing || existing.name !== toolName) {
      entry.runningTools.clear()
      entry.runningTools.set('__direct__', { name: toolName, startedAt: Date.now() })
    }
  },

  /** 生成结束/中断时清理，避免残留运行态误报 */
  markGenerationEnd(topicId: string): void {
    const entry = activities.get(topicId)
    if (entry) {
      entry.runningTools.clear()
      entry.lastActivityAt = Date.now()
    }
  },

  snooze(topicId: string, durationMs: number): void {
    ensure(topicId).snoozedUntil = Date.now() + durationMs
  },

  getSnoozedUntil(topicId: string): number {
    return activities.get(topicId)?.snoozedUntil || 0
  },

  getSnapshot(topicId: string): ToolStallSnapshot {
    const entry = activities.get(topicId)
    if (!entry) {
      return { lastActivityAt: 0, runningTool: null, runningToolCount: 0 }
    }
    let oldest: { name: string; startedAt: number } | null = null
    for (const tool of entry.runningTools.values()) {
      if (!oldest || tool.startedAt < oldest.startedAt) {
        oldest = tool
      }
    }
    return {
      lastActivityAt: entry.lastActivityAt,
      runningTool: oldest,
      runningToolCount: entry.runningTools.size
    }
  }
}

export default StreamActivityTracker
