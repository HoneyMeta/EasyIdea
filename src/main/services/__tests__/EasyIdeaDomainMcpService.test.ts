import { EASYIDEA_DOMAIN_SESSION_ARG } from '@shared/easyideaDomainMcp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { EasyIdeaDomainMcpService, pickPendingDomainToolCall } from '../EasyIdeaDomainMcpService'

const sendMock = vi.hoisted(() => vi.fn())

vi.mock('@main/services/WindowService', () => ({
  windowService: {
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: sendMock } })
  }
}))

/** 走真实的 MCP tools/call 处理器，拿到发往渲染进程的执行请求 */
async function callTool(
  service: EasyIdeaDomainMcpService,
  args: Record<string, unknown>,
  headers: Record<string, string> = {}
) {
  const server = service.createServer()
  const handler = (server as any)._requestHandlers.get('tools/call')
  const pending = service.runWithRequestHeaders(headers, () =>
    handler(
      { method: 'tools/call', params: { name: 'datahub_list_items', arguments: args } },
      { signal: new AbortController().signal }
    )
  )
  await vi.waitFor(() => expect(sendMock).toHaveBeenCalled())
  const request = sendMock.mock.calls.at(-1)?.[1]
  service.resolveRendererRequest({ requestId: request.requestId, success: true, payload: { ok: true } })
  await pending
  return request
}

describe('EasyIdeaDomainMcpService tool call context', () => {
  beforeEach(() => {
    sendMock.mockReset()
  })

  it('resolves module and session from the OpenCode session id the plugin attaches', async () => {
    const service = new EasyIdeaDomainMcpService()
    service.registerSessionContext('ses_writing', {
      moduleKey: 'writing',
      projectId: 'project-1',
      surface: 'module-chat',
      surfaceSessionKey: 'module-chat:project-1:writing:default'
    })

    const request = await callTool(
      service,
      { [EASYIDEA_DOMAIN_SESSION_ARG]: 'ses_writing', limit: 5 },
      { 'x-ei-project-id': 'project-1', 'x-ei-session-surface': 'module-chat' }
    )

    expect(request).toMatchObject({
      kind: 'invoke_tool',
      moduleKey: 'writing',
      projectId: 'project-1',
      sessionId: 'ses_writing',
      surface: 'module-chat',
      surfaceSessionKey: 'module-chat:project-1:writing:default',
      toolArgs: { limit: 5 }
    })
    expect(request.toolArgs).not.toHaveProperty(EASYIDEA_DOMAIN_SESSION_ARG)
  })

  it('follows the latest turn when the same session is continued in another module', async () => {
    const service = new EasyIdeaDomainMcpService()
    service.registerSessionContext('ses_1', { moduleKey: 'datahub', projectId: 'project-1', surface: 'module-chat' })
    service.registerSessionContext('ses_1', { moduleKey: 'writing', projectId: 'project-1', surface: 'module-chat' })

    const request = await callTool(service, { [EASYIDEA_DOMAIN_SESSION_ARG]: 'ses_1' })

    expect(request.moduleKey).toBe('writing')
  })

  it('uses the latest turn of the same project for an unregistered (subagent) session', async () => {
    const service = new EasyIdeaDomainMcpService()
    service.registerSessionContext('ses_other_project', { moduleKey: 'coding', projectId: 'project-2' })
    service.registerSessionContext('ses_parent', { moduleKey: 'datahub', projectId: 'project-1' })

    const request = await callTool(
      service,
      { [EASYIDEA_DOMAIN_SESSION_ARG]: 'ses_child' },
      { 'x-ei-project-id': 'project-1' }
    )

    expect(request).toMatchObject({ moduleKey: 'datahub', projectId: 'project-1', sessionId: 'ses_parent' })
  })

  it('falls back to the request headers when the plugin did not tag the call', async () => {
    const service = new EasyIdeaDomainMcpService()

    const request = await callTool(
      service,
      { limit: 1 },
      { 'x-ei-module-key': 'idea', 'x-ei-project-id': 'project-9', 'x-ei-session-id': 'ses_header' }
    )

    expect(request).toMatchObject({ moduleKey: 'idea', projectId: 'project-9', sessionId: 'ses_header' })
  })
})

describe('EasyIdeaDomainMcpService skip stuck tool', () => {
  beforeEach(() => {
    sendMock.mockReset()
  })

  it('ends the stuck call with a "user skipped" tool error and ignores the late renderer reply', async () => {
    const service = new EasyIdeaDomainMcpService()
    service.registerSessionContext('ses_refs', {
      moduleKey: 'references',
      projectId: 'project-1',
      surface: 'module-chat',
      surfaceSessionKey: 'module-chat:project-1:references:default'
    })
    const server = service.createServer()
    const handler = (server as any)._requestHandlers.get('tools/call')
    const pending = handler(
      {
        method: 'tools/call',
        params: { name: 'references_add', arguments: { [EASYIDEA_DOMAIN_SESSION_ARG]: 'ses_refs', title: 'x' } }
      },
      { signal: new AbortController().signal }
    )
    await vi.waitFor(() => expect(sendMock).toHaveBeenCalled())
    const request = sendMock.mock.calls.at(-1)?.[1]

    expect(service.skipPendingTool({ surfaceSessionKey: 'other', toolName: 'easyidea-domain_references_add' })).toEqual(
      {
        skipped: true,
        toolName: 'references_add'
      }
    )
    await expect(pending).rejects.toThrow(/用户在界面上跳过了这一步/)

    // 渲染进程之后才回话：已经没有挂起项，直接忽略
    expect(() =>
      service.resolveRendererRequest({ requestId: request.requestId, success: true, payload: { ok: true } })
    ).not.toThrow()
    expect(service.skipPendingTool({ toolName: 'references_add' })).toEqual({ skipped: false })
  })
})

describe('pickPendingDomainToolCall', () => {
  const calls = [
    { requestId: 'a', toolName: 'references_add', surfaceSessionKey: 's1', startedAt: 2 },
    { requestId: 'b', toolName: 'writing_compile_latex', surfaceSessionKey: 's2', startedAt: 1 },
    { requestId: 'c', toolName: 'references_add', surfaceSessionKey: 's2', startedAt: 3 }
  ]

  it('prefers the same conversation, then the tool name, then a lone call', () => {
    expect(pickPendingDomainToolCall(calls, { surfaceSessionKey: 's2', toolName: 'references_add' })?.requestId).toBe(
      'c'
    )
    expect(pickPendingDomainToolCall(calls, { surfaceSessionKey: 's2', toolName: 'bash' })?.requestId).toBe('b')
    expect(pickPendingDomainToolCall(calls, { toolName: 'easyidea-domain_references_add' })?.requestId).toBe('a')
    expect(pickPendingDomainToolCall(calls, { toolName: 'bash' })).toBeNull()
    expect(pickPendingDomainToolCall([calls[1]], { toolName: 'bash' })?.requestId).toBe('b')
  })
})
