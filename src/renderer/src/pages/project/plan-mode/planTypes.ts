/**
 * planTypes.ts - Plan 模式核心类型定义
 */
import type { ModuleChatMessage } from '../shared/ModuleChatPanel'

/** AI 聊天模式 */
export type ChatMode = 'vibe' | 'plan'

/** 计划中的单个步骤 */
export interface PlanStep {
  id: string
  title: string
  description: string
  /** 详细的执行指令，包含具体文件路径、代码片段、操作细节等 */
  details?: string
  /** 该步骤的预期输出/验收标准 */
  acceptance?: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed'
  toolCalls?: string[]
  result?: string
}

/** 扩展的聊天消息类型，支持 Plan 模式特殊渲染 */
export interface PlanChatMessage extends ModuleChatMessage {
  planSteps?: PlanStep[]
  planTitle?: string
  messageType?: 'text' | 'plan_summary' | 'step_progress'
}
