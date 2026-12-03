import path from 'node:path'

import { loggerService } from '@logger'
import { remoteWorkspaceService } from '@main/services/remoteWorkspace/RemoteWorkspaceService'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

import { replaceWithFuzzyMatch } from './filesystem/fuzzyEdit'

const logger = loggerService.withContext('MCP:RemoteWorkspaceServer')

type ToolResponse = {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

type RemoteTreeNode = {
  externalPath: string
  type: 'file' | 'folder' | 'hint'
  children?: RemoteTreeNode[]
}

function serialize(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

function ok(value: unknown): ToolResponse {
  return {
    content: [{ type: 'text', text: serialize(value) }]
  }
}

function error(message: string): ToolResponse {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true
  }
}

function getActiveProfile() {
  const profile = remoteWorkspaceService.getActiveRemoteProfile()
  if (!profile) {
    throw new Error('当前没有激活的远端 coding workspace')
  }
  return profile
}

function normalizeRemotePath(profileRoot: string, candidate?: string): string {
  const normalizedCandidate = (candidate || '').replace(/\\/g, '/').trim()
  if (!normalizedCandidate) {
    return path.posix.normalize(profileRoot)
  }
  if (normalizedCandidate.startsWith('/') || normalizedCandidate.startsWith('~')) {
    return path.posix.normalize(normalizedCandidate)
  }
  return path.posix.normalize(path.posix.join(profileRoot, normalizedCandidate))
}

function collectPaths(nodes: RemoteTreeNode[], result: string[] = []): string[] {
  for (const node of nodes) {
    if (node.type === 'file') {
      result.push(node.externalPath)
    }
    if (node.children?.length) {
      collectPaths(node.children, result)
    }
  }
  return result
}

function globToRegExp(pattern: string): RegExp {
  let expression = '^'
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]
    const next = pattern[index + 1]

    if (char === '*' && next === '*') {
      expression += '.*'
      index += 1
      continue
    }

    if (char === '*') {
      expression += '[^/]*'
      continue
    }

    if (char === '?') {
      expression += '[^/]'
      continue
    }

    if ('\\.^$+{}[]()|'.includes(char)) {
      expression += `\\${char}`
      continue
    }

    expression += char
  }
  expression += '$'
  return new RegExp(expression)
}

export class RemoteWorkspaceServer {
  public server: Server

  constructor() {
    this.server = new Server(
      {
        name: 'remote-workspace-server',
        version: '1.0.0'
      },
      {
        capabilities: {
          tools: {}
        }
      }
    )

    this.initialize()
  }

  private initialize() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'ls',
          description: '列出当前远端 coding workspace 中某个目录下的直接条目。',
          inputSchema: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '相对或绝对远端路径，默认工作区根目录。' }
            }
          }
        },
        {
          name: 'glob',
          description: '按 glob 模式查找当前远端 coding workspace 中的文件。',
          inputSchema: {
            type: 'object',
            properties: {
              pattern: { type: 'string', description: '例如 src/**/*.ts' },
              basePath: { type: 'string', description: '相对或绝对远端路径，默认工作区根目录。' }
            },
            required: ['pattern']
          }
        },
        {
          name: 'read',
          description: '读取远端文件内容。',
          inputSchema: {
            type: 'object',
            properties: {
              path: { type: 'string' }
            },
            required: ['path']
          }
        },
        {
          name: 'write',
          description: '写入远端文件内容。',
          inputSchema: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              content: { type: 'string' }
            },
            required: ['path', 'content']
          }
        },
        {
          name: 'edit',
          description: '基于 oldString -> newString 编辑远端文件。',
          inputSchema: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              oldString: { type: 'string' },
              newString: { type: 'string' },
              replaceAll: { type: 'boolean' }
            },
            required: ['path', 'oldString', 'newString']
          }
        },
        {
          name: 'delete',
          description: '删除远端文件或目录。',
          inputSchema: {
            type: 'object',
            properties: {
              path: { type: 'string' }
            },
            required: ['path']
          }
        },
        {
          name: 'terminal_exec',
          description: '在远端工作区中同步执行命令。',
          inputSchema: {
            type: 'object',
            properties: {
              command: { type: 'string' },
              cwd: { type: 'string' },
              timeoutMs: { type: 'number' }
            },
            required: ['command']
          }
        },
        {
          name: 'terminal_background',
          description: '在远端工作区中后台执行命令并返回终端会话 ID。',
          inputSchema: {
            type: 'object',
            properties: {
              command: { type: 'string' },
              id: { type: 'string' },
              cwd: { type: 'string' },
              timeoutMs: { type: 'number' }
            },
            required: ['command']
          }
        },
        {
          name: 'terminal_read',
          description: '读取远端后台终端输出。',
          inputSchema: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              lastN: { type: 'number' }
            },
            required: ['id']
          }
        },
        {
          name: 'terminal_kill',
          description: '停止远端后台终端。',
          inputSchema: {
            type: 'object',
            properties: {
              id: { type: 'string' }
            },
            required: ['id']
          }
        }
      ]
    }))

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        const profile = getActiveProfile()
        const workspaceRoot = profile.remoteConfig.remoteRoot
        const args = (request.params.arguments || {}) as Record<string, any>

        switch (request.params.name) {
          case 'ls': {
            const dirPath = normalizeRemotePath(workspaceRoot, args.path)
            const entries = await remoteWorkspaceService.listDirectory({ profileId: profile.id, dirPath })
            return ok({ path: dirPath, entries })
          }
          case 'glob': {
            const basePath = normalizeRemotePath(workspaceRoot, args.basePath)
            const tree = (await remoteWorkspaceService.getDirectoryStructureAll({
              profileId: profile.id,
              dirPath: basePath
            })) as RemoteTreeNode[]
            const pattern = String(args.pattern || '')
            const matcher = globToRegExp(pattern)
            const matches = collectPaths(tree).filter((itemPath) => {
              const relativePath = itemPath.startsWith(basePath)
                ? itemPath.slice(basePath.length).replace(/^\//, '')
                : itemPath
              return matcher.test(relativePath)
            })
            return ok(matches)
          }
          case 'read': {
            const filePath = normalizeRemotePath(workspaceRoot, args.path)
            const content = await remoteWorkspaceService.readFile({ profileId: profile.id, filePath })
            return ok(content)
          }
          case 'write': {
            const filePath = normalizeRemotePath(workspaceRoot, args.path)
            await remoteWorkspaceService.writeFile({
              profileId: profile.id,
              filePath,
              content: String(args.content || '')
            })
            return ok({ success: true, path: filePath })
          }
          case 'edit': {
            const filePath = normalizeRemotePath(workspaceRoot, args.path)
            const content = await remoteWorkspaceService.readFile({ profileId: profile.id, filePath })
            const nextContent = replaceWithFuzzyMatch(
              content,
              String(args.oldString || ''),
              String(args.newString || ''),
              Boolean(args.replaceAll)
            )
            await remoteWorkspaceService.writeFile({ profileId: profile.id, filePath, content: nextContent })
            return ok({ success: true, path: filePath })
          }
          case 'delete': {
            const targetPath = normalizeRemotePath(workspaceRoot, args.path)
            await remoteWorkspaceService.deletePath({ profileId: profile.id, path: targetPath })
            return ok({ success: true, path: targetPath })
          }
          case 'terminal_exec': {
            const cwd = normalizeRemotePath(workspaceRoot, args.cwd)
            const result = await remoteWorkspaceService.execCommand(profile.id, String(args.command || ''), {
              cwd,
              timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined
            })
            return ok(result)
          }
          case 'terminal_background': {
            const terminalId = String(args.id || `remote-mcp-${Date.now().toString(36)}`)
            const cwd = normalizeRemotePath(workspaceRoot, args.cwd)
            await remoteWorkspaceService.createTerminal({ profileId: profile.id, id: terminalId, cwd })
            const result = await remoteWorkspaceService.execTerminal({
              profileId: profile.id,
              id: terminalId,
              command: String(args.command || ''),
              cwd,
              timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
              background: true
            })
            return ok({ id: terminalId, ...result })
          }
          case 'terminal_read': {
            const output = remoteWorkspaceService.readTerminal({
              profileId: profile.id,
              id: String(args.id || ''),
              lastN: typeof args.lastN === 'number' ? args.lastN : undefined
            })
            return ok(output)
          }
          case 'terminal_kill': {
            const killed = remoteWorkspaceService.killTerminal({
              profileId: profile.id,
              id: String(args.id || '')
            })
            return ok({ success: killed })
          }
          default:
            return error(`Unknown tool: ${request.params.name}`)
        }
      } catch (toolError) {
        const message = toolError instanceof Error ? toolError.message : String(toolError)
        logger.error(`Remote workspace MCP tool failed: ${request.params.name}`, toolError as Error)
        return error(message)
      }
    })
  }
}

export default RemoteWorkspaceServer
