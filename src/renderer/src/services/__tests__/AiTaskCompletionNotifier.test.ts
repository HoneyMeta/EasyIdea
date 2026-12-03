import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/store', () => ({
  default: { getState: () => ({ settings: { notification: {} } }) }
}))
vi.mock('@renderer/services/NotificationService', () => ({
  NotificationService: { getInstance: vi.fn() }
}))

import {
  AI_TASK_OPEN_MODULE_ACTION,
  buildAiTaskNotification,
  buildModuleRoutePath,
  isAiTaskNotificationEnabled,
  shouldNotifyAiTaskCompletion
} from '../AiTaskCompletionNotifier'

const referencesChat = {
  surface: 'module-chat',
  projectId: 'p1',
  moduleKey: 'references'
}

describe('shouldNotifyAiTaskCompletion', () => {
  const base = {
    context: referencesChat,
    durationMs: 10 * 60_000,
    windowFocused: true,
    routePath: '/project/p1/references',
    enabled: true
  }

  it('stays quiet while the user is watching the module, or for short replies', () => {
    expect(shouldNotifyAiTaskCompletion(base)).toBe(false)
    expect(shouldNotifyAiTaskCompletion({ ...base, routePath: '/project/p1/references/view/r1' })).toBe(false)
    expect(shouldNotifyAiTaskCompletion({ ...base, windowFocused: false, durationMs: 20_000 })).toBe(false)
  })

  it('notifies when the window is in the background or the user moved to another module', () => {
    expect(shouldNotifyAiTaskCompletion({ ...base, windowFocused: false })).toBe(true)
    expect(shouldNotifyAiTaskCompletion({ ...base, routePath: '/project/p1/writing' })).toBe(true)
  })

  it('respects the setting and ignores the home assistant (it has its own notification)', () => {
    expect(shouldNotifyAiTaskCompletion({ ...base, windowFocused: false, enabled: false })).toBe(false)
    expect(shouldNotifyAiTaskCompletion({ ...base, windowFocused: false, context: { surface: 'assistant' } })).toBe(
      false
    )
    expect(shouldNotifyAiTaskCompletion({ ...base, windowFocused: false, context: { surface: 'research-claw' } })).toBe(
      true
    )
  })
})

describe('buildAiTaskNotification', () => {
  it('links back to the module and summarizes the reply', () => {
    const notification = buildAiTaskNotification({
      context: referencesChat,
      durationMs: 12 * 60_000,
      status: 'success',
      text: '## 结果\n\n已把 **3 篇**文献加入文献库。'
    })
    expect(notification.actionKey).toBe(AI_TASK_OPEN_MODULE_ACTION)
    expect(notification.meta).toEqual({ path: '/project/p1/references' })
    expect(notification.channel).toBe('system')
    expect(notification.message).toBe('结果 已把 3 篇文献加入文献库。')
  })

  it('has no route for the Claw window and defaults the setting to on', () => {
    expect(buildModuleRoutePath({ surface: 'research-claw', projectId: 'p1' })).toBeNull()
    expect(isAiTaskNotificationEnabled()).toBe(true)
  })
})
