import { loggerService } from '@logger'
import { reduxService } from '@main/services/ReduxService'
import { windowService } from '@main/services/WindowService'
import type {
  ResearchClawChannelKey,
  ResearchClawRemoteCommandAction,
  ResearchClawRemoteCommandPayload,
  ResearchClawRemoteQuestionStatePayload
} from '@shared/researchClaw'
import Store from 'electron-store'

export interface ResearchClawRemoteConversation {
  id: string
  senderName?: string
}

interface ResearchClawLogicalSession {
  key: string
  name: string
  pendingPermission?: ResearchClawPendingPermissionState | null
  pendingQuestion?: ResearchClawPendingQuestionState | null
  createdAt: string
  updatedAt: string
}

interface ResearchClawPendingQuestionState {
  protocolText: string
  requestId: string
  updatedAt: string
}

interface ResearchClawPendingPermissionState {
  protocolText: string
  requestId: string
  updatedAt: string
}

interface ResearchClawRemoteConversationSessionState {
  activeSessionKey: string
  nextSessionNumber: number
  sessions: ResearchClawLogicalSession[]
  updatedAt: string
}

type ResearchClawRemoteConversationSessionRecord = Record<string, ResearchClawRemoteConversationSessionState>

interface ProcessIncomingTextOptions {
  waitForRemoteExecution?: boolean
  waitTimeoutMs?: number
}

interface ParsedNewSessionCommand {
  preferredName: string | null
}

interface RecentRemoteMessageResult {
  message: string
  observedAt: number
}

interface ResearchClawStateSnapshot {
  task?: {
    phase?: string | null
    status?: string | null
    boundProjectName?: string | null
    pendingConfirmation?: string | null
    consoleMessages?: string[] | null
  } | null
  feishuConfig?: {
    lastError?: string | null
  } | null
  dingtalkConfig?: {
    lastError?: string | null
  } | null
}

const REMOTE_CONVERSATION_SESSION_STORE_KEY = 'researchClaw.remoteConversationSessions'
const DEFAULT_SESSION_NUMBER = 1
const REMOTE_COMMAND_DEDUP_WINDOW_MS = 2500
const REMOTE_MESSAGE_DEDUP_WINDOW_MS = 2 * 60 * 1000

const logger = loggerService.withContext('ResearchClawRemoteCommandService')
const now = () => new Date().toISOString()

class ResearchClawRemoteCommandService {
  private readonly store = new Store()
  private readonly recentObservedControlCommands = new Map<string, number>()
  private readonly pendingRemoteMessageExecutions = new Map<string, Promise<string>>()
  private readonly recentRemoteMessageResults = new Map<string, RecentRemoteMessageResult>()

  public buildDeferredExecutionAck(
    channel: ResearchClawChannelKey,
    text: string,
    conversation: ResearchClawRemoteConversation
  ): string {
    const trimmed = text.trim()
    const normalizedCommand = this.normalizeCommandText(trimmed)
    const remoteSessionState = this.ensureConversationSessionState(channel, conversation.id)
    const activeSession = this.getActiveSession(remoteSessionState)
    const preview = (normalizedCommand || trimmed).trim()
    const compactedCommand = this.compactCommandText(normalizedCommand)

    if (/^(确认|继续|同意|approve|yes|ok)$/i.test(compactedCommand)) {
      return `EasyIdea 正在处理“确认”指令（${this.formatLogicalSessionLabel(activeSession)}）。`
    }

    if (/^(取消|拒绝|cancel|no)$/i.test(compactedCommand)) {
      return `EasyIdea 正在处理“取消”指令（${this.formatLogicalSessionLabel(activeSession)}）。`
    }

    return `EasyIdea 正在处理你的消息（${this.formatLogicalSessionLabel(activeSession)}）：${preview.length > 40 ? `${preview.slice(0, 40)}…` : preview}`
  }

  public async processIncomingText(
    channel: ResearchClawChannelKey,
    text: string,
    conversation: ResearchClawRemoteConversation,
    options: ProcessIncomingTextOptions = {}
  ): Promise<string> {
    const trimmed = text.trim()
    if (!trimmed) {
      return '收到空消息，暂时没有执行任何操作。'
    }

    const normalizedCommand = this.normalizeCommandText(trimmed)
    const compactedCommand = this.compactCommandText(normalizedCommand)
    const remoteSessionState = this.ensureConversationSessionState(channel, conversation.id)
    const activeSession = this.getActiveSession(remoteSessionState)
    const helpCommand = this.isHelpCommand(compactedCommand)
    const currentSessionCommand = this.isCurrentSessionCommand(compactedCommand)
    const sessionListCommand = this.isSessionListCommand(compactedCommand)
    const switchTarget = this.parseSwitchSessionTarget(normalizedCommand)
    const newSessionCommand = this.parseNewSessionCommand(normalizedCommand)
    const resetSessionCommand = this.isResetSessionCommand(compactedCommand)
    const statusCommand = this.isStatusCommand(compactedCommand)
    const stopTaskCommand = this.isStopTaskCommand(compactedCommand)
    const confirmCommand = /^(确认|继续|同意|approve|yes|ok)$/i.test(compactedCommand)
    const cancelCommand = /^(取消|拒绝|cancel|no)$/i.test(compactedCommand)
    const matchedAction = helpCommand
      ? 'help'
      : currentSessionCommand
        ? 'current_session'
        : sessionListCommand
          ? 'session_list'
          : switchTarget
            ? 'switch_session'
            : newSessionCommand
              ? 'create_session'
              : resetSessionCommand
                ? 'reset_session'
                : statusCommand
                  ? 'status'
                  : stopTaskCommand
                    ? 'stop_task'
                    : confirmCommand
                      ? 'confirm'
                      : cancelCommand
                        ? 'cancel'
                        : 'message'

    logger.info('Classified ResearchClaw remote command', {
      channel,
      conversationId: conversation.id,
      rawText: trimmed,
      normalizedCommand,
      compactedCommand,
      matchedAction
    })

    if (
      matchedAction !== 'message' &&
      this.isDuplicateControlCommand(channel, conversation.id, `${matchedAction}:${compactedCommand}`)
    ) {
      logger.info('Ignored duplicate ResearchClaw remote control command', {
        channel,
        conversationId: conversation.id,
        matchedAction,
        compactedCommand
      })
      return ''
    }

    if (helpCommand) {
      return this.buildHelpSummary(activeSession, remoteSessionState)
    }

    if (currentSessionCommand) {
      return this.buildCurrentSessionSummary(activeSession, remoteSessionState)
    }

    if (sessionListCommand) {
      return this.buildSessionListSummary(remoteSessionState)
    }

    if (switchTarget) {
      const switched = this.switchConversationSession(channel, conversation.id, switchTarget)
      if (!switched) {
        return `没有找到“${switchTarget}”对应的远控会话。可先发送“会话列表”查看，再用“切换会话 2”。`
      }

      return await this.dispatchSessionAction(
        channel,
        conversation,
        switched,
        'switch_session',
        `已切换到远控会话 ${this.formatLogicalSessionLabel(switched)}。后续消息都会进入这个会话。`
      )
    }

    if (newSessionCommand) {
      const created = this.createConversationSession(channel, conversation.id, newSessionCommand.preferredName)
      return await this.dispatchSessionAction(
        channel,
        conversation,
        created,
        'create_session',
        [
          `已在 EasyIdea 中新建并切换到远控会话 ${this.formatLogicalSessionLabel(created)}。`,
          '这是一个全新的空白上下文，旧会话历史仍会保留。',
          '现在可以直接发送新的任务要求。'
        ].join('\n')
      )
    }

    if (resetSessionCommand) {
      const resetSession = this.createConversationSession(channel, conversation.id)
      return await this.dispatchSessionAction(
        channel,
        conversation,
        resetSession,
        'reset_session',
        [
          `已在 EasyIdea 中创建新的空白会话 ${this.formatLogicalSessionLabel(resetSession)}。`,
          '旧会话不会丢失；可发送“会话列表”查看，或用“切换会话 2”切回去。'
        ].join('\n')
      )
    }

    if (statusCommand) {
      return this.buildStatusSummary(channel, conversation)
    }

    if (stopTaskCommand) {
      return await this.dispatchSessionAction(
        channel,
        conversation,
        activeSession,
        'stop_task',
        '已向 EasyIdea 发送停止任务指令。'
      )
    }

    const taskState = await this.getResearchClawState().catch(() => null)
    const pendingQuestion = activeSession.pendingQuestion?.protocolText?.trim() || ''
    if (pendingQuestion) {
      return await this.dispatchMessageCommand(channel, trimmed, conversation, activeSession, options, {
        fallback: options.waitForRemoteExecution
          ? pendingQuestion
          : `已将问题回复转发给科研Claw（${this.formatLogicalSessionLabel(activeSession)}）。`
      })
    }

    const pendingPermission = activeSession.pendingPermission?.protocolText?.trim() || ''
    if (pendingPermission) {
      if (confirmCommand || cancelCommand) {
        return await this.dispatchMessageCommand(channel, trimmed, conversation, activeSession, options, {
          fallback: options.waitForRemoteExecution
            ? pendingPermission
            : `已将权限确认转发给科研Claw（${this.formatLogicalSessionLabel(activeSession)}）。`
        })
      }

      return this.buildPendingPermissionSummary(activeSession)
    }

    if (confirmCommand) {
      if (!taskState?.task?.pendingConfirmation) {
        return '当前没有待确认事项，可直接发送新的科研任务要求。'
      }

      return await this.dispatchMessageCommand(channel, '确认', conversation, activeSession, options, {
        fallback: options.waitForRemoteExecution
          ? `已将“确认”指令转发给科研Claw（${this.formatLogicalSessionLabel(activeSession)}），当前待确认事项：${taskState.task.pendingConfirmation}`
          : `EasyIdea 正在处理“确认”指令（${this.formatLogicalSessionLabel(activeSession)}）。`
      })
    }

    if (cancelCommand) {
      if (!taskState?.task?.pendingConfirmation) {
        return '当前没有待确认事项。'
      }

      return await this.dispatchMessageCommand(channel, '取消', conversation, activeSession, options, {
        fallback: options.waitForRemoteExecution
          ? `已将“取消”指令转发给科研Claw（${this.formatLogicalSessionLabel(activeSession)}），当前待确认事项：${taskState.task.pendingConfirmation}`
          : `EasyIdea 正在处理“取消”指令（${this.formatLogicalSessionLabel(activeSession)}）。`
      })
    }

    const taskStatus = taskState?.task?.status || 'idle'
    if (taskStatus === 'running' || (taskStatus === 'waiting_confirmation' && taskState?.task?.pendingConfirmation)) {
      return this.buildBusyTaskSummary(activeSession, taskState)
    }

    return await this.dispatchMessageCommand(channel, trimmed, conversation, activeSession, options, {
      fallback: options.waitForRemoteExecution
        ? `已将消息转发给科研Claw（${this.formatLogicalSessionLabel(activeSession)}）：${trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed}`
        : `EasyIdea 正在处理你的消息（${this.formatLogicalSessionLabel(activeSession)}）：${trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed}`
    })
  }
  public async buildStatusSummary(
    channel?: ResearchClawChannelKey,
    conversation?: ResearchClawRemoteConversation
  ): Promise<string> {
    const state = await this.getResearchClawState().catch(() => null)
    if (!state) {
      return '科研Claw 状态暂时不可用，请稍后重试。'
    }

    const recentError =
      state.task?.consoleMessages?.slice(-1)?.[0] || state.feishuConfig?.lastError || state.dingtalkConfig?.lastError
    const remoteSessionLine =
      channel && conversation
        ? (() => {
            const sessionState = this.ensureConversationSessionState(channel, conversation.id)
            const activeSession = this.getActiveSession(sessionState)
            const pendingQuestionLine = activeSession.pendingQuestion?.protocolText?.trim()
              ? `\n- 当前待答问题：\n${activeSession.pendingQuestion.protocolText.trim()}`
              : ''
            const pendingPermissionLine = activeSession.pendingPermission?.protocolText?.trim()
              ? `\n- 当前待确认权限：\n${activeSession.pendingPermission.protocolText.trim()}`
              : ''
            return `- 远控会话：${this.formatLogicalSessionLabel(activeSession)}（共 ${sessionState.sessions.length} 个）${pendingQuestionLine}${pendingPermissionLine}`
          })()
        : null

    return [
      '科研Claw 当前状态：',
      `- 阶段：${state.task?.phase || 'idle'}`,
      `- 状态：${state.task?.status || 'idle'}`,
      `- 绑定项目：${state.task?.boundProjectName || '未绑定'}`,
      `- 待确认：${state.task?.pendingConfirmation || '无'}`,
      remoteSessionLine,
      `- 最近错误：${recentError || '无'}`
    ]
      .filter(Boolean)
      .join('\n')
  }

  private async dispatchSessionAction(
    channel: ResearchClawChannelKey,
    conversation: ResearchClawRemoteConversation,
    logicalSession: ResearchClawLogicalSession,
    action: ResearchClawRemoteCommandAction,
    fallback: string
  ) {
    try {
      const result = await this.dispatchRemoteCommand(channel, '', conversation, logicalSession, {
        action,
        waitForRemoteExecution: true
      })
      return result || fallback
    } catch (error) {
      return error instanceof Error ? error.message : fallback
    }
  }

  private async dispatchMessageCommand(
    channel: ResearchClawChannelKey,
    text: string,
    conversation: ResearchClawRemoteConversation,
    logicalSession: ResearchClawLogicalSession,
    options: ProcessIncomingTextOptions,
    fallbacks: { fallback: string }
  ) {
    const messageExecutionKey = options.waitForRemoteExecution
      ? this.buildRemoteMessageExecutionKey(channel, conversation.id, logicalSession.key, text)
      : null

    if (messageExecutionKey) {
      const cachedResult = this.getRecentRemoteMessageResult(messageExecutionKey)
      if (cachedResult) {
        logger.info('Reused cached ResearchClaw remote message result', {
          channel,
          conversationId: conversation.id,
          logicalSessionKey: logicalSession.key
        })
        return cachedResult
      }

      const pendingExecution = this.pendingRemoteMessageExecutions.get(messageExecutionKey)
      if (pendingExecution) {
        logger.info('Joined pending ResearchClaw remote message execution', {
          channel,
          conversationId: conversation.id,
          logicalSessionKey: logicalSession.key
        })
        return await pendingExecution
      }
    }

    const executionPromise = (async () => {
      const result = await this.dispatchRemoteCommand(channel, text, conversation, logicalSession, {
        action: 'message',
        waitForRemoteExecution: options.waitForRemoteExecution
      })
      return result || fallbacks.fallback
    })()

    if (messageExecutionKey) {
      this.pendingRemoteMessageExecutions.set(messageExecutionKey, executionPromise)
    }

    try {
      const result = await executionPromise
      if (messageExecutionKey && result) {
        this.recentRemoteMessageResults.set(messageExecutionKey, {
          message: result,
          observedAt: Date.now()
        })
      }
      return result
    } catch (error) {
      if (options.waitForRemoteExecution && error instanceof Error) {
        return error.message
      }
      return fallbacks.fallback
    } finally {
      if (messageExecutionKey) {
        this.pendingRemoteMessageExecutions.delete(messageExecutionKey)
      }
    }
  }

  private buildBusyTaskSummary(activeSession: ResearchClawLogicalSession, state: ResearchClawStateSnapshot | null) {
    const pendingQuestion = activeSession.pendingQuestion?.protocolText?.trim() || null
    if (pendingQuestion) {
      return [
        '科研Claw 当前正在等待你回答问题。',
        pendingQuestion,
        `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}`,
        '请按编号/文案回答当前问题，或发送取消。'
      ].join('\n\n')
    }

    const pendingPermission = activeSession.pendingPermission?.protocolText?.trim() || null
    if (pendingPermission) {
      return this.buildPendingPermissionSummary(activeSession)
    }

    const taskStatus = state?.task?.status || 'idle'
    const pendingConfirmation = state?.task?.pendingConfirmation || null
    const projectName = state?.task?.boundProjectName || '未绑定'
    const phase = state?.task?.phase || 'idle'

    if (taskStatus === 'waiting_confirmation' && pendingConfirmation) {
      return [
        '科研Claw 当前正在等待你的确认。',
        `待确认事项：${pendingConfirmation}`,
        `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}`,
        `当前阶段：${phase}｜绑定项目：${projectName}`,
        '可直接发送：确认 / 取消',
        '如需另开上下文：新会话 / 重置会话',
        '如需查看整体情况：状态 / 进度'
      ].join('\n')
    }

    return [
      '科研Claw 当前仍在执行任务，暂不接收新的任务要求。',
      `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}`,
      `当前阶段：${phase}｜绑定项目：${projectName}`,
      '可直接发送：状态 / 进度',
      '如需中断当前任务：停止任务',
      '如需隔离上下文：新会话 / 重置会话'
    ].join('\n')
  }

  private buildHelpSummary(
    activeSession: ResearchClawLogicalSession,
    sessionState: ResearchClawRemoteConversationSessionState
  ) {
    const pendingPermissionLine = activeSession.pendingPermission?.protocolText?.trim()
      ? `\n当前待确认权限：\n${activeSession.pendingPermission.protocolText.trim()}`
      : ''
    return [
      '科研Claw 手机远控可用指令：',
      '1. 直接发送任务要求：继续当前会话。',
      '2. 状态 / 进度：查看当前阶段、项目、错误与待确认事项。',
      '3. 确认 / 取消：处理当前待确认步骤。',
      '4. 停止任务：立即中断当前科研任务。',
      '5. 新会话 / 新建会话 [名称]：创建并切换到新会话。',
      '6. 会话列表 / 当前会话 / 切换会话 2：管理远控会话。',
      '7. 重置会话：立即切到一个新的空白会话。',
      `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}｜会话总数：${sessionState.sessions.length}${pendingPermissionLine}`
    ].join('\n')
  }

  private buildCurrentSessionSummary(
    activeSession: ResearchClawLogicalSession,
    sessionState: ResearchClawRemoteConversationSessionState
  ) {
    const pendingPermissionLine = activeSession.pendingPermission?.protocolText?.trim()
      ? `\n当前待确认权限：\n${activeSession.pendingPermission.protocolText.trim()}`
      : ''
    return [
      `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}`,
      `会话总数：${sessionState.sessions.length}`,
      '如需新的空白上下文，可发送“新会话”或“重置会话”。',
      pendingPermissionLine
    ]
      .filter(Boolean)
      .join('\n')
  }

  private buildPendingPermissionSummary(activeSession: ResearchClawLogicalSession) {
    const pendingPermission = activeSession.pendingPermission?.protocolText?.trim() || ''
    return [
      '科研Claw 当前正在等待你的权限确认。',
      pendingPermission,
      `当前远控会话：${this.formatLogicalSessionLabel(activeSession)}`,
      '可直接发送：确认 / 取消'
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  private buildSessionListSummary(sessionState: ResearchClawRemoteConversationSessionState) {
    return [
      '当前远控会话列表（手机端可直接切换）：',
      ...sessionState.sessions.map((session) => {
        const suffix = session.key === sessionState.activeSessionKey ? '（当前）' : ''
        return `- ${this.formatLogicalSessionLabel(session)}${suffix}`
      }),
      '可直接发送：切换会话 2 / 新会话 需求梳理'
    ].join('\n')
  }

  private async dispatchRemoteCommand(
    channel: ResearchClawChannelKey,
    text: string,
    conversation: ResearchClawRemoteConversation,
    logicalSession: ResearchClawLogicalSession,
    options: {
      action: ResearchClawRemoteCommandAction
      waitForRemoteExecution?: boolean
      waitTimeoutMs?: number
    }
  ): Promise<string | null> {
    const payload: ResearchClawRemoteCommandPayload = {
      channel,
      text,
      senderName: conversation.senderName,
      conversationId: conversation.id,
      logicalSessionKey: logicalSession.key,
      logicalSessionName: logicalSession.name,
      action: options.action,
      awaitResponse: options.waitForRemoteExecution,
      receivedAt: new Date().toISOString()
    }

    if (options.waitForRemoteExecution) {
      return await windowService.dispatchResearchClawRemoteCommandAndWait(payload, options.waitTimeoutMs)
    }

    const delivered = windowService.dispatchResearchClawRemoteCommand(payload)
    if (!delivered) {
      throw new Error('科研Claw 会话窗口尚未就绪，无法转发远控消息。')
    }

    return null
  }

  private normalizeCommandText(text: string) {
    return text
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u3000/g, ' ')
      .replace(/^(?:@\S+\s*)+/g, '')
      .replace(/[“”‘’'"`]/g, '')
      .replace(/[。！？!?；;，,]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  }

  private compactCommandText(text: string) {
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '')
      .trim()
  }

  private isHelpCommand(text: string) {
    return /^(帮助|help|菜单|指令)$/i.test(text)
  }

  private isStatusCommand(text: string) {
    return /^(状态|进度|查看进度|当前进度|任务进度|任务状态|绑定|项目|错误|待确认|summary|status)$/i.test(text)
  }

  private isStopTaskCommand(text: string) {
    return /^(停止|停止任务|终止|终止任务|中止|中止任务|取消任务|stop|\/stop)$/i.test(text)
  }

  private isCurrentSessionCommand(text: string) {
    return /^(当前会话|当前对话|current)$/i.test(text)
  }

  private isSessionListCommand(text: string) {
    return /^(会话列表|对话列表|sessions)$/i.test(text)
  }

  private isResetSessionCommand(text: string) {
    return /^(重置会话|重置对话|reset)$/i.test(text)
  }

  private parseNewSessionCommand(text: string): ParsedNewSessionCommand | null {
    const match = text.match(
      /^(?:新(?:建)?会话|创建会话|新(?:建)?对话|创建对话|new|\/new)(?:(?:\s*[:：-]\s*)|\s+)?(.*)?$/i
    )
    if (!match) {
      return null
    }

    return {
      preferredName: this.normalizeSessionName(match[1])
    }
  }

  private parseSwitchSessionTarget(text: string) {
    const match = text.match(/^(?:切换会话|切换对话|switch|\/switch)(?:(?:\s*[:：-]\s*)|\s+)?(.+)$/i)
    return match?.[1]?.trim() || null
  }

  private isDuplicateControlCommand(channel: ResearchClawChannelKey, conversationId: string, commandKey: string) {
    const nowAt = Date.now()
    for (const [signature, observedAt] of this.recentObservedControlCommands.entries()) {
      if (nowAt - observedAt > REMOTE_COMMAND_DEDUP_WINDOW_MS) {
        this.recentObservedControlCommands.delete(signature)
      }
    }

    const signature = `${channel}:${conversationId}:${commandKey}`
    const lastObservedAt = this.recentObservedControlCommands.get(signature)
    this.recentObservedControlCommands.set(signature, nowAt)
    return typeof lastObservedAt === 'number' && nowAt - lastObservedAt <= REMOTE_COMMAND_DEDUP_WINDOW_MS
  }

  private buildRemoteMessageExecutionKey(
    channel: ResearchClawChannelKey,
    conversationId: string,
    logicalSessionKey: string,
    text: string
  ) {
    this.gcRecentRemoteMessageResults()
    const normalizedText = this.normalizeCommandText(text)
    return `${channel}:${conversationId}:${logicalSessionKey}:${normalizedText}`
  }

  private getRecentRemoteMessageResult(messageExecutionKey: string) {
    this.gcRecentRemoteMessageResults()
    return this.recentRemoteMessageResults.get(messageExecutionKey)?.message || null
  }

  private gcRecentRemoteMessageResults() {
    const nowAt = Date.now()
    for (const [key, entry] of this.recentRemoteMessageResults.entries()) {
      if (nowAt - entry.observedAt > REMOTE_MESSAGE_DEDUP_WINDOW_MS) {
        this.recentRemoteMessageResults.delete(key)
      }
    }
  }

  private normalizeSessionName(raw?: string) {
    const normalized = raw?.replace(/\s+/g, ' ').trim() || ''
    if (!normalized) {
      return null
    }

    return normalized.length > 24 ? `${normalized.slice(0, 24)}…` : normalized
  }

  private createConversationSession(
    channel: ResearchClawChannelKey,
    conversationId: string,
    preferredName?: string | null
  ) {
    const sessionState = this.ensureConversationSessionState(channel, conversationId)
    const nextNumber = Math.max(DEFAULT_SESSION_NUMBER + 1, sessionState.nextSessionNumber)
    const createdAt = now()
    const session: ResearchClawLogicalSession = {
      key: this.buildSessionKey(nextNumber),
      name: preferredName || this.buildDefaultSessionName(nextNumber),
      createdAt,
      updatedAt: createdAt
    }
    const nextState: ResearchClawRemoteConversationSessionState = {
      ...sessionState,
      activeSessionKey: session.key,
      nextSessionNumber: nextNumber + 1,
      updatedAt: createdAt,
      sessions: [...sessionState.sessions, session]
    }

    this.writeConversationSessionState(channel, conversationId, nextState)
    return session
  }

  private switchConversationSession(
    channel: ResearchClawChannelKey,
    conversationId: string,
    target: string
  ): ResearchClawLogicalSession | null {
    const sessionState = this.ensureConversationSessionState(channel, conversationId)
    const normalizedTarget = target.trim()
    if (!normalizedTarget) {
      return null
    }

    const matchedSession = this.findSessionByTarget(sessionState, normalizedTarget)
    if (!matchedSession) {
      return null
    }

    const nextState: ResearchClawRemoteConversationSessionState = {
      ...sessionState,
      activeSessionKey: matchedSession.key,
      updatedAt: now()
    }
    this.writeConversationSessionState(channel, conversationId, nextState)
    return matchedSession
  }

  private findSessionByTarget(
    sessionState: ResearchClawRemoteConversationSessionState,
    rawTarget: string
  ): ResearchClawLogicalSession | null {
    const normalizedTarget = rawTarget.trim()
    const sessionNumber = Number.parseInt(normalizedTarget, 10)
    if (Number.isFinite(sessionNumber) && String(sessionNumber) === normalizedTarget) {
      const byKey = sessionState.sessions.find((session) => session.key === this.buildSessionKey(sessionNumber))
      if (byKey) {
        return byKey
      }
    }

    const loweredTarget = normalizedTarget.toLowerCase()
    return (
      sessionState.sessions.find((session) => session.name === normalizedTarget) ||
      sessionState.sessions.find((session) => session.name.toLowerCase() === loweredTarget) ||
      sessionState.sessions.find((session) => session.key.toLowerCase() === loweredTarget) ||
      null
    )
  }

  private ensureConversationSessionState(
    channel: ResearchClawChannelKey,
    conversationId: string
  ): ResearchClawRemoteConversationSessionState {
    const record = this.readConversationSessionRecord()
    const recordKey = this.buildConversationSessionRecordKey(channel, conversationId)
    const normalized = this.normalizeConversationSessionState(record[recordKey])

    if (!record[recordKey] || normalized.changed) {
      record[recordKey] = normalized.state
      this.writeConversationSessionRecord(record)
    }

    return normalized.state
  }

  private getActiveSession(sessionState: ResearchClawRemoteConversationSessionState) {
    return (
      sessionState.sessions.find((session) => session.key === sessionState.activeSessionKey) || sessionState.sessions[0]
    )
  }

  private normalizeConversationSessionState(raw: unknown) {
    const nowAt = now()
    const rawState =
      raw && typeof raw === 'object' ? (raw as Partial<ResearchClawRemoteConversationSessionState>) : undefined
    let changed = false
    const sessions: ResearchClawLogicalSession[] = Array.isArray(rawState?.sessions)
      ? rawState.sessions
          .map((session) => this.normalizeLogicalSession(session))
          .filter((session): session is ResearchClawLogicalSession => !!session)
      : []

    if (sessions.length === 0) {
      sessions.push({
        key: this.buildSessionKey(DEFAULT_SESSION_NUMBER),
        name: this.buildDefaultSessionName(DEFAULT_SESSION_NUMBER),
        createdAt: nowAt,
        updatedAt: nowAt
      })
      changed = true
    }

    const activeSessionKey =
      typeof rawState?.activeSessionKey === 'string' &&
      sessions.some((session) => session.key === rawState.activeSessionKey)
        ? rawState.activeSessionKey
        : sessions[0].key
    if (activeSessionKey !== rawState?.activeSessionKey) {
      changed = true
    }

    const inferredNextSessionNumber =
      sessions
        .map((session) => this.extractSessionNumber(session.key))
        .filter((value): value is number => Number.isFinite(value))
        .reduce((max, value) => Math.max(max, value), DEFAULT_SESSION_NUMBER) + 1
    const nextSessionNumber =
      typeof rawState?.nextSessionNumber === 'number' && rawState.nextSessionNumber >= inferredNextSessionNumber
        ? rawState.nextSessionNumber
        : inferredNextSessionNumber
    if (nextSessionNumber !== rawState?.nextSessionNumber) {
      changed = true
    }

    const updatedAt = typeof rawState?.updatedAt === 'string' ? rawState.updatedAt : nowAt
    if (updatedAt !== rawState?.updatedAt) {
      changed = true
    }

    return {
      changed,
      state: {
        activeSessionKey,
        nextSessionNumber,
        sessions,
        updatedAt
      }
    }
  }

  private normalizeLogicalSession(raw: unknown): ResearchClawLogicalSession | null {
    if (!raw || typeof raw !== 'object') {
      return null
    }

    const session = raw as Partial<ResearchClawLogicalSession>
    if (typeof session.key !== 'string' || !session.key.trim()) {
      return null
    }

    const sessionNumber = this.extractSessionNumber(session.key) ?? DEFAULT_SESSION_NUMBER
    const name = this.normalizeSessionName(session.name) || this.buildDefaultSessionName(sessionNumber)
    const createdAt = typeof session.createdAt === 'string' ? session.createdAt : now()
    const updatedAt = typeof session.updatedAt === 'string' ? session.updatedAt : createdAt
    const pendingPermission = this.normalizePendingPermissionState(session.pendingPermission)
    const pendingQuestion = this.normalizePendingQuestionState(session.pendingQuestion)

    return {
      key: session.key,
      name,
      pendingPermission,
      pendingQuestion,
      createdAt,
      updatedAt
    }
  }

  private normalizePendingQuestionState(raw: unknown): ResearchClawPendingQuestionState | null {
    if (!raw || typeof raw !== 'object') {
      return null
    }

    const pendingQuestion = raw as Partial<ResearchClawPendingQuestionState>
    const protocolText = typeof pendingQuestion.protocolText === 'string' ? pendingQuestion.protocolText.trim() : ''
    const requestId = typeof pendingQuestion.requestId === 'string' ? pendingQuestion.requestId.trim() : ''
    if (!protocolText || !requestId) {
      return null
    }

    return {
      protocolText,
      requestId,
      updatedAt: typeof pendingQuestion.updatedAt === 'string' ? pendingQuestion.updatedAt : now()
    }
  }

  private normalizePendingPermissionState(raw: unknown): ResearchClawPendingPermissionState | null {
    if (!raw || typeof raw !== 'object') {
      return null
    }

    const pendingPermission = raw as Partial<ResearchClawPendingPermissionState>
    const protocolText = typeof pendingPermission.protocolText === 'string' ? pendingPermission.protocolText.trim() : ''
    const requestId = typeof pendingPermission.requestId === 'string' ? pendingPermission.requestId.trim() : ''
    if (!protocolText || !requestId) {
      return null
    }

    return {
      protocolText,
      requestId,
      updatedAt: typeof pendingPermission.updatedAt === 'string' ? pendingPermission.updatedAt : now()
    }
  }

  public syncPendingQuestionState(payload: ResearchClawRemoteQuestionStatePayload) {
    const logicalSessionKey = payload.logicalSessionKey?.trim()
    if (!logicalSessionKey) {
      return
    }

    const sessionState = this.ensureConversationSessionState(payload.channel, payload.conversationId)
    const sessionIndex = sessionState.sessions.findIndex((session) => session.key === logicalSessionKey)
    if (sessionIndex < 0) {
      return
    }

    const targetSession = sessionState.sessions[sessionIndex]
    const nextPendingQuestion = payload.pendingQuestion
      ? {
          protocolText: payload.pendingQuestion.protocolText.trim(),
          requestId: payload.pendingQuestion.requestId.trim(),
          updatedAt: now()
        }
      : null
    const nextPendingPermission =
      payload.pendingPermission === undefined
        ? targetSession.pendingPermission || null
        : payload.pendingPermission
          ? {
              protocolText: payload.pendingPermission.protocolText.trim(),
              requestId: payload.pendingPermission.requestId.trim(),
              updatedAt: now()
            }
          : null

    const nextSessions = [...sessionState.sessions]
    nextSessions[sessionIndex] = {
      ...targetSession,
      pendingPermission: nextPendingPermission,
      pendingQuestion: nextPendingQuestion,
      updatedAt: now()
    }

    this.writeConversationSessionState(payload.channel, payload.conversationId, {
      ...sessionState,
      sessions: nextSessions,
      updatedAt: now()
    })
  }

  private formatLogicalSessionLabel(session: ResearchClawLogicalSession) {
    const sessionNumber = this.extractSessionNumber(session.key)
    return sessionNumber ? `${sessionNumber}. ${session.name}` : session.name
  }

  private extractSessionNumber(sessionKey: string) {
    const match = sessionKey.match(/^session-(\d+)$/i)
    if (!match) {
      return null
    }

    return Number.parseInt(match[1], 10)
  }

  private buildSessionKey(sessionNumber: number) {
    return `session-${sessionNumber}`
  }

  private buildDefaultSessionName(sessionNumber: number) {
    return `会话${sessionNumber}`
  }

  private buildConversationSessionRecordKey(channel: ResearchClawChannelKey, conversationId: string) {
    return `${channel}:${conversationId}`
  }

  private readConversationSessionRecord(): ResearchClawRemoteConversationSessionRecord {
    const raw = this.store.get(REMOTE_CONVERSATION_SESSION_STORE_KEY)
    return raw && typeof raw === 'object' ? (raw as ResearchClawRemoteConversationSessionRecord) : {}
  }

  private writeConversationSessionRecord(record: ResearchClawRemoteConversationSessionRecord) {
    this.store.set(REMOTE_CONVERSATION_SESSION_STORE_KEY, record)
  }

  private writeConversationSessionState(
    channel: ResearchClawChannelKey,
    conversationId: string,
    state: ResearchClawRemoteConversationSessionState
  ) {
    const record = this.readConversationSessionRecord()
    record[this.buildConversationSessionRecordKey(channel, conversationId)] = state
    this.writeConversationSessionRecord(record)
  }

  private async getResearchClawState() {
    return reduxService.select<any>('state.researchClaw')
  }
}

export const researchClawRemoteCommandService = new ResearchClawRemoteCommandService()
