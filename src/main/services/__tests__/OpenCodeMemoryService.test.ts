import { app } from 'electron'
import fs from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { openCodeFetch, openCodeHostService } from '../opencode/OpenCodeHostService'
import { OpenCodeMemoryService } from '../OpenCodeMemoryService'

vi.mock('../opencode/OpenCodeHostService', () => ({
  openCodeFetch: vi.fn(),
  openCodeHostService: { getReadyInfo: vi.fn(() => undefined) }
}))

const USER_DATA = 'F:/tmp/userData'
const BASE = `${USER_DATA}/.easyidea-memory`
// Project paths go through path.resolve, so they must be absolute on the platform running the tests.
const PROJECT = process.platform === 'win32' ? 'F:/tmp/projects/alpha' : '/tmp/projects/alpha'

const written = new Map<string, any>()
const slash = (value: unknown) => String(value).replace(/\\/g, '/')

/** Replies of the in-process engine to `POST /easyidea/memory`, keyed by op. */
let engine: Record<string, (args: any[], directory?: string) => unknown>
const engineRequests: Array<{ op: string; args: any[]; directory?: string }> = []

beforeEach(() => {
  vi.clearAllMocks()
  written.clear()
  engineRequests.length = 0
  engine = {}
  vi.mocked(app.getPath).mockImplementation(() => USER_DATA)
  ;(app as any).getAppPath = vi.fn(() => 'F:/tmp/app')
  vi.spyOn(fs, 'mkdirSync').mockImplementation(() => undefined)
  vi.spyOn(fs, 'existsSync').mockImplementation(() => false)
  vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  })
  vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: string, data: string) => {
    written.set(slash(file), JSON.parse(String(data)))
  }) as any)
  vi.mocked(openCodeFetch).mockImplementation((async (_url: string, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body))
    engineRequests.push(request)
    const reply = engine[request.op]
    if (!reply) return new Response(JSON.stringify({ ok: false, error: `no reply for ${request.op}` }))
    return new Response(JSON.stringify({ ok: true, result: reply(request.args, request.directory) }))
  }) as any)
  vi.mocked(openCodeHostService.getReadyInfo).mockReturnValue(undefined)
})

const projectFile = () => Array.from(written.keys()).find((file) => file.includes('/projects/'))

describe('OpenCodeMemoryService settings for the V2 engine', () => {
  it('gives the engine EasyIdea-owned memory paths and a managed global file', () => {
    const service = new OpenCodeMemoryService()
    const env = service.getRuntimeEnv()
    expect(slash(env.EASYIDEA_OPENCODE_MEM_CONFIG_DIR)).toBe(BASE)
    expect(slash(env.EASYIDEA_OPENCODE_MEM_CONFIG_FILE)).toBe(`${BASE}/opencode-mem.jsonc`)
    expect(slash(env.EASYIDEA_OPENCODE_MEM_DATA_DIR)).toBe(BASE)
    expect(env.OPENCODE_MEM_LOG_FILE).toBeTruthy()
    expect(env).not.toHaveProperty('EASYIDEA_OPENCODE_MEM_PROJECT_CONFIG_FILE')

    const global = written.get(`${BASE}/opencode-mem.jsonc`)
    expect(global).toMatchObject({
      autoUpdate: false,
      webServerEnabled: false,
      autoCaptureEnabled: false,
      chatMessage: { maxMemories: 0 },
      easyidea: { managed: true, globalMemoryEnabled: false, projectMemoryEnabled: false }
    })
    expect(slash(global.storagePath)).toBe(`${BASE}/data`)
  })

  it('writes the project file even when memory is off, so the engine sees the switch', () => {
    const service = new OpenCodeMemoryService()
    const prepared = service.prepareForConversation({ cwd: PROJECT, modelId: 'p::m' })
    expect(prepared.enabled).toBe(false)
    expect(prepared.pluginSpec).toBeUndefined()
    expect(prepared.configPath).toBeUndefined()
    expect(written.get(projectFile()!)).toMatchObject({
      autoUpdate: false,
      autoCaptureEnabled: false,
      easyidea: { projectMemoryEnabled: false, globalMemoryEnabled: false }
    })
  })

  it('maps project switches onto opencode-mem 2.4x settings', () => {
    const service = new OpenCodeMemoryService()
    const prepared = service.prepareForConversation({
      cwd: PROJECT,
      modelId: 'p::m',
      opencodeModelId: 'gpt-x',
      opencodeProviderId: 'easyidea-provider',
      memory: { projectConfig: { memoryEnabled: true, autoCaptureEnabled: true } }
    })
    expect(prepared).toMatchObject({
      enabled: true,
      pluginSpec: 'opencode-mem@2.43.0/v2',
      autoCaptureModelId: 'gpt-x',
      autoCaptureProviderId: 'easyidea-provider'
    })
    expect(slash(prepared.configPath)).toBe(projectFile())
    expect(written.get(projectFile()!)).toMatchObject({
      autoCaptureEnabled: true,
      // global learning is off: the interval keeps profile learning from running after capture
      userProfileAnalysisInterval: 1_000_000,
      chatMessage: { enabled: true, maxMemories: 3 },
      compaction: { enabled: true },
      injectProfile: false,
      opencodeProvider: 'easyidea-provider',
      opencodeModel: 'gpt-x',
      easyidea: { projectMemoryEnabled: true, injectProjectMemoryEnabled: true, autoCaptureProjectEnabled: true }
    })
  })

  it('keeps project recall out of the prompt when only global memory is on', () => {
    const service = new OpenCodeMemoryService()
    service.prepareForConversation({
      cwd: PROJECT,
      modelId: 'p::m',
      memory: { globalConfig: { enabled: true, autoLearnProfile: true } }
    })
    expect(written.get(projectFile()!)).toMatchObject({
      autoCaptureEnabled: false,
      userProfileAnalysisInterval: 10,
      chatMessage: { enabled: true, maxMemories: 0 },
      injectProfile: true,
      easyidea: { globalMemoryEnabled: true, projectMemoryEnabled: false }
    })
  })
})

describe('OpenCodeMemoryService management through the engine', () => {
  it('lists a project through the engine and keeps EasyIdea scope filtering', async () => {
    engine['tags.getProjectTagInfo'] = () => ({ tag: 'opencode_project_0123456789abcdef', projectPath: PROJECT })
    engine['handlers.handleListMemories'] = () => ({
      success: true,
      data: {
        items: [
          { id: 'm1', type: 'memory', content: 'alpha fact', projectPath: PROJECT, metadata: {} },
          { id: 'm2', type: 'memory', content: 'off', projectPath: PROJECT, metadata: { disabled: true } },
          { id: 'm3', type: 'memory', content: 'other project', projectPath: 'F:/tmp/projects/beta', metadata: {} }
        ],
        page: 1,
        pageSize: 10000,
        total: 3,
        totalPages: 1
      }
    })
    const service = new OpenCodeMemoryService()
    const result = await service.list({ scope: 'project', projectPath: PROJECT })
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.items.map((item) => [item.id, item.enabled])).toEqual([
      ['m1', true],
      ['m2', false]
    ])
    expect(engineRequests.map((request) => request.op)).toEqual([
      'tags.getProjectTagInfo',
      'handlers.handleListMemories'
    ])
    expect(engineRequests[1].args).toEqual(['opencode_project_0123456789abcdef', 1, 10000, true])
    expect(engineRequests.every((request) => slash(request.directory) === PROJECT)).toBe(true)
  })

  it('switches a memory on/off through the engine', async () => {
    engine['easyidea.setMemoryEnabled'] = () => ({ success: true })
    const service = new OpenCodeMemoryService()
    expect(await service.update({ id: 'm1', enabled: false })).toEqual({ success: true, data: undefined })
    expect(engineRequests).toEqual([{ op: 'easyidea.setMemoryEnabled', args: ['m1', false] }])
  })

  it('reports engine errors as operation failures', async () => {
    const service = new OpenCodeMemoryService()
    const result = await service.pin({ id: 'm1' })
    expect(result).toMatchObject({ success: false, error: { code: 'OPENCODE_MEMORY_OPERATION_FAILED' } })
  })

  it('checks health without starting the engine', async () => {
    const service = new OpenCodeMemoryService()
    const health = await service.health()
    expect(openCodeFetch).not.toHaveBeenCalled()
    expect(health.success).toBe(true)
    if (!health.success) return
    expect(health.data.available).toBe(false)
    expect(health.data.errors?.[0]).toMatch(/memory plugin \(opencode-mem\) is missing/)
  })

  it('includes engine load errors when the engine is running', async () => {
    vi.mocked(fs.readFileSync).mockImplementation(((file: string) => {
      if (slash(file).endsWith('node_modules/opencode-mem/package.json')) return JSON.stringify({ version: '2.43.0' })
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    }) as any)
    vi.mocked(openCodeHostService.getReadyInfo).mockReturnValue({} as any)
    engine.status = () => ({ configured: true, loaded: false, loadError: 'libsql binding missing' })
    const service = new OpenCodeMemoryService()
    const health = await service.health()
    expect(health.success && health.data.errors).toEqual([
      'The memory plugin failed to load in the AI engine: libsql binding missing'
    ])
    expect(health.success && health.data.packageVersion).toBe('2.43.0')
  })
})
