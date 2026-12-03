import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn()
    })
  }
}))

const electronStoreState = vi.hoisted(() => ({
  data: {} as Record<string, unknown>
}))

const defaultResearchClawState = () => ({
  task: {
    phase: 'writing',
    status: 'idle',
    boundProjectName: '测试项目',
    pendingConfirmation: null as string | null,
    consoleMessages: ['最近一次错误']
  },
  feishuConfig: { lastError: null },
  dingtalkConfig: { lastError: null }
})

const reduxServiceMock = {
  select: vi.fn(async () => defaultResearchClawState())
}

const windowServiceMock = {
  dispatchResearchClawRemoteCommand: vi.fn(() => true),
  dispatchResearchClawRemoteCommandAndWait: vi.fn(async (payload: any) => {
    if (
      payload.action === 'create_session' ||
      payload.action === 'switch_session' ||
      payload.action === 'reset_session'
    ) {
      return `已在 EasyIdea 中切换到远控会话：${payload.logicalSessionName}`
    }
    if (payload.action === 'stop_task') {
      return '已停止当前科研任务。'
    }
    return `远控回复：${payload.text}`
  })
}

vi.mock('electron-store', () => ({
  default: class MockElectronStore {
    public get(key: string) {
      return electronStoreState.data[key]
    }

    public set(key: string, value: unknown) {
      electronStoreState.data[key] = value
    }

    public delete(key: string) {
      delete electronStoreState.data[key]
    }
  }
}))

vi.mock('@main/services/ReduxService', () => ({
  reduxService: reduxServiceMock
}))

vi.mock('@main/services/WindowService', () => ({
  windowService: windowServiceMock
}))

describe('researchClawRemoteCommandService', () => {
  beforeEach(() => {
    reduxServiceMock.select.mockClear()
    reduxServiceMock.select.mockImplementation(async () => defaultResearchClawState())
    windowServiceMock.dispatchResearchClawRemoteCommand.mockClear()
    windowServiceMock.dispatchResearchClawRemoteCommandAndWait.mockClear()
    electronStoreState.data = {}
  })

  it('returns status summary for 状态 command', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '状态', { id: 'conv-1' })

    expect(result).toContain('科研Claw 当前状态')
    expect(result).toContain('测试项目')
    expect(result).toContain('远控会话：1. 会话1')
  })

  it('dispatches confirm command with logical session info', async () => {
    reduxServiceMock.select.mockImplementation(async () => ({
      ...defaultResearchClawState(),
      task: {
        ...defaultResearchClawState().task,
        status: 'waiting_confirmation',
        pendingConfirmation: '是否覆盖主文稿'
      }
    }))

    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '确认', {
      id: 'conv-2',
      senderName: 'Tester'
    })

    expect(result).toContain('EasyIdea 正在处理“确认”指令（1. 会话1）。')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'dingtalk',
        text: '确认',
        conversationId: 'conv-2',
        senderName: 'Tester',
        logicalSessionKey: 'session-1',
        logicalSessionName: '会话1',
        action: 'message'
      })
    )
  })

  it('dispatches stop-task command as a real remote action', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '停止任务', {
      id: 'conv-stop'
    })

    expect(result).toBe('已停止当前科研任务。')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'dingtalk',
        conversationId: 'conv-stop',
        logicalSessionKey: 'session-1',
        logicalSessionName: '会话1',
        action: 'stop_task'
      }),
      undefined
    )
  })

  it('keeps plain 取消 for pending confirmation instead of stopping the task', async () => {
    reduxServiceMock.select.mockImplementation(async () => ({
      ...defaultResearchClawState(),
      task: {
        ...defaultResearchClawState().task,
        status: 'waiting_confirmation',
        pendingConfirmation: '是否覆盖主文稿'
      }
    }))

    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '取消', {
      id: 'conv-cancel',
      senderName: 'Tester'
    })

    expect(result).toContain('EasyIdea 正在处理“取消”指令（1. 会话1）。')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'dingtalk',
        text: '取消',
        conversationId: 'conv-cancel',
        senderName: 'Tester',
        logicalSessionKey: 'session-1',
        logicalSessionName: '会话1',
        action: 'message'
      })
    )
  })

  it('blocks new remote messages while a task is still running', async () => {
    reduxServiceMock.select.mockImplementation(async () => ({
      ...defaultResearchClawState(),
      task: {
        ...defaultResearchClawState().task,
        status: 'running',
        phase: 'implementing'
      }
    }))

    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '再帮我做个新需求', {
      id: 'conv-running'
    })

    expect(result).toContain('当前仍在执行任务')
    expect(result).toContain('停止任务')
    expect(result).toContain('新会话')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).not.toHaveBeenCalled()
  })

  it('blocks arbitrary messages while waiting confirmation and asks user to confirm or cancel', async () => {
    reduxServiceMock.select.mockImplementation(async () => ({
      ...defaultResearchClawState(),
      task: {
        ...defaultResearchClawState().task,
        status: 'waiting_confirmation',
        pendingConfirmation: '是否覆盖主文稿'
      }
    }))

    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('feishu', '顺便再加个导出功能', {
      id: 'conv-waiting'
    })

    expect(result).toContain('等待你的确认')
    expect(result).toContain('确认')
    expect(result).toContain('取消')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).not.toHaveBeenCalled()
  })

  it('shows help menu for help command', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')
    const result = await researchClawRemoteCommandService.processIncomingText('feishu', 'help', { id: 'conv-3' })

    expect(result).toContain('科研Claw 手机远控可用指令')
    expect(result).toContain('新会话 / 新建会话 [名称]')
    expect(result).toContain('停止任务')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).not.toHaveBeenCalled()
  })

  it('creates, lists, switches, and uses logical sessions inside one remote chat', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    const createResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '新会话 需求梳理', {
      id: 'conv-4'
    })
    expect(createResult).toContain('已在 EasyIdea 中切换到远控会话：需求梳理')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-4',
        logicalSessionKey: 'session-2',
        logicalSessionName: '需求梳理',
        action: 'create_session'
      }),
      undefined
    )

    const listResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '会话列表', {
      id: 'conv-4'
    })
    expect(listResult).toContain('1. 会话1')
    expect(listResult).toContain('2. 需求梳理（当前）')

    const dispatchResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '帮我整理实验设计', {
      id: 'conv-4'
    })
    expect(dispatchResult).toContain('2. 需求梳理')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-4',
        text: '帮我整理实验设计',
        logicalSessionKey: 'session-2',
        logicalSessionName: '需求梳理',
        action: 'message'
      })
    )

    windowServiceMock.dispatchResearchClawRemoteCommand.mockClear()
    const switchResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '切换会话 1', {
      id: 'conv-4'
    })
    expect(switchResult).toContain('已在 EasyIdea 中切换到远控会话：会话1')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-4',
        logicalSessionKey: 'session-1',
        logicalSessionName: '会话1',
        action: 'switch_session'
      }),
      undefined
    )

    const currentResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '当前会话', {
      id: 'conv-4'
    })
    expect(currentResult).toContain('当前远控会话：1. 会话1')

    await researchClawRemoteCommandService.processIncomingText('dingtalk', '继续刚才的任务', {
      id: 'conv-4'
    })
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-4',
        text: '继续刚才的任务',
        logicalSessionKey: 'session-1',
        logicalSessionName: '会话1',
        action: 'message'
      })
    )
  })

  it('creates a real blank session for plain 新建会话 command', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    const result = await researchClawRemoteCommandService.processIncomingText('dingtalk', '新建会话', {
      id: 'conv-plain'
    })

    expect(result).toContain('已在 EasyIdea 中切换到远控会话：会话2')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-plain',
        logicalSessionKey: 'session-2',
        logicalSessionName: '会话2',
        action: 'create_session'
      }),
      undefined
    )

    const currentResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '当前会话', {
      id: 'conv-plain'
    })
    expect(currentResult).toContain('当前远控会话：2. 会话2')
  })

  it('suppresses duplicate remote control commands in a short window', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    const firstResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '新建会话', {
      id: 'conv-dedupe'
    })
    const secondResult = await researchClawRemoteCommandService.processIncomingText('dingtalk', '新建会话', {
      id: 'conv-dedupe'
    })

    expect(firstResult).toContain('已在 EasyIdea 中切换到远控会话：会话2')
    expect(secondResult).toBe('')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledTimes(1)
  })

  it('reuses the recent reply for duplicated remote messages', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    const firstResult = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '查看当前有哪些项目',
      { id: 'conv-message' },
      { waitForRemoteExecution: true }
    )
    const secondResult = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '查看当前有哪些项目',
      { id: 'conv-message' },
      { waitForRemoteExecution: true }
    )

    expect(firstResult).toBe('远控回复：查看当前有哪些项目')
    expect(secondResult).toBe(firstResult)
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledTimes(1)
  })

  it('routes cancel to the pending remote question instead of old confirmation flow', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-question',
      logicalSessionKey: 'session-1',
      pendingQuestion: {
        protocolText: 'Q1\n1. 方案A\n2. 方案B',
        requestId: 'question-1'
      }
    })

    const result = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '取消',
      { id: 'conv-question' },
      { waitForRemoteExecution: true }
    )

    expect(result).toBe('远控回复：取消')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'message',
        conversationId: 'conv-question',
        logicalSessionKey: 'session-1',
        text: '取消'
      }),
      undefined
    )
  })

  it('routes confirm-like text to the pending remote question instead of reporting no confirmation', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-question-confirm',
      logicalSessionKey: 'session-1',
      pendingQuestion: {
        protocolText: 'Q1\n1. 方案A\n2. 方案B',
        requestId: 'question-2'
      }
    })

    const result = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '确认',
      { id: 'conv-question-confirm' },
      { waitForRemoteExecution: true }
    )

    expect(result).toBe('远控回复：确认')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'message',
        conversationId: 'conv-question-confirm',
        logicalSessionKey: 'session-1',
        text: '确认'
      }),
      undefined
    )
  })

  it('includes the pending remote question in status summary', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-status-question',
      logicalSessionKey: 'session-1',
      pendingQuestion: {
        protocolText: 'Q1\n1. 方案A\n2. 方案B',
        requestId: 'question-3'
      }
    })

    const result = await researchClawRemoteCommandService.buildStatusSummary('dingtalk', {
      id: 'conv-status-question'
    })

    expect(result).toContain('当前待答问题')
    expect(result).toContain('1. 方案A')
  })

  it('includes pending permission in status summary', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-status-permission',
      logicalSessionKey: 'session-1',
      pendingPermission: {
        protocolText: '科研Claw 当前正在等待权限确认。\n权限：Bash',
        requestId: 'permission-1'
      },
      pendingQuestion: null
    })

    const result = await researchClawRemoteCommandService.buildStatusSummary('dingtalk', {
      id: 'conv-status-permission'
    })

    expect(result).toContain('当前待确认权限')
    expect(result).toContain('权限：Bash')
  })

  it('routes confirm-like text to the pending permission', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-permission-confirm',
      logicalSessionKey: 'session-1',
      pendingPermission: {
        protocolText: '科研Claw 当前正在等待权限确认。\n权限：Bash',
        requestId: 'permission-2'
      },
      pendingQuestion: null
    })

    const result = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '确认',
      { id: 'conv-permission-confirm' },
      { waitForRemoteExecution: true }
    )

    expect(result).toBe('远控回复：确认')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'message',
        conversationId: 'conv-permission-confirm',
        logicalSessionKey: 'session-1',
        text: '确认'
      }),
      undefined
    )
  })

  it('routes cancel-like text to the pending permission', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-permission-cancel',
      logicalSessionKey: 'session-1',
      pendingPermission: {
        protocolText: '科研Claw 当前正在等待权限确认。\n权限：Bash',
        requestId: 'permission-3'
      },
      pendingQuestion: null
    })

    const result = await researchClawRemoteCommandService.processIncomingText(
      'dingtalk',
      '取消',
      { id: 'conv-permission-cancel' },
      { waitForRemoteExecution: true }
    )

    expect(result).toBe('远控回复：取消')
    expect(windowServiceMock.dispatchResearchClawRemoteCommandAndWait).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'message',
        conversationId: 'conv-permission-cancel',
        logicalSessionKey: 'session-1',
        text: '取消'
      }),
      undefined
    )
  })

  it('blocks arbitrary messages while waiting permission and asks user to confirm or cancel', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'feishu',
      conversationId: 'conv-permission-message',
      logicalSessionKey: 'session-1',
      pendingPermission: {
        protocolText: '科研Claw 当前正在等待权限确认。\n权限：Bash',
        requestId: 'permission-4'
      },
      pendingQuestion: null
    })

    const result = await researchClawRemoteCommandService.processIncomingText('feishu', '继续做下一个功能', {
      id: 'conv-permission-message'
    })

    expect(result).toContain('等待你的权限确认')
    expect(result).toContain('确认 / 取消')
    expect(windowServiceMock.dispatchResearchClawRemoteCommand).not.toHaveBeenCalled()
  })

  it('clears pending permission state when renderer reports it resolved', async () => {
    const { researchClawRemoteCommandService } = await import('@main/services/ResearchClawRemoteCommandService')

    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-permission-clear',
      logicalSessionKey: 'session-1',
      pendingPermission: {
        protocolText: '科研Claw 当前正在等待权限确认。\n权限：Bash',
        requestId: 'permission-5'
      },
      pendingQuestion: null
    })
    researchClawRemoteCommandService.syncPendingQuestionState({
      channel: 'dingtalk',
      conversationId: 'conv-permission-clear',
      logicalSessionKey: 'session-1',
      pendingPermission: null,
      pendingQuestion: null
    })

    const result = await researchClawRemoteCommandService.buildStatusSummary('dingtalk', {
      id: 'conv-permission-clear'
    })

    expect(result).not.toContain('当前待确认权限')
  })
})
