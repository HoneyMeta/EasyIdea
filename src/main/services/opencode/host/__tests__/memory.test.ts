import fs from 'node:fs'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { memoryProjectConfigPath } from '../../memoryPaths'
import {
  blockedMemoryMode,
  delegate,
  EasyIdeaMemoryLocation,
  EasyIdeaMemoryRuntime,
  HF_MIRROR_ENDPOINT,
  isMemoryEnabledRecord,
  MEMORY_PROJECT_CONFIG_RESOLVER,
  type MemoryUpstream,
  readMemoryPolicy
} from '../memory'

vi.unmock('node:path')

const BASE = 'F:/tmp/userData/.easyidea-memory'
const GLOBAL_FILE = `${BASE}/opencode-mem.jsonc`
const PROJECT = 'F:/tmp/projects/alpha'
const env = { EASYIDEA_OPENCODE_MEM_CONFIG_DIR: BASE, EASYIDEA_OPENCODE_MEM_CONFIG_FILE: GLOBAL_FILE }

/** In-memory settings files behind the globally mocked node:fs. */
let files: Record<string, string>
const policyFile = (easyidea: Record<string, boolean>) => JSON.stringify({ easyidea: { managed: true, ...easyidea } })

beforeEach(() => {
  files = {}
  vi.mocked(fs.readFileSync).mockImplementation(((file: string) => {
    const key = String(file).replace(/\\/g, '/')
    if (!(key in files)) throw Object.assign(new Error(`ENOENT ${key}`), { code: 'ENOENT' })
    return files[key]
  }) as any)
  vi.mocked(fs.existsSync).mockImplementation(((file: string) => String(file).replace(/\\/g, '/') in files) as any)
})

const projectFile = (directory = PROJECT) => memoryProjectConfigPath(BASE, directory).replace(/\\/g, '/')

function fakeUpstream(overrides: Partial<MemoryUpstream> = {}): MemoryUpstream {
  const memoryClient: Record<string, any> = {
    listMemories: vi.fn(async () => ({
      success: true,
      memories: [
        { id: 'a', summary: 'prefers pnpm', metadata: {} },
        { id: 'b', summary: 'switched off', metadata: { disabled: true } }
      ]
    })),
    searchMemories: vi.fn(async () => ({ success: true, results: [{ id: 'c', metadata: { enabled: false } }] })),
    updateMemory: vi.fn(async () => ({ success: true }))
  }
  return {
    version: '2.43.0',
    plugin: { id: 'opencode-mem', setup: vi.fn(async () => undefined) },
    config: {
      initConfig: vi.fn(),
      CONFIG: { embeddingModel: 'Xenova/nomic-embed-text-v1', storagePath: `${BASE}/data` }
    },
    handlers: { handleListMemories: vi.fn(async (...args: unknown[]) => ({ success: true, data: { args } })) },
    tags: {
      getProjectTagInfo: vi.fn(() => ({ tag: 'opencode_project_0123456789abcdef' })),
      getUserTagInfo: vi.fn(() => ({ tag: 'opencode_user_0123456789abcdef' }))
    },
    client: { memoryClient },
    embedding: { embeddingService: {}, loadLocalTransformersBackend: vi.fn(async () => ({ env: {} })) },
    turso: {
      shardManager: { getAllShards: vi.fn(async (scope: string) => (scope === 'project' ? [{ dbPath: 'p.db' }] : [])) },
      connectionManager: { getConnection: vi.fn(async () => ({})) },
      vectorSearch: { getMemoryById: vi.fn(async () => ({ id: 'm1' })), patchMemoryMetadata: vi.fn(async () => true) }
    },
    ...overrides
  }
}

/** A runtime whose `load()` returns `upstream` without importing opencode-mem. */
function runtimeWith(upstream: MemoryUpstream) {
  const runtime = new EasyIdeaMemoryRuntime({ env })
  vi.spyOn(runtime, 'load').mockResolvedValue(upstream)
  return runtime
}

function fakeContext() {
  const hooks = new Map<string, Array<(input: any) => unknown>>()
  const transforms: Array<(editor: any) => void> = []
  const ctx = {
    location: { directory: PROJECT, project: { directory: PROJECT } },
    session: {
      hook: vi.fn(async (name: string, callback: (input: any) => unknown) => {
        hooks.set(name, [...(hooks.get(name) ?? []), callback])
        return { dispose: async () => undefined }
      })
    },
    tool: {
      transform: vi.fn(async (callback: (editor: any) => void) => {
        transforms.push(callback)
        return { dispose: async () => undefined }
      }),
      reload: vi.fn(async () => undefined)
    },
    event: { subscribe: vi.fn() }
  }
  const run = async (name: string, input: any) => {
    for (const callback of hooks.get(name) ?? []) await callback(input)
  }
  const tools = () => {
    const added: any[] = []
    const editor = { add: (info: any) => added.push(info), get: () => undefined, remove: () => undefined }
    for (const transform of transforms) transform(editor)
    return added
  }
  return { ctx, run, tools, hooks }
}

describe('memory policy', () => {
  it('reads the project file first and falls back to the global file', () => {
    files[GLOBAL_FILE] = policyFile({ globalMemoryEnabled: true, projectMemoryEnabled: false })
    expect(readMemoryPolicy({ globalConfigFile: GLOBAL_FILE, projectConfigFile: projectFile() })).toEqual({
      enabled: true,
      globalEnabled: true,
      projectEnabled: false,
      injectGlobal: true
    })
    files[projectFile()] = policyFile({ globalMemoryEnabled: false, projectMemoryEnabled: true })
    expect(readMemoryPolicy({ globalConfigFile: GLOBAL_FILE, projectConfigFile: projectFile() })).toMatchObject({
      enabled: true,
      globalEnabled: false,
      projectEnabled: true
    })
  })

  it('treats missing or unmanaged settings as memory off', () => {
    expect(readMemoryPolicy({ globalConfigFile: GLOBAL_FILE }).enabled).toBe(false)
    files[GLOBAL_FILE] = JSON.stringify({ storagePath: 'x' })
    expect(readMemoryPolicy({ globalConfigFile: GLOBAL_FILE }).enabled).toBe(false)
  })

  it('gates memory tool modes by the project and global switches', () => {
    const projectOnly = { enabled: true, globalEnabled: false, projectEnabled: true, injectGlobal: false }
    const globalOnly = { enabled: true, globalEnabled: true, projectEnabled: false, injectGlobal: true }
    expect(blockedMemoryMode({ mode: 'add' }, projectOnly)).toBeUndefined()
    expect(blockedMemoryMode({ mode: 'profile' }, projectOnly)).toMatch(/Global memory is disabled/)
    expect(blockedMemoryMode({ mode: 'search' }, globalOnly)).toMatch(/Project memory is disabled/)
    expect(blockedMemoryMode({ mode: 'export' }, globalOnly)).toMatch(/Project memory is disabled/)
    expect(blockedMemoryMode({ mode: 'profile' }, globalOnly)).toBeUndefined()
    expect(blockedMemoryMode({}, globalOnly)).toBeUndefined()
  })

  it('recognises memories switched off in the EasyIdea manager', () => {
    expect(isMemoryEnabledRecord({ metadata: { disabled: true } })).toBe(false)
    expect(isMemoryEnabledRecord({ metadata: JSON.stringify({ enabled: false }) })).toBe(false)
    expect(isMemoryEnabledRecord({ metadata: { enabled: true, disabled: false } })).toBe(true)
    expect(isMemoryEnabledRecord({})).toBe(true)
  })
})

describe('EasyIdeaMemoryRuntime', () => {
  it('is available only when main configured the memory directory', () => {
    expect(new EasyIdeaMemoryRuntime({ env: {} }).available()).toBe(false)
    expect(new EasyIdeaMemoryRuntime({ env }).available()).toBe(true)
    expect(new EasyIdeaMemoryRuntime({ env }).projectConfigFile(PROJECT)?.replace(/\\/g, '/')).toBe(projectFile())
  })

  it('imports config.js before the plugin, installs the project-config resolver and hides disabled memories', async () => {
    const order: string[] = []
    const upstream = fakeUpstream()
    const modules: Record<string, any> = {
      'config.js': upstream.config,
      'v2/plugin.js': { default: upstream.plugin },
      'services/api-handlers.js': upstream.handlers,
      'services/tags.js': upstream.tags,
      'services/client.js': upstream.client,
      'services/embedding.js': upstream.embedding,
      'services/turso/shard-manager.js': { tursoShardManager: upstream.turso.shardManager },
      'services/turso/connection-manager.js': { tursoConnectionManager: upstream.turso.connectionManager },
      'services/turso/vector-search.js': { tursoVectorSearch: upstream.turso.vectorSearch }
    }
    const runtime = new EasyIdeaMemoryRuntime({
      env,
      resolve: () => 'file:///F:/app/node_modules/opencode-mem/dist/v2/plugin.js',
      importModule: async (url: string) => {
        const key = url.replace('file:///F:/app/node_modules/opencode-mem/dist/', '')
        order.push(key)
        return modules[key]
      }
    })
    const loaded = await runtime.load()
    expect(order[0]).toBe('config.js')
    expect(order).toContain('v2/plugin.js')
    expect(loaded.plugin).toBe(upstream.plugin)
    expect((globalThis as any)[MEMORY_PROJECT_CONFIG_RESOLVER](PROJECT).replace(/\\/g, '/')).toBe(projectFile())

    const listed = await loaded.client.memoryClient.listMemories('tag', 3)
    expect(listed.memories.map((memory: any) => memory.id)).toEqual(['a'])
    const searched = await loaded.client.memoryClient.searchMemories('q', 'tag')
    expect(searched.results).toEqual([])
  })

  it('serves whitelisted management operations with the caller project settings', async () => {
    const upstream = fakeUpstream()
    const runtime = runtimeWith(upstream)
    const result = await runtime.handle({ op: 'handlers.handleListMemories', args: ['t', 1, 20], directory: PROJECT })
    expect(result).toEqual({ ok: true, result: { success: true, data: { args: ['t', 1, 20] } } })
    expect(upstream.config.initConfig).toHaveBeenCalledWith(PROJECT)

    expect(await runtime.handle({ op: 'handlers.handleRunCleanup' })).toEqual({
      ok: false,
      error: 'Unknown memory operation: handlers.handleRunCleanup'
    })
    expect(await runtime.handle({ op: 'status' })).toMatchObject({ ok: true, result: { configured: true } })
  })

  it('switches a memory off through its metadata only', async () => {
    const upstream = fakeUpstream()
    const runtime = runtimeWith(upstream)
    expect(await runtime.handle({ op: 'easyidea.setMemoryEnabled', args: ['m1', false] })).toEqual({
      ok: true,
      result: { success: true }
    })
    expect(upstream.turso.vectorSearch.patchMemoryMetadata).toHaveBeenCalledWith({}, 'm1', {
      enabled: false,
      disabled: true
    })
  })

  it('reloads opencode-mem settings only when another project was active or files changed', () => {
    const upstream = fakeUpstream()
    const runtime = new EasyIdeaMemoryRuntime({ env })
    runtime.applyConfigFor(upstream, PROJECT)
    runtime.applyConfigFor(upstream, PROJECT)
    expect(upstream.config.initConfig).toHaveBeenCalledTimes(1)
    runtime.applyConfigFor(upstream, 'F:/tmp/projects/beta')
    runtime.invalidateConfig()
    runtime.applyConfigFor(upstream, 'F:/tmp/projects/beta')
    expect(upstream.config.initConfig).toHaveBeenCalledTimes(3)
  })

  describe('embedding model downloads', () => {
    const config = { embeddingModel: 'Xenova/nomic-embed-text-v1', storagePath: `${BASE}/data` }

    it('honours HF_ENDPOINT', async () => {
      const runtime = new EasyIdeaMemoryRuntime({ env: { ...env, HF_ENDPOINT: 'https://hf.example' } })
      expect(await runtime.resolveHfEndpoint(config)).toBe('https://hf.example')
    })

    it('needs no endpoint when the model is cached', async () => {
      files[`${BASE}/data/.cache/Xenova/nomic-embed-text-v1/config.json`] = '{}'
      const fetch = vi.fn()
      const runtime = new EasyIdeaMemoryRuntime({ env, fetch: fetch as any })
      expect(await runtime.resolveHfEndpoint(config)).toBeUndefined()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('falls back to the mirror when huggingface.co is unreachable', async () => {
      const unreachable = new EasyIdeaMemoryRuntime({
        env,
        fetch: vi.fn(async () => Promise.reject(new Error('timeout'))) as any
      })
      expect(await unreachable.resolveHfEndpoint(config)).toBe(HF_MIRROR_ENDPOINT)
      const reachable = new EasyIdeaMemoryRuntime({
        env,
        fetch: vi.fn(async () => new Response(null, { status: 302 })) as any
      })
      expect(await reachable.resolveHfEndpoint(config)).toBeUndefined()
    })

    it('points transformers.js at the mirror before the model loads', async () => {
      const transformers = { env: { remoteHost: 'https://huggingface.co/' } }
      const upstream = fakeUpstream({
        embedding: { embeddingService: {}, loadLocalTransformersBackend: vi.fn(async () => transformers) }
      })
      const runtime = new EasyIdeaMemoryRuntime({ env: { ...env, HF_ENDPOINT: HF_MIRROR_ENDPOINT } })
      await runtime.configureModelDownloads(upstream)
      expect(transformers.env.remoteHost).toBe(`${HF_MIRROR_ENDPOINT}/`)
    })
  })
})

describe('EasyIdeaMemoryLocation', () => {
  it('stays dormant while memory is off and starts opencode-mem once a turn turns it on', async () => {
    const upstream = fakeUpstream()
    const runtime = runtimeWith(upstream)
    const { ctx, run } = fakeContext()
    const location = new EasyIdeaMemoryLocation(runtime, ctx, () => undefined)
    await location.start()
    expect(upstream.plugin.setup).not.toHaveBeenCalled()

    files[projectFile()] = policyFile({ projectMemoryEnabled: true })
    await run('prompt', { sessionID: 's1' })
    expect(upstream.plugin.setup).toHaveBeenCalledTimes(1)
    expect(ctx.tool.reload).toHaveBeenCalled()
    expect(location.active).toBe(true)
  })

  it('applies EasyIdea switches to the memory tool and to opencode-mem hooks', async () => {
    files[projectFile()] = policyFile({ projectMemoryEnabled: true })
    const execute = vi.fn(async () => ({ content: '{"success":true}' }))
    const upstreamHook = vi.fn()
    const upstream = fakeUpstream({
      plugin: {
        id: 'opencode-mem',
        setup: vi.fn(async (wrapped: any) => {
          await wrapped.tool.transform((editor: any) => editor.add({ name: 'memory', execute }))
          await wrapped.session.hook('context', upstreamHook)
        })
      }
    })
    const runtime = runtimeWith(upstream)
    const { ctx, run, tools } = fakeContext()
    const location = new EasyIdeaMemoryLocation(runtime, ctx, () => undefined)
    await location.start()

    const [memoryTool] = tools()
    expect(await memoryTool.execute({ mode: 'profile' }, {})).toEqual({
      content: JSON.stringify({ success: false, error: 'Global memory is disabled in EasyIdea settings.' })
    })
    await memoryTool.execute({ mode: 'add', content: 'x' }, {})
    expect(execute).toHaveBeenCalledWith({ mode: 'add', content: 'x' }, {})

    await run('context', { sessionID: 's1', system: [] })
    expect(upstreamHook).toHaveBeenCalledTimes(1)

    // Memory switched off for the project: no tool, opencode-mem hooks stop running.
    files[projectFile()] = policyFile({ projectMemoryEnabled: false })
    await run('prompt', { sessionID: 's1' })
    expect(tools()).toEqual([])
    await run('context', { sessionID: 's1', system: [] })
    expect(upstreamHook).toHaveBeenCalledTimes(1)
  })

  it('injects user-scope memories when global memory is on', async () => {
    files[projectFile()] = policyFile({ globalMemoryEnabled: true })
    const upstream = fakeUpstream()
    const runtime = runtimeWith(upstream)
    const { ctx, run } = fakeContext()
    await new EasyIdeaMemoryLocation(runtime, ctx, () => undefined).start()
    const event = { sessionID: 's1', system: [] as any[] }
    await run('context', event)
    expect(upstream.client.memoryClient.listMemories).toHaveBeenCalledWith(
      'opencode_user_0123456789abcdef',
      3,
      'project'
    )
    expect(event.system).toHaveLength(1)
    expect(event.system[0].text).toMatch(/^<memory_context>\n/)
    expect(event.system[0].text).toContain('<global_memory>\n<memory id="a">\nprefers pnpm\n</memory>')
  })
})

describe('delegate', () => {
  it('overrides members of frozen objects and keeps methods bound', () => {
    const real = Object.freeze({
      value: 1,
      name() {
        return this.value
      },
      tool: { id: 'real' }
    })
    const wrapped = delegate(real, { tool: { id: 'wrapped' } })
    expect(wrapped.tool).toEqual({ id: 'wrapped' })
    expect(wrapped.name()).toBe(1)
    expect('value' in wrapped).toBe(true)
  })

  it('keeps the methods of callable members (OpenCode domains can be functions)', () => {
    const rpc = Object.assign(() => 'called', { register: vi.fn(() => 'registered') })
    const wrapped = delegate({ rpc }, {})
    expect(wrapped.rpc.register()).toBe('registered')
    expect(wrapped.rpc()).toBe('called')
  })
})
