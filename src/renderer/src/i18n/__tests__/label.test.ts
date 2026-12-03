import { loggerService } from '@logger'
import { BuiltinMCPServerNames } from '@renderer/types'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as labels from '../label'

// Every lookup goes through i18n.t; echo the key so the tests see which key a label resolves to.
vi.mock('../index', () => ({ default: { t: (key: string) => `<${key}>` } }))

afterEach(() => vi.restoreAllMocks())

const resolved = (lookup: (key: string) => string, keys: string[]) =>
  Object.fromEntries(keys.map((key) => [key, lookup(key)]))

describe('i18n labels', () => {
  it('names the built-in providers', () => {
    const ids = [
      ...['302ai', 'aihubmix', 'alayanew', 'anthropic', 'aws-bedrock', 'azure-openai', 'baichuan', 'baidu-cloud'],
      ...['burncloud', 'cephalon', 'copilot', 'dashscope', 'deepseek', 'dmxapi', 'doubao', 'easyidea'],
      ...['easyidea-enterprise', 'fireworks', 'gemini', 'gitee-ai', 'github', 'gpustack', 'grok', 'groq'],
      ...['hunyuan', 'hyperbolic', 'infini', 'jina', 'lanyun', 'lmstudio', 'minimax', 'mistral', 'modelscope'],
      ...['moonshot', 'new-api', 'nvidia', 'o3', 'ocoolai', 'ovms', 'ollama', 'openai', 'openrouter'],
      ...['perplexity', 'ph8', 'ppio', 'qiniu', 'qwenlm', 'silicon', 'stepfun', 'tencent-cloud-ti', 'together'],
      ...['tokenflux', 'vertexai', 'voyageai', 'xirang', 'yi', 'zhinao', 'zhipu', 'poe', 'aionly', 'longcat'],
      ...['huggingface', 'sophnet', 'cerebras', 'mimo']
    ]
    expect(resolved(labels.getProviderLabel, ids)).toEqual(
      Object.fromEntries(ids.map((id) => [id, `<provider.${id}>`]))
    )
    // the one provider whose key differs from its id
    expect(labels.getProviderLabel('gateway')).toBe('<provider.ai-gateway>')
  })

  it('returns an unknown provider id as it is and logs the miss', () => {
    const error = vi.spyOn(loggerService, 'error')
    expect(labels.getProviderLabel('my-own-provider')).toBe('my-own-provider')
    expect(error).toHaveBeenCalledWith('Missing key my-own-provider')
  })

  it('names the tab titles', () => {
    expect(
      resolved(labels.getTitleLabel, [
        ...['growth', 'home', 'notes', 'settings', 'openclaw', 'projects', 'project', 'topic-plaza']
      ])
    ).toEqual({
      growth: '<title.my_invite_code>',
      home: '<title.home>',
      notes: '<title.notes>',
      settings: '<title.settings>',
      openclaw: '<openclaw.title>',
      projects: '<projects.title>',
      project: '<projects.title>',
      'topic-plaza': '<topicPlaza.title>'
    })
    // routes that no longer exist have no title of their own
    for (const gone of ['agents', 'launchpad', 'mcp-servers', 'memories']) expect(labels.getTitleLabel(gone)).toBe(gone)
  })

  it('names the MCP transport types', () => {
    expect(resolved(labels.getMcpTypeLabel, ['inMemory', 'sse', 'stdio', 'streamableHttp', 'ws'])).toEqual({
      inMemory: '<settings.mcp.types.inMemory>',
      sse: '<settings.mcp.types.sse>',
      stdio: '<settings.mcp.types.stdio>',
      streamableHttp: '<settings.mcp.types.streamableHttp>',
      ws: 'ws'
    })
  })

  it('explains the HTTP status codes it knows', () => {
    const codes = ['400', '401', '403', '404', '429', '500', '502', '503', '504']
    expect(resolved(labels.getHttpMessageLabel, codes)).toEqual(
      Object.fromEntries(codes.map((code) => [code, `<error.http.${code}>`]))
    )
    expect(labels.getHttpMessageLabel('418')).toBe('418')
  })

  it('describes every built-in MCP server and falls back to "no description"', () => {
    expect(resolved(labels.getBuiltInMcpServerDescriptionLabel, Object.values(BuiltinMCPServerNames))).toEqual({
      '@easyidea/mcp-auto-install': '<settings.mcp.builtinServersDescriptions.mcp_auto_install>',
      '@easyidea/memory': '<settings.mcp.builtinServersDescriptions.memory>',
      '@easyidea/sequentialthinking': '<settings.mcp.builtinServersDescriptions.sequentialthinking>',
      '@easyidea/brave-search': '<settings.mcp.builtinServersDescriptions.brave_search>',
      '@easyidea/fetch': '<settings.mcp.builtinServersDescriptions.fetch>',
      '@easyidea/academic-search': '<settings.mcp.builtinServersDescriptions.academic_search>',
      '@easyidea/citation-qa': '<settings.mcp.builtinServersDescriptions.citation_qa>',
      '@easyidea/filesystem': '<settings.mcp.builtinServersDescriptions.filesystem>',
      '@easyidea/dify-knowledge': '<settings.mcp.builtinServersDescriptions.dify_knowledge>',
      '@easyidea/python': '<settings.mcp.builtinServersDescriptions.python>',
      '@easyidea/didi-mcp': '<settings.mcp.builtinServersDescriptions.didi_mcp>',
      '@easyidea/browser': '<settings.mcp.builtinServersDescriptions.browser>',
      '@easyidea/playwright': '<settings.mcp.builtinServersDescriptions.playwright>',
      '@easyidea/latex-installer': '<settings.mcp.builtinServersDescriptions.latex_installer>',
      '@easyidea/research-index-inspector': '<settings.mcp.builtinServersDescriptions.research_index_inspector>',
      '@easyidea/nowledge-mem': '<settings.mcp.builtinServersDescriptions.nowledge_mem>',
      '@easyidea/remote-workspace': '<settings.mcp.builtinServersDescriptions.remote_workspace>',
      '@easyidea/hub': '<settings.mcp.builtinServersDescriptions.hub>'
    })
    expect(labels.getBuiltInMcpServerDescriptionLabel('@someone/else')).toBe(
      '<settings.mcp.builtinServersDescriptions.no>'
    )
    expect(labels.getBuiltInMcpServerDescriptionLabel('memory')).toBe('<settings.mcp.builtinServersDescriptions.no>')
  })
})
