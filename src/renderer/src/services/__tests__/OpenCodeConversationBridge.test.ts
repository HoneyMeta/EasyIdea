import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildOpenCodeModelId, OpenCodeConversationBridge } from '../OpenCodeConversationBridge'

vi.mock('@logger', () => ({
  loggerService: {
    withContext: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn()
    })
  }
}))

describe('OpenCodeConversationBridge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
  })

  it('captures an early error event emitted before start resolves', async () => {
    let onEvent: ((payload: any) => void) | undefined
    const abortMock = vi.fn().mockResolvedValue(undefined)

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: abortMock,
          onEvent: (callback: (payload: any) => void) => {
            onEvent = callback
            return () => {
              onEvent = undefined
            }
          },
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => {
            onEvent?.({ requestId: input.requestId, type: 'error', error: 'boom' })
            return input.requestId
          })
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()

    await expect(
      bridge.generate({
        messages: [{ role: 'user', content: 'hello' }],
        modelId: 'test-model',
        systemPrompt: 'test-system'
      })
    ).rejects.toThrow('boom')
  })

  it('forwards OpenCode todo events to the active request callback', async () => {
    let onEvent: ((payload: any) => void) | undefined
    const receivedEvents: any[] = []

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: vi.fn().mockResolvedValue(undefined),
          onEvent: (callback: (payload: any) => void) => {
            onEvent = callback
            return () => {
              onEvent = undefined
            }
          },
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => {
            onEvent?.({ requestId: input.requestId, type: 'started', conversationKey: 'conversation-1' })
            onEvent?.({
              requestId: input.requestId,
              type: 'todo',
              sessionId: 'session-1',
              todos: [{ content: '读取导图', status: 'in_progress' }]
            })
            onEvent?.({ requestId: input.requestId, type: 'complete', sessionId: 'session-1', text: 'done' })
            return input.requestId
          })
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()

    await expect(
      bridge.generate({
        messages: [{ role: 'user', content: 'hello' }],
        modelId: 'test-model',
        onEvent: (event) => receivedEvents.push(event),
        systemPrompt: 'test-system'
      })
    ).resolves.toEqual({ sessionId: 'session-1', text: 'done' })

    expect(receivedEvents).toContainEqual(
      expect.objectContaining({
        type: 'todo',
        todos: [{ content: '读取导图', status: 'in_progress' }]
      })
    )
  })

  it('accumulates delta-only text events locally and flushes them by frame', async () => {
    let onEvent: ((payload: any) => void) | undefined
    const onText = vi.fn()

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: vi.fn().mockResolvedValue(undefined),
          onEvent: (callback: (payload: any) => void) => {
            onEvent = callback
            return () => {
              onEvent = undefined
            }
          },
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => {
            onEvent?.({ requestId: input.requestId, type: 'started', conversationKey: 'conversation-1' })
            onEvent?.({ requestId: input.requestId, type: 'text-delta', delta: 'hello' })
            onEvent?.({ requestId: input.requestId, type: 'text-delta', delta: ' world' })
            return input.requestId
          })
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()
    const promise = bridge.generate({
      messages: [{ role: 'user', content: 'hello' }],
      modelId: 'test-model',
      onText,
      systemPrompt: 'test-system'
    })

    await Promise.resolve()
    expect(onText).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(16)
    expect(onText).toHaveBeenCalledTimes(1)
    expect(onText).toHaveBeenLastCalledWith('hello world')

    const requestId = vi.mocked(window.api.openCodeConversation.start).mock.calls[0]?.[0]?.requestId
    onEvent?.({ requestId, type: 'complete', sessionId: 'session-1', text: 'hello world' })

    await expect(promise).resolves.toEqual({ sessionId: 'session-1', text: 'hello world' })
    expect(onText).toHaveBeenCalledTimes(1)
  })

  it('parses structured OpenCode error details for downstream UI handling', async () => {
    let onEvent: ((payload: any) => void) | undefined

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: vi.fn().mockResolvedValue(undefined),
          onEvent: (callback: (payload: any) => void) => {
            onEvent = callback
            return () => {
              onEvent = undefined
            }
          },
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => {
            onEvent?.({
              requestId: input.requestId,
              type: 'error',
              error:
                'Payment Required: 今日免费试用额度已用完，请明天再试或立即订阅。\nstatus: 402\nretryable: false\nresponse: {"error":"DAILY_TRIAL_QUOTA_EXCEEDED","message":"今日免费试用额度已用完，请明天再试或立即订阅。"}\nmetadata: {"url":"http://127.0.0.1:4507/api/easyidea/chat/completions"}'
            })
            return input.requestId
          })
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()

    try {
      await bridge.generate({
        messages: [{ role: 'user', content: 'hello' }],
        modelId: 'test-model',
        systemPrompt: 'test-system'
      })
      throw new Error('Expected generate() to reject')
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
      expect((error as any).statusCode).toBe(402)
      expect((error as any).retryable).toBe(false)
      expect((error as any).errorCode).toBe('DAILY_TRIAL_QUOTA_EXCEEDED')
      expect((error as any).userMessage).toBe('今日免费试用额度已用完，请明天再试或立即订阅。')
      expect((error as any).responseJson).toEqual({
        error: 'DAILY_TRIAL_QUOTA_EXCEEDED',
        message: '今日免费试用额度已用完，请明天再试或立即订阅。'
      })
      expect((error as any).metadata).toEqual({
        url: 'http://127.0.0.1:4507/api/easyidea/chat/completions'
      })
    }
  })

  it('builds qualified OpenCode model ids', () => {
    expect(buildOpenCodeModelId('deepseek-chat', 'siliconflow')).toBe('siliconflow:deepseek-chat')
    expect(buildOpenCodeModelId('openrouter:deepseek/deepseek-chat', 'siliconflow')).toBe(
      'openrouter:deepseek/deepseek-chat'
    )
    expect(buildOpenCodeModelId('deepseek-chat', '')).toBe('deepseek-chat')
  })

  it('rejects instead of hanging when no event ever arrives', async () => {
    const abortMock = vi.fn().mockResolvedValue(undefined)

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: abortMock,
          onEvent: vi.fn(() => () => undefined),
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => input.requestId)
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()
    const promise = bridge.generate({
      messages: [{ role: 'user', content: 'hello' }],
      modelId: 'test-model',
      systemPrompt: 'test-system'
    })
    const rejection = expect(promise).rejects.toThrow('Timed out waiting for OpenCode conversation events')

    await vi.advanceTimersByTimeAsync(30_000)

    await rejection
    expect(abortMock).toHaveBeenCalledTimes(1)
  })
  it('does not timeout after an early started event while completion is still pending', async () => {
    let onEvent: ((payload: any) => void) | undefined
    const abortMock = vi.fn().mockResolvedValue(undefined)

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: abortMock,
          onEvent: (callback: (payload: any) => void) => {
            onEvent = callback
            return () => {
              onEvent = undefined
            }
          },
          reset: vi.fn(),
          start: vi.fn().mockImplementation(async (input: { requestId: string }) => {
            onEvent?.({ requestId: input.requestId, type: 'started', conversationKey: 'conversation-1' })
            setTimeout(() => {
              onEvent?.({
                requestId: input.requestId,
                type: 'complete',
                sessionId: 'session-1',
                text: 'done'
              })
            }, 31_000)
            return input.requestId
          })
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()
    const promise = bridge.generate({
      messages: [{ role: 'user', content: 'hello' }],
      modelId: 'test-model',
      systemPrompt: 'test-system'
    })

    await vi.advanceTimersByTimeAsync(31_000)

    await expect(promise).resolves.toEqual({ sessionId: 'session-1', text: 'done' })
    expect(abortMock).not.toHaveBeenCalled()
  })

  it('delegates session bootstrap and question replies to the preload bridge', async () => {
    const ensureSessionMock = vi.fn().mockResolvedValue({
      conversationKey: 'conversation-1',
      sessionId: 'session-1'
    })
    const getSessionDiffMock = vi.fn().mockResolvedValue([
      {
        additions: 1,
        deletions: 0,
        file: 'src/a.ts',
        patch: '@@ -1 +1 @@\n+const a = 1',
        status: 'modified'
      }
    ])
    const listSessionsMock = vi.fn().mockResolvedValue([{ id: 'session-1' }])
    const listMessagesMock = vi.fn().mockResolvedValue([{ info: { id: 'msg-1' }, parts: [] }])
    const getSessionMock = vi.fn().mockResolvedValue({ id: 'session-1', title: 'Test Session' })
    const compactSessionMock = vi.fn().mockResolvedValue(true)
    const revertSessionMock = vi.fn().mockResolvedValue({ id: 'session-1', revert: { messageID: 'msg-1' } })
    const unrevertSessionMock = vi.fn().mockResolvedValue({ id: 'session-1', revert: null })
    const replyQuestionMock = vi.fn().mockResolvedValue(undefined)
    const sendFollowupMock = vi.fn().mockResolvedValue({ sessionId: 'session-1' })

    Object.assign(window, {
      api: {
        openCodeConversation: {
          abort: vi.fn(),
          compactSession: compactSessionMock,
          ensureSession: ensureSessionMock,
          getSession: getSessionMock,
          getSessionDiff: getSessionDiffMock,
          listMessages: listMessagesMock,
          listSessions: listSessionsMock,
          onEvent: vi.fn(() => () => undefined),
          replyPermission: vi.fn(),
          replyQuestion: replyQuestionMock,
          reset: vi.fn(),
          revertSession: revertSessionMock,
          sendFollowup: sendFollowupMock,
          start: vi.fn(),
          unrevertSession: unrevertSessionMock
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()

    await expect(bridge.ensureSession({ modelId: 'test-model' })).resolves.toEqual({
      conversationKey: 'conversation-1',
      sessionId: 'session-1'
    })

    await expect(bridge.listSessions({ workingDirectory: 'F:/tmp/project' })).resolves.toEqual([{ id: 'session-1' }])
    await expect(bridge.getSession({ sessionId: 'session-1' })).resolves.toEqual({
      id: 'session-1',
      title: 'Test Session'
    })
    await expect(
      bridge.getSessionDiff({ sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    ).resolves.toEqual([
      {
        additions: 1,
        deletions: 0,
        file: 'src/a.ts',
        patch: '@@ -1 +1 @@\n+const a = 1',
        status: 'modified'
      }
    ])
    await expect(bridge.listMessages({ sessionId: 'session-1' })).resolves.toEqual([
      { info: { id: 'msg-1' }, parts: [] }
    ])
    await expect(
      bridge.compactSession({
        modelId: 'provider:model',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toBe(true)
    await expect(
      bridge.revertSession({
        messageId: 'msg-1',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ id: 'session-1', revert: { messageID: 'msg-1' } })
    await expect(
      bridge.unrevertSession({
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ id: 'session-1', revert: null })

    await bridge.replyQuestion({
      requestId: 'question-1',
      answers: [['继续']],
      workingDirectory: 'F:/tmp/project'
    })
    await expect(
      bridge.sendFollowup({
        conversationKey: 'conversation-1',
        messages: [{ role: 'user', content: 'continue' }],
        modelId: 'provider:model',
        sessionId: 'session-1',
        workingDirectory: 'F:/tmp/project'
      })
    ).resolves.toEqual({ sessionId: 'session-1' })

    expect(ensureSessionMock).toHaveBeenCalledWith({ modelId: 'test-model' })
    expect(listSessionsMock).toHaveBeenCalledWith({ workingDirectory: 'F:/tmp/project' })
    expect(listMessagesMock).toHaveBeenCalledWith({ sessionId: 'session-1' })
    expect(compactSessionMock).toHaveBeenCalledWith({
      modelId: 'provider:model',
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    })
    expect(getSessionMock).toHaveBeenCalledWith({ sessionId: 'session-1' })
    expect(getSessionDiffMock).toHaveBeenCalledWith({ sessionId: 'session-1', workingDirectory: 'F:/tmp/project' })
    expect(revertSessionMock).toHaveBeenCalledWith({
      messageId: 'msg-1',
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    })
    expect(unrevertSessionMock).toHaveBeenCalledWith({
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    })
    expect(replyQuestionMock).toHaveBeenCalledWith({
      requestId: 'question-1',
      answers: [['继续']],
      workingDirectory: 'F:/tmp/project'
    })
    expect(sendFollowupMock).toHaveBeenCalledWith({
      conversationKey: 'conversation-1',
      messages: [{ role: 'user', content: 'continue' }],
      modelId: 'provider:model',
      sessionId: 'session-1',
      workingDirectory: 'F:/tmp/project'
    })
  })

  it('throws a clear error when the session diff preload method is missing', async () => {
    Object.assign(window, {
      api: {
        openCodeConversation: {
          onEvent: vi.fn(() => () => undefined)
        }
      }
    })

    const bridge = new OpenCodeConversationBridge()

    await expect(bridge.getSessionDiff({ sessionId: 'session-1' })).rejects.toThrow(
      'OpenCode getSessionDiff bridge is unavailable'
    )
  })
})
