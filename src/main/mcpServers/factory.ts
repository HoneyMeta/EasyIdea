/**
 * Creates the built-in MCP servers that run inside the main process. Each is wired to MCPService through an
 * in-memory transport; `args` and `env` come from the server's settings.
 */
import { loggerService } from '@logger'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { type BuiltinMCPServerName, BuiltinMCPServerNames as Builtin } from '@types'

import AcademicSearchServer from './academic-search'
import BraveSearchServer from './brave-search'
import BrowserServer from './browser'
import CitationQaServer from './citation-qa'
import DiDiMcpServer from './didi-mcp'
import DifyKnowledgeServer from './dify-knowledge'
import FetchServer from './fetch'
import FileSystemServer from './filesystem'
import HubServer from './hub'
import LaTeXInstallerServer from './latex-installer'
import MemoryServer from './memory'
import PlaywrightCaptureServer from './playwright'
import PythonServer from './python'
import RemoteWorkspaceServer from './remote-workspace'
import ResearchIndexInspectorServer from './research-index-inspector'
import ThinkingServer from './sequentialthinking'

const log = loggerService.withContext('MCPFactory')

type Settings = { args: string[]; env: Record<string, string> }

const BUILDERS: Partial<Record<BuiltinMCPServerName, (settings: Settings) => { server: Server }>> = {
  [Builtin.memory]: ({ env }) => new MemoryServer(env.MEMORY_FILE_PATH),
  [Builtin.sequentialThinking]: () => new ThinkingServer(),
  [Builtin.braveSearch]: ({ env }) => new BraveSearchServer(env.BRAVE_API_KEY),
  [Builtin.fetch]: () => new FetchServer(),
  [Builtin.academicSearch]: () => new AcademicSearchServer(),
  [Builtin.citationQa]: () => new CitationQaServer(),
  [Builtin.filesystem]: ({ env }) => new FileSystemServer(env.WORKSPACE_ROOT),
  [Builtin.difyKnowledge]: ({ env, args }) => new DifyKnowledgeServer(env.DIFY_KEY, args),
  [Builtin.python]: () => new PythonServer(),
  [Builtin.didiMCP]: ({ env }) => new DiDiMcpServer(env.DIDI_API_KEY),
  [Builtin.browser]: () => new BrowserServer(),
  [Builtin.playwright]: () => new PlaywrightCaptureServer(),
  [Builtin.latexInstaller]: () => new LaTeXInstallerServer(),
  [Builtin.researchIndexInspector]: () => new ResearchIndexInspectorServer(),
  [Builtin.remoteWorkspace]: () => new RemoteWorkspaceServer(),
  [Builtin.hub]: () => new HubServer()
}

export function createBuiltinServer(
  name: BuiltinMCPServerName,
  args: string[] = [],
  env: Record<string, string> = {}
): Server {
  // Only the variable names are logged; values are often API keys.
  log.debug(`Starting built-in MCP server ${name}`, { args, env: Object.keys(env) })
  const build = BUILDERS[name]
  if (!build) throw new Error(`Unknown in-memory MCP server: ${name}`)
  return build({ args, env }).server
}
