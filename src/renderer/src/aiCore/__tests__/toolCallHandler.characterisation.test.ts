/**
 * Characterisation of the tool-call relay ApiService uses for OpenCode tool events: provider-executed
 * calls, their results (with images from MCP-style output) and errors. Recorded on the code inherited
 * from the fork.
 */
import { describe, expect, it } from 'vitest'

import { ToolCallChunkHandler } from '../chunk/handleToolCallChunk'

function relay(mcpTools: any[] = []) {
  const chunks: unknown[] = []
  const handler = new ToolCallChunkHandler((chunk) => chunks.push(chunk), mcpTools)
  return { chunks, handler }
}

describe('ToolCallChunkHandler (recorded)', () => {
  it('a provider-executed call and its result', () => {
    const { chunks, handler } = relay()
    const common = { toolCallId: 'call-1', toolName: 'read_file', input: { path: 'a.md' }, providerExecuted: true }
    handler.handleToolCall({ type: 'tool-call', ...common } as any)
    handler.handleToolResult({ type: 'tool-result', ...common, output: { text: 'contents' } } as any)
    // a second result for the same call finds nothing left
    handler.handleToolResult({ type: 'tool-result', ...common, output: 'again' } as any)
    expect(chunks).toMatchSnapshot()
  })

  it('a result with images in MCP content', () => {
    const { chunks, handler } = relay()
    const common = { toolCallId: 'call-img', toolName: 'screenshot', input: {}, providerExecuted: true }
    handler.handleToolCall({ type: 'tool-call', ...common } as any)
    handler.handleToolResult({
      type: 'tool-result',
      ...common,
      output: {
        content: [
          { type: 'text', text: 'here' },
          { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' },
          { type: 'image', data: 'REVG' }
        ]
      }
    } as any)
    expect(chunks).toMatchSnapshot()
  })

  it('a failing call', () => {
    const { chunks, handler } = relay()
    const common = { toolCallId: 'call-err', toolName: 'bash', input: { cmd: 'x' }, providerExecuted: true }
    handler.handleToolCall({ type: 'tool-call', ...common } as any)
    handler.handleToolError({ type: 'tool-error', ...common, error: 'exit 1' } as any)
    handler.handleToolError({ type: 'tool-error', ...common, error: 'late' } as any)
    expect(chunks).toMatchSnapshot()
  })

  it('builtin, MCP and unknown tools when the client runs them', () => {
    const mcpTool = { id: 'srv__search', name: 'search', serverId: 'srv', serverName: 'Server', type: 'mcp' }
    const { chunks, handler } = relay([mcpTool])
    handler.handleToolCall({ type: 'tool-call', toolCallId: 'b1', toolName: 'builtin_web', input: 1 } as any)
    handler.handleToolCall({ type: 'tool-call', toolCallId: 'm1', toolName: 'srv__search', input: 2 } as any)
    handler.handleToolCall({ type: 'tool-call', toolCallId: 'u1', toolName: 'other', input: 3 } as any)
    handler.handleToolResult({
      type: 'tool-result',
      toolCallId: 'm1',
      toolName: 'srv__search',
      input: 2,
      output: 'ok'
    } as any)
    handler.handleToolResult({
      type: 'tool-result',
      toolCallId: 'b1',
      toolName: 'builtin_web',
      input: 1,
      output: 'ok'
    } as any)
    handler.handleToolResult({
      type: 'tool-result',
      toolCallId: 'u1',
      toolName: 'other',
      input: 3,
      output: 'ok'
    } as any)
    expect(chunks).toMatchSnapshot()
  })

  it('calls are shared between handlers until they finish', () => {
    const first = relay()
    const second = relay()
    const common = { toolCallId: 'shared-1', toolName: 'grep', input: {}, providerExecuted: true }
    first.handler.handleToolCall({ type: 'tool-call', ...common } as any)
    second.handler.handleToolResult({ type: 'tool-result', ...common, output: 'found' } as any)
    expect({ first: first.chunks, second: second.chunks }).toMatchSnapshot()
  })

  it('ignores calls without an id or a name', () => {
    const { chunks, handler } = relay()
    handler.handleToolCall({ type: 'tool-call', toolCallId: '', toolName: 'x', input: {} } as any)
    handler.handleToolCall({ type: 'tool-call', toolCallId: 'y', toolName: '', input: {} } as any)
    handler.handleToolResult({ type: 'tool-result', toolCallId: '', toolName: 'x', input: {}, output: 1 } as any)
    expect(chunks).toEqual([])
  })
})
