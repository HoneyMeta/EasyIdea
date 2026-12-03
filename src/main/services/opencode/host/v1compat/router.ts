/**
 * Serves the OpenCode V1 REST/SSE contract (what EasyIdea's services were written against) on top of
 * the in-process OpenCode V2 SDK. See docs/OPENCODE_V2_INPROCESS.md for the route list.
 */
import { clampSubagentLimit } from '@shared/openCodeAgents'

import type { SubagentLimiter } from '../subagentLimiter'
import {
  EASYIDEA_PROMPT_METADATA_KEY,
  toV1FileDiffs,
  toV1Messages,
  toV1Session,
  toV2FormAnswer,
  toV2PromptTexts
} from './convert'
import { type V1Event, V1EventTranslator } from './events'
import { toV2PermissionRules, type V2PermissionRule } from './names'

type JsonRecord = Record<string, any>

/** The subset of the `@opencode/sdk` host interface the compat layer uses (kept loose on purpose). */
export type OpenCodeSdk = any

export type LocationConfigSink = {
  put(directory: string, config: JsonRecord, options?: { ifAbsent?: boolean }): Promise<void>
}

/** EasyIdea's memory management API (host/memory.ts), served at `POST /easyidea/memory`. */
export type MemoryApi = {
  handle(request: JsonRecord): Promise<unknown>
}

export type V1RouterOptions = {
  oc: OpenCodeSdk
  /** Sub-agent concurrency limit (shared with the EasyIdea plugin's tool hook). */
  subagents?: SubagentLimiter
  version: string
  locationConfig: LocationConfigSink
  memory?: MemoryApi
  /** Extra JSON for GET /easyidea/status (migration progress etc.). */
  status?: () => Promise<JsonRecord> | JsonRecord
  log?: (level: 'debug' | 'info' | 'warn' | 'error', message: string, attributes?: JsonRecord) => void
}

const HEARTBEAT_MS = 15_000
const PAGE = 200
const SYSTEM_ENTRY_KEY = 'easyidea-system'

/**
 * Appended after every session ruleset (session rules are evaluated last and the last match wins):
 * Code Mode (`execute`) stays off because EasyIdea's prompts call tools directly, and OpenCode's own
 * image/video generation is hidden because EasyIdea generates media through its own services.
 */
export const ALWAYS_DENIED: V2PermissionRule[] = [
  { action: 'execute', resource: '*', effect: 'deny' },
  { action: 'generate_image', resource: '*', effect: 'deny' },
  { action: 'generate_video', resource: '*', effect: 'deny' }
]

function restrictionsOnly(rules: V2PermissionRule[]): V2PermissionRule[] {
  return rules.filter((rule) => rule.effect !== 'allow')
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data ?? null), { status, headers: { 'content-type': 'application/json' } })
}

function errorResponse(error: unknown): Response {
  const status = typeof (error as any)?.status === 'number' ? (error as any).status : 500
  const message = error instanceof Error ? error.message : String(error)
  return json({ name: (error as any)?.name ?? 'Error', data: { message } }, status >= 400 ? status : 500)
}

async function readJson(request: Request): Promise<JsonRecord> {
  const text = await request.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function headerDirectory(request: Request): string | undefined {
  const raw = request.headers.get('x-opencode-directory')
  if (!raw) return undefined
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function isNotFound(error: unknown): boolean {
  const status = (error as any)?.status
  const message = String((error as any)?.message ?? '')
  return status === 404 || /not found/i.test(message)
}

export class V1CompatRouter {
  private readonly oc: OpenCodeSdk
  private readonly translator: V1EventTranslator
  private readonly subscribers = new Set<(event: V1Event) => void>()
  private readonly forms = new Map<string, JsonRecord>()
  private readonly permissionSessions = new Map<string, string>()
  private readonly directories = new Map<string, string>()
  private readonly running = new Set<string>()
  /**
   * Sessions the user stopped, each mapped to the session the Stop was for. OpenCode wakes a parent
   * again whenever one of its background sub-agents goes idle, also when that sub-agent was
   * interrupted by the same Stop, so a stopped turn would go on unseen and keep calling the model.
   * Such a session is interrupted again whenever it starts, until the user prompts it again.
   */
  private readonly stoppedByUser = new Map<string, string>()
  private eventPump?: AbortController

  constructor(private readonly options: V1RouterOptions) {
    this.oc = options.oc
    this.translator = new V1EventTranslator({
      directoryOf: (sessionID) => this.directories.get(sessionID),
      rememberForm: (form) => this.forms.set(form.id, form),
      onIdle: (sessionID) => void this.publishDiff(sessionID),
      emit: (events) => events.forEach((event) => this.broadcast(event))
    })
  }

  /** Read-only view of the sub-agent trees, for the concurrency limit. */
  get subagentTrees() {
    return {
      rootOf: (sessionID: string) => this.translator.rootOf(sessionID),
      runningInTree: (sessionID: string) => this.translator.runningInTree(sessionID)
    }
  }

  /** One V2 subscription for the whole host, fanned out to every V1 `/event` stream. */
  start(): void {
    if (this.eventPump) return
    const controller = new AbortController()
    this.eventPump = controller
    const pump = async () => {
      while (!controller.signal.aborted) {
        try {
          for await (const event of this.oc.events.subscribe({}, { signal: controller.signal })) {
            this.observe(event)
            for (const v1 of this.translator.translate(event)) this.broadcast(v1)
          }
        } catch (error) {
          if (controller.signal.aborted) return
          this.options.log?.('warn', 'OpenCode event stream ended; resubscribing', { error: String(error) })
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
      }
    }
    void pump()
  }

  stop(): void {
    this.eventPump?.abort()
    this.eventPump = undefined
  }

  private observe(event: JsonRecord) {
    const data = event?.data ?? {}
    const sessionID = typeof data.sessionID === 'string' ? data.sessionID : undefined
    switch (event?.type) {
      case 'session.created':
        if (sessionID && data.location?.directory) this.directories.set(sessionID, data.location.directory)
        break
      case 'session.execution.started':
        if (!sessionID) break
        this.running.add(sessionID)
        if (this.stoppedByUser.has(sessionID)) this.interruptAgain(sessionID)
        break
      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted':
        if (sessionID) this.running.delete(sessionID)
        break
      case 'permission.asked':
        if (sessionID && data.id) this.permissionSessions.set(data.id, sessionID)
        break
      case 'session.tool.success':
      case 'session.tool.failed':
        if (typeof data.id === 'string') this.options.subagents?.release(data.id)
        break
      default:
        break
    }
  }

  private interruptAgain(sessionID: string) {
    this.options.log?.('info', 'Interrupting a session that started again after the user stopped it', { sessionID })
    void Promise.resolve()
      .then(() => this.oc.sessions.interrupt({ sessionID }))
      .catch(() => undefined)
  }

  /** A new prompt from the user lets the session, and the sub-agents of its stopped turn, run again. */
  private forgetStop(sessionID: string) {
    for (const [id, stoppedFor] of this.stoppedByUser) {
      if (id === sessionID || stoppedFor === sessionID) this.stoppedByUser.delete(id)
    }
  }

  private broadcast(event: V1Event) {
    for (const subscriber of this.subscribers) {
      try {
        subscriber(event)
      } catch {
        // a broken subscriber must not stop the others
      }
    }
  }

  private async publishDiff(sessionID: string) {
    try {
      const diffs = await this.oc.sessions.diff({ sessionID })
      this.broadcast({ type: 'session.diff', properties: { sessionID, diff: toV1FileDiffs(diffs) } })
    } catch {
      // snapshots may be disabled or the session gone; the diff is optional
    }
  }

  private runtimeStatus(info: JsonRecord) {
    // A session whose round ended but which is waiting for its background sub-agents is still working.
    return this.running.has(info.id) || this.translator.runningChildrenOf(info.id).length > 0
      ? ('running' as const)
      : undefined
  }

  private v1Session(info: JsonRecord) {
    if (info?.id && info.location?.directory) this.directories.set(info.id, info.location.directory)
    return toV1Session(info, { status: this.runtimeStatus(info) })
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const method = request.method.toUpperCase()
    const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    try {
      if (method === 'GET' && url.pathname === '/global/health') {
        return json({ healthy: true, version: this.options.version })
      }
      if (url.pathname === '/event' && method === 'GET') return this.eventStream(request)
      if (url.pathname === '/instance/dispose') return json(true)
      if (url.pathname === '/api/session') return json({ name: 'NotFound', data: { message: 'Use /session' } }, 404)

      if (segments[0] === 'easyidea') {
        if (segments[1] === 'location-config' && method === 'PUT') {
          const body = await readJson(request)
          if (typeof body.directory !== 'string' || !body.directory)
            return json({ data: { message: 'directory required' } }, 400)
          // bootstrap: a config written only so session metadata calls can start an instance; it must not
          // replace a conversation's config (that would drop its MCP servers mid-turn).
          await this.options.locationConfig.put(body.directory, body.config ?? {}, {
            ifAbsent: body.bootstrap === true
          })
          return json(true)
        }
        if (segments[1] === 'memory' && method === 'POST') {
          if (!this.options.memory) return json({ ok: false, error: 'Memory is not available in this engine' }, 503)
          return json(await this.options.memory.handle(await readJson(request)))
        }
        if (segments[1] === 'settings' && method === 'PUT') {
          const body = await readJson(request)
          if (body.subagentLimit !== undefined) this.options.subagents?.setLimit(clampSubagentLimit(body.subagentLimit))
          return json({ subagentLimit: this.options.subagents?.getLimit() })
        }
        if (segments[1] === 'status' && method === 'GET') {
          return json({ version: this.options.version, ...(await this.options.status?.()) })
        }
      }

      if (segments[0] === 'session') return await this.session(request, method, segments, url)
      if (segments[0] === 'permission' && segments[2] === 'reply' && method === 'POST') {
        return await this.replyPermission(segments[1], await readJson(request))
      }
      if (segments[0] === 'question' && method === 'POST') {
        return await this.replyQuestion(segments[1], segments[2] === 'reject', await readJson(request))
      }
      return json({ name: 'NotFound', data: { message: `${method} ${url.pathname}` } }, 404)
    } catch (error) {
      this.options.log?.('warn', 'v1compat request failed', { method, path: url.pathname, error: String(error) })
      return errorResponse(error)
    }
  }

  private async session(request: Request, method: string, segments: string[], url: URL): Promise<Response> {
    const sessionID = segments[1]
    const action = segments[2]

    if (!sessionID) {
      if (method === 'POST') return this.createSession(request)
      if (method === 'GET') return this.listSessions(url)
    }
    if (!sessionID) return json(null, 405)

    if (!action) {
      if (method === 'GET') {
        try {
          return json(this.v1Session(await this.oc.sessions.get({ sessionID })))
        } catch (error) {
          if (isNotFound(error))
            return json({ name: 'NotFoundError', data: { message: `Session not found: ${sessionID}` } }, 404)
          throw error
        }
      }
      if (method === 'PATCH') {
        const body = await readJson(request)
        const archived = body?.time && 'archived' in body.time ? Boolean(body.time.archived) : undefined
        await this.oc.sessions.update({
          sessionID,
          ...(typeof body.title === 'string' ? { title: body.title } : {}),
          ...(archived !== undefined ? { archived } : {})
        })
        return json(this.v1Session(await this.oc.sessions.get({ sessionID })))
      }
      if (method === 'DELETE') {
        await this.oc.sessions.remove({ sessionID })
        return json(true)
      }
    }

    switch (action) {
      case 'prompt_async':
      case 'prompt':
        if (method !== 'POST') break
        await this.prompt(sessionID, await readJson(request))
        return new Response(null, { status: 204 })
      case 'message':
        if (method !== 'GET') break
        return json(await this.messages(sessionID))
      case 'children':
        if (method !== 'GET') break
        return json(await this.children(sessionID))
      case 'diff':
        if (method !== 'GET') break
        return json(toV1FileDiffs(await this.oc.sessions.diff({ sessionID })))
      case 'abort': {
        if (method !== 'POST') break
        // Stopping a turn also stops the background sub-agents it started.
        const children = this.translator.runningChildrenOf(sessionID)
        for (const id of [sessionID, ...children]) this.stoppedByUser.set(id, sessionID)
        await this.oc.sessions.interrupt({ sessionID })
        await Promise.all(
          children.map((child) => this.oc.sessions.interrupt({ sessionID: child }).catch(() => undefined))
        )
        return json(true)
      }
      case 'summarize':
        if (method !== 'POST') break
        await this.oc.sessions.compact({ sessionID })
        return json(true)
      case 'revert': {
        if (method !== 'POST') break
        const body = await readJson(request)
        if (typeof body.messageID !== 'string') return json({ data: { message: 'messageID required' } }, 400)
        await this.oc.sessions.revert.stage({ sessionID, messageID: body.messageID })
        return json(this.v1Session(await this.oc.sessions.get({ sessionID })))
      }
      case 'unrevert':
        if (method !== 'POST') break
        await this.oc.sessions.revert.clear({ sessionID })
        return json(this.v1Session(await this.oc.sessions.get({ sessionID })))
      case 'permissions': {
        // V1 nested permission reply: /session/:id/permissions/:permissionID
        if (method !== 'POST' || !segments[3]) break
        const body = await readJson(request)
        return this.replyPermission(
          segments[3],
          { reply: body.response ?? body.reply, message: body.message },
          sessionID
        )
      }
      default:
        break
    }
    return json({ name: 'NotFound', data: { message: `${method} /session/${sessionID}/${action ?? ''}` } }, 404)
  }

  private async createSession(request: Request): Promise<Response> {
    const body = await readJson(request)
    const directory = headerDirectory(request) ?? body.directory
    // Session rules are evaluated last and are inherited by sub-agents, so only restrictions belong
    // here: the engine config already allows everything, and an 'allow' at session level would
    // override every agent's own limits (read-only sub-agents, nesting rules).
    const basePermissions = restrictionsOnly(toV2PermissionRules(body.permission))
    const info = await this.oc.sessions.create({
      ...(directory ? { location: { directory } } : {}),
      ...(typeof body.title === 'string' && body.title ? { title: body.title } : {}),
      ...(typeof body.parentID === 'string' && body.parentID ? { parentID: body.parentID } : {}),
      permissions: [...basePermissions, ...ALWAYS_DENIED],
      metadata: { [EASYIDEA_PROMPT_METADATA_KEY]: { basePermissions } }
    })
    return json(this.v1Session(info))
  }

  private async collectSessions(input: JsonRecord, limit?: number): Promise<JsonRecord[]> {
    const items: JsonRecord[] = []
    let cursor: string | undefined
    const max = limit && limit > 0 ? limit : Number.POSITIVE_INFINITY
    do {
      const page = await this.oc.sessions.list({
        ...input,
        limit: Math.min(PAGE, Number.isFinite(max) ? Math.max(1, max - items.length) : PAGE),
        ...(cursor ? { cursor } : {})
      })
      const data: JsonRecord[] = Array.isArray(page?.data) ? page.data : Array.isArray(page) ? page : []
      items.push(...data)
      cursor = data.length ? page?.cursor?.next : undefined
    } while (cursor && items.length < max)
    return items.slice(0, Number.isFinite(max) ? max : undefined)
  }

  private async listSessions(url: URL): Promise<Response> {
    const directory = url.searchParams.get('directory') || undefined
    const search = url.searchParams.get('search')?.trim() || undefined
    const roots = url.searchParams.get('roots') === 'true'
    const archived = url.searchParams.get('archived')
    const limit = Number(url.searchParams.get('limit') || 0) || undefined
    const sessions = await this.collectSessions(
      {
        order: 'desc',
        ...(directory ? { directory } : {}),
        ...(search ? { search } : {}),
        ...(roots ? { parentID: null } : {}),
        ...(archived === 'true' ? { archived: true } : {})
      },
      limit
    )
    return json(sessions.filter((info) => !roots || !info.parentID).map((info) => this.v1Session(info)))
  }

  private async children(sessionID: string): Promise<JsonRecord[]> {
    const sessions = await this.collectSessions({ parentID: sessionID, order: 'asc' })
    return sessions.map((info) => this.v1Session(info))
  }

  private async messages(sessionID: string) {
    const info = await this.oc.sessions.get({ sessionID })
    const all: JsonRecord[] = []
    let cursor: string | undefined
    do {
      const page = await this.oc.message.list({ sessionID, order: 'asc', limit: PAGE, ...(cursor ? { cursor } : {}) })
      const data: JsonRecord[] = Array.isArray(page?.data) ? page.data : []
      all.push(...data)
      cursor = data.length === PAGE ? page?.cursor?.next : undefined
    } while (cursor)
    return toV1Messages(all, {
      sessionID,
      directory: info?.location?.directory,
      sessionModel: info?.model,
      sessionAgent: info?.agent
    })
  }

  private async prompt(sessionID: string, body: JsonRecord): Promise<void> {
    this.forgetStop(sessionID)
    const info = await this.oc.sessions.get({ sessionID })

    if (body.model?.providerID && body.model?.modelID) {
      const want = {
        providerID: String(body.model.providerID),
        id: String(body.model.modelID),
        ...(typeof body.variant === 'string' && body.variant ? { variant: body.variant } : {})
      }
      const have = info?.model ?? {}
      if (
        have.providerID !== want.providerID ||
        have.id !== want.id ||
        (want.variant && have.variant !== want.variant)
      ) {
        try {
          await this.oc.sessions.switchModel({ sessionID, model: want })
        } catch (error) {
          // V1 silently ignored a reasoning variant the model doesn't define; keep that behaviour.
          if (!want.variant) throw error
          await this.oc.sessions.switchModel({ sessionID, model: { providerID: want.providerID, id: want.id } })
        }
      }
    }
    if (typeof body.agent === 'string' && body.agent && body.agent !== info?.agent) {
      await this.oc.sessions.switchAgent({ sessionID, agent: body.agent })
    }
    if (body.tools && typeof body.tools === 'object') {
      const base: V2PermissionRule[] = info?.metadata?.[EASYIDEA_PROMPT_METADATA_KEY]?.basePermissions ?? []
      await this.oc.sessions.update({
        sessionID,
        permissions: [...restrictionsOnly(base), ...restrictionsOnly(toV2PermissionRules(body.tools)), ...ALWAYS_DENIED]
      })
    }
    const instructions = this.oc.experimental?.session?.instructions?.entry ?? this.oc.sessions.instructions?.entry
    if (instructions) {
      if (typeof body.system === 'string' && body.system.trim()) {
        await instructions.put({ sessionID, key: SYSTEM_ENTRY_KEY, value: body.system })
      } else {
        await instructions.remove({ sessionID, key: SYSTEM_ENTRY_KEY }).catch(() => undefined)
      }
    }

    const parts: JsonRecord[] = Array.isArray(body.parts) ? body.parts : []
    const { text, texts } = toV2PromptTexts(parts)
    const files = parts
      .filter((part) => part?.type === 'file' && typeof part.url === 'string' && part.url)
      .map((part) => {
        const url = String(part.url)
        return {
          uri: url,
          source: url.startsWith('data:') ? { type: 'inline' as const } : { type: 'uri' as const, uri: url },
          ...(part.filename ? { name: String(part.filename) } : {})
        }
      })
    await this.oc.sessions.prompt({
      sessionID,
      text,
      ...(files.length ? { files } : {}),
      ...(texts ? { metadata: { [EASYIDEA_PROMPT_METADATA_KEY]: { texts } } } : {})
    })
  }

  private async replyPermission(requestID: string, body: JsonRecord, knownSessionID?: string): Promise<Response> {
    let sessionID = knownSessionID ?? this.permissionSessions.get(requestID)
    if (!sessionID) {
      const pending = await this.oc.permission.request.list().catch(() => [])
      const list: JsonRecord[] = Array.isArray(pending) ? pending : Array.isArray(pending?.data) ? pending.data : []
      sessionID = list.find((item) => item.id === requestID)?.sessionID
    }
    if (!sessionID)
      return json({ name: 'NotFound', data: { message: `Permission request not found: ${requestID}` } }, 404)
    const reply = String(body.reply ?? 'once')
    const decision = reply === 'always' ? 'always' : reply === 'reject' ? 'reject' : 'once'
    await this.oc.permission.reply({
      sessionID,
      requestID,
      decision,
      ...(typeof body.message === 'string' && body.message ? { message: body.message } : {})
    })
    this.permissionSessions.delete(requestID)
    return json(true)
  }

  private async replyQuestion(formID: string, reject: boolean, body: JsonRecord): Promise<Response> {
    let form = this.forms.get(formID)
    if (!form) {
      const all = await this.oc.form.list().catch(() => [])
      const list: JsonRecord[] = Array.isArray(all) ? all : Array.isArray(all?.data) ? all.data : []
      form = list.find((item) => item.id === formID)
    }
    if (!form) return json({ name: 'NotFound', data: { message: `Question not found: ${formID}` } }, 404)
    if (reject) {
      await this.oc.sessions.form.cancel({ sessionID: form.sessionID, formID })
    } else {
      await this.oc.sessions.form.reply({
        sessionID: form.sessionID,
        formID,
        answer: toV2FormAnswer(form, body.answers)
      })
    }
    this.forms.delete(formID)
    return json(true)
  }

  private eventStream(request: Request): Response {
    const encoder = new TextEncoder()
    let cleanup = () => {}
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        const send = (event: V1Event) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
          } catch {
            cleanup()
          }
        }
        send({ type: 'server.connected', properties: {} })
        const heartbeat = setInterval(() => send({ type: 'server.heartbeat', properties: {} }), HEARTBEAT_MS)
        this.subscribers.add(send)
        cleanup = () => {
          clearInterval(heartbeat)
          this.subscribers.delete(send)
        }
        request.signal?.addEventListener('abort', () => {
          cleanup()
          try {
            controller.close()
          } catch {
            // already closed
          }
        })
      },
      cancel: () => cleanup()
    })
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }
    })
  }
}
