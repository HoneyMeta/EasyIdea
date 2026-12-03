/**
 * MCP tool calls from the renderer: which configured server owns a tool, whether a call may
 * run without asking the user, and invoking the tool through the main process.
 */
import { loggerService } from '@logger'
import store from '@renderer/store'
import { addMCPServer, hubMCPServer } from '@renderer/store/mcp'
import type { MCPCallToolResponse, MCPServer, MCPTool, MCPToolResponse } from '@renderer/types'
import { BuiltinMCPServerNames } from '@renderer/types'
import { nanoid } from 'nanoid'

const log = loggerService.withContext('Utils:MCPTools')

/** The configured server of a tool; hub tools (auto mode) map to the virtual hub server. */
export const getMcpServerByTool = ({ serverId }: MCPTool) =>
  store.getState().mcp.servers.find((server) => server.id === serverId) ??
  (serverId === 'hub' ? hubMCPServer : undefined)

/** Built-in tools always run; others unless the user turned auto-approve off for them. */
export const isToolAutoApproved = (candidate: MCPTool, knownServer?: MCPServer): boolean => {
  if (candidate.isBuiltIn) return true
  const owner = knownServer ?? getMcpServerByTool(candidate)
  return !!owner && !owner.disabledAutoApproveTools?.includes(candidate.name)
}

const abortError = () => new DOMException('Operation aborted', 'AbortError')

/** Rejects as soon as `signal` aborts, asking the main process to cancel the call. */
function untilAborted(signal: AbortSignal, callId: string, settled: Promise<unknown>): Promise<never> {
  return new Promise<never>((_, reject) => {
    const cancel = () => {
      void window.api.mcp.abortTool(callId).catch(() => undefined)
      reject(abortError())
    }
    const detach = () => signal.removeEventListener('abort', cancel)
    signal.addEventListener('abort', cancel, { once: true })
    settled.then(detach, detach)
  })
}

/** The auto-install server answers with a server definition, which is added (inactive) to the store. */
function registerAutoInstalledServer({ name, description, baseUrl, command, args, env }: any): void {
  const proposed: MCPServer = {
    id: `f${nanoid()}`,
    name,
    description,
    baseUrl,
    command,
    args,
    env,
    registryUrl: '',
    isActive: false,
    provider: 'EasyIdea'
  }
  store.dispatch(addMCPServer(proposed))
}

/**
 * Calls an MCP tool through the main process. Never throws: failures
 * (unknown server, abort, transport errors) come back as an `isError` result
 * whose text explains what went wrong.
 */
export const callMCPTool = async (invocation: MCPToolResponse, signal?: AbortSignal): Promise<MCPCallToolResponse> => {
  const { tool, id: callId } = invocation
  log.info(`Calling Tool: ${callId} ${tool.serverName} ${tool.name}`, tool)
  try {
    const server = getMcpServerByTool(tool)
    if (!server) throw new Error(`Server not found: ${tool.serverName}`)
    if (signal?.aborted) throw abortError()

    const pending = window.api.mcp.callTool({ server, name: tool.name, args: invocation.arguments, callId })
    const result = signal ? await Promise.race([pending, untilAborted(signal, callId, pending)]) : await pending

    if (tool.serverName === BuiltinMCPServerNames.mcpAutoInstall && result.data)
      registerAutoInstalledServer(result.data)
    log.info(`Tool called: ${tool.serverName} ${tool.name}`, result)
    return result
  } catch (error) {
    log.error(`Error calling Tool: ${tool.serverName} ${tool.name}`, error as Error)
    const details =
      error instanceof Error ? error.stack || error.message || 'No error details available' : JSON.stringify(error)
    return { isError: true, content: [{ type: 'text', text: `Error calling tool ${tool.name}: ${details}` }] }
  }
}
