import { loggerService } from '@logger'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { promises as fs } from 'fs'
import { basename, join, resolve } from 'path'

import { toolServer } from './toolServer'

const logger = loggerService.withContext('MCPServer:ResearchIndexInspector')

type InspectProjectArgs = {
  projectPath: string
}

type InspectJsonArgs = {
  filePath: string
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

async function summarizeDirectory(path: string) {
  if (!(await exists(path))) {
    return { exists: false, files: 0, sample: [] as string[] }
  }

  const entries = await fs.readdir(path, { withFileTypes: true })
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  return {
    exists: true,
    files: files.length,
    sample: files.slice(0, 10)
  }
}

class ResearchIndexInspectorServer {
  readonly server: Server

  constructor() {
    this.server = toolServer('research-index-inspector-server', '1.0.0')

    this.registerTools()
  }

  private registerTools() {
    const { server } = this
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: 'inspect_project_research_tree',
          description:
            'Inspect a local EasyIdea project directory, summarize module folders, and verify ResearchClaw artifact trees.',
          inputSchema: {
            type: 'object',
            properties: {
              projectPath: {
                type: 'string',
                description: 'Absolute project data path on local disk'
              }
            },
            required: ['projectPath']
          }
        },
        {
          name: 'inspect_json_index_file',
          description: 'Read a local JSON file, report its shape, top-level keys, and whether it parses successfully.',
          inputSchema: {
            type: 'object',
            properties: {
              filePath: {
                type: 'string',
                description: 'Absolute JSON file path'
              }
            },
            required: ['filePath']
          }
        }
      ]
    }))

    server.setRequestHandler(CallToolRequestSchema, async (call) => {
      try {
        switch (call.params.name) {
          case 'inspect_project_research_tree': {
            const args = (call.params.arguments || {}) as InspectProjectArgs
            if (!args.projectPath?.trim()) {
              throw new McpError(ErrorCode.InvalidParams, 'projectPath is required')
            }
            const projectPath = resolve(args.projectPath)
            const modules = {
              idea: await summarizeDirectory(join(projectPath, 'idea')),
              references: await summarizeDirectory(join(projectPath, 'references')),
              datahub: await summarizeDirectory(join(projectPath, 'datahub')),
              coding: await summarizeDirectory(join(projectPath, 'coding')),
              writing: await summarizeDirectory(join(projectPath, 'writing')),
              reports: await summarizeDirectory(join(projectPath, 'reports')),
              researchclaw: await summarizeDirectory(join(projectPath, 'reports', 'researchclaw'))
            }
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      projectPath,
                      modules,
                      checks: {
                        hasResearchArtifacts: modules.researchclaw.exists,
                        hasReferences: modules.references.exists,
                        hasReports: modules.reports.exists
                      }
                    },
                    null,
                    2
                  )
                }
              ]
            }
          }
          case 'inspect_json_index_file': {
            const args = (call.params.arguments || {}) as InspectJsonArgs
            if (!args.filePath?.trim()) {
              throw new McpError(ErrorCode.InvalidParams, 'filePath is required')
            }
            const filePath = resolve(args.filePath)
            const content = await fs.readFile(filePath, 'utf-8')
            const parsed = JSON.parse(content)
            const summary = Array.isArray(parsed)
              ? { kind: 'array', length: parsed.length }
              : parsed && typeof parsed === 'object'
                ? { kind: 'object', keys: Object.keys(parsed).slice(0, 20) }
                : { kind: typeof parsed }
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(
                    {
                      filePath,
                      fileName: basename(filePath),
                      summary
                    },
                    null,
                    2
                  )
                }
              ]
            }
          }
          default:
            throw new McpError(ErrorCode.MethodNotFound, `Tool ${call.params.name} not found`)
        }
      } catch (error) {
        logger.error('Research index inspector failed', error as Error, { tool: call.params.name })
        if (error instanceof McpError) {
          throw error
        }
        throw new McpError(ErrorCode.InternalError, `Research index inspector failed: ${(error as Error).message}`)
      }
    })
  }
}

export default ResearchIndexInspectorServer
