import { describe, expect, it, vi } from 'vitest'

vi.mock('../OpenCodeConversationBridge', () => ({
  openCodeConversationBridge: {
    listSessions: vi.fn().mockResolvedValue([
      { id: 's-1', title: 'EasyIdea · module-chat · project-1 · default', time: { updated: 20 } },
      { id: 's-2', title: 'EasyIdea · module-chat · project-1 · default', time: { updated: 10 } },
      { id: 's-3', title: 'Other title', time: { updated: 30 } }
    ])
  }
}))

import { openCodeSurfaceSessionService } from '../OpenCodeSurfaceSessionService'

describe('OpenCodeSurfaceSessionService', () => {
  it('filters sessions by deterministic surface title prefix', async () => {
    const sessions = await openCodeSurfaceSessionService.listSessions('module-chat', {
      projectId: 'project-1',
      scopeKey: 'default',
      workingDirectory: 'F:/tmp/project'
    })

    expect(sessions.map((session) => session.id)).toEqual(['s-1', 's-2'])
    expect(
      openCodeSurfaceSessionService.buildSessionTitle('module-chat', { projectId: 'project-1', scopeKey: 'default' })
    ).toBe('EasyIdea · module-chat · project-1 · default')
  })
})
