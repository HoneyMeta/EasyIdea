import { describe, expect, it } from 'vitest'

import {
  buildOpenCodePermissionToolCallId,
  buildOpenCodeSessionPermissionRules,
  normalizeOpenCodeToolName,
  resolveOpenCodePermissionDecision
} from '../permissions'

describe('OpenCode permission helpers', () => {
  it('normalizes known OpenCode tool names', () => {
    expect(normalizeOpenCodeToolName('bash')).toBe('Bash')
    expect(normalizeOpenCodeToolName('list')).toBe('LS')
    expect(normalizeOpenCodeToolName('webfetch')).toBe('WebFetch')
    expect(normalizeOpenCodeToolName('question')).toBe('Question')
    expect(normalizeOpenCodeToolName('multi_edit')).toBe('MultiEdit')
  })

  it('builds namespaced tool call ids from permission requests', () => {
    expect(
      buildOpenCodePermissionToolCallId({
        id: 'permission-1',
        permission: 'bash',
        sessionID: 'session-1',
        tool: { callID: 'call-1' }
      })
    ).toBe('session-1:call-1')

    expect(
      buildOpenCodePermissionToolCallId({
        id: 'permission-1',
        permission: 'bash',
        sessionID: 'session-1'
      })
    ).toBe('session-1:permission-1')
  })

  it('builds ask-first session permission rules for default mode', () => {
    expect(buildOpenCodeSessionPermissionRules({ permissionMode: 'default' })).toEqual(
      expect.arrayContaining([
        { action: 'ask', pattern: '*', permission: 'bash' },
        { action: 'ask', pattern: '*', permission: 'edit' },
        { action: 'ask', pattern: '*', permission: 'write' },
        { action: 'ask', pattern: '*', permission: 'webfetch' }
      ])
    )
  })

  it('adds allow overrides for acceptEdits session rules', () => {
    expect(buildOpenCodeSessionPermissionRules({ permissionMode: 'acceptEdits' })).toEqual(
      expect.arrayContaining([
        { action: 'allow', pattern: '*', permission: 'edit' },
        { action: 'allow', pattern: '*', permission: 'multiedit' },
        { action: 'allow', pattern: '*', permission: 'write' },
        { action: 'allow', pattern: 'mkdir *', permission: 'bash' },
        { action: 'ask', pattern: '*', permission: 'bash' }
      ])
    )
  })

  it('allows all permissions for bypassPermissions sessions', () => {
    expect(buildOpenCodeSessionPermissionRules({ permissionMode: 'bypassPermissions' })).toEqual([
      { action: 'allow', pattern: '*', permission: '*' }
    ])
  })

  it('uses always reply for bypassPermissions sessions', () => {
    const result = resolveOpenCodePermissionDecision({
      permissionMode: 'bypassPermissions',
      request: {
        id: 'permission-1',
        permission: 'edit',
        sessionID: 'session-1',
        metadata: { filepath: 'README.md' }
      }
    })

    expect(result.autoApprove).toBe(true)
    expect(result.replyOnAllow).toBe('always')
    expect(result.toolName).toBe('Edit')
    expect(result.toolInput).toEqual({ filepath: 'README.md' })
  })

  it('uses always reply for tools allowed by permission mode', () => {
    const result = resolveOpenCodePermissionDecision({
      permissionMode: 'acceptEdits',
      request: {
        id: 'permission-1',
        permission: 'write',
        sessionID: 'session-1',
        metadata: { filePath: 'README.md' }
      }
    })

    expect(result.autoApprove).toBe(true)
    expect(result.replyOnAllow).toBe('always')
    expect(result.toolName).toBe('Write')
  })

  it('auto-approves acceptEdits bash prefixes using permission patterns', () => {
    const result = resolveOpenCodePermissionDecision({
      permissionMode: 'acceptEdits',
      request: {
        id: 'permission-1',
        permission: 'bash',
        patterns: ['mkdir test-dir'],
        sessionID: 'session-1'
      }
    })

    expect(result.autoApprove).toBe(true)
    expect(result.replyOnAllow).toBe('always')
    expect(result.toolInput).toEqual({ command: 'mkdir test-dir' })
  })

  it('keeps manual approval as once reply when no auto-allow rule matches', () => {
    const result = resolveOpenCodePermissionDecision({
      permissionMode: 'default',
      request: {
        id: 'permission-1',
        permission: 'bash',
        patterns: ['git status'],
        sessionID: 'session-1'
      }
    })

    expect(result.autoApprove).toBe(false)
    expect(result.replyOnAllow).toBe('once')
    expect(result.toolName).toBe('Bash')
  })
})
