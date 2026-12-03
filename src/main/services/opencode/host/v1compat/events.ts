/**
 * Translates the V2 event stream into the V1 events EasyIdea consumes (`{ type, properties }`):
 * message.updated / message.part.updated / message.part.delta / session.status / session.idle /
 * session.error / session.compacted / permission.asked / question.asked / todo.updated / session.*.
 *
 * V2 streams a model step as step.started → text/reasoning/tool events → step.ended; V1 modelled the
 * same step as one assistant message with parts, so the translator keeps a little state per step.
 */
import {
  stepPartId,
  textPartId,
  toolPartId,
  toV1AssistantInfo,
  toV1Error,
  toV1Question,
  toV1Session,
  toV1ToolPart
} from './convert'
import { toV1PermissionName } from './names'

type JsonRecord = Record<string, any>
export type V1Event = { type: string; properties: JsonRecord }

type StepState = {
  sessionID: string
  messageID: string
  agent?: string
  model?: JsonRecord
  created: number
  parentID?: string
  texts: Map<number, { kind: 'text' | 'reasoning'; text: string; start: number }>
  tools: Map<string, JsonRecord>
}

type SessionState = {
  directory?: string
  lastUserID?: string
  busy: boolean
  parentID?: string
  /** Background sub-agent sessions started by this session that have not finished yet. */
  runningChildren: Set<string>
  /** The session finished a round but is waiting for sub-agent reports before it is really idle. */
  idlePending: boolean
  idleTimer?: ReturnType<typeof setTimeout>
}

/** How long a parent may stay "waiting" after its last sub-agent finished without resuming. */
const PARENT_RESUME_GRACE_MS = 15_000

export type EventTranslatorDeps = {
  /** Directory of a session, for `path.cwd` on assistant messages (best effort). */
  directoryOf?: (sessionID: string) => string | undefined
  /** Called after a session goes idle so the router can publish `session.diff`. */
  onIdle?: (sessionID: string) => void
  /** Forms (questions) by id, so replies can map labels back to values. */
  rememberForm?: (form: JsonRecord) => void
  /** Publishes events produced outside `translate` (deferred idle of a parent session). */
  emit?: (events: V1Event[]) => void
}

export class V1EventTranslator {
  private steps = new Map<string, StepState>()
  private sessions = new Map<string, SessionState>()

  constructor(private readonly deps: EventTranslatorDeps = {}) {}

  private session(sessionID: string): SessionState {
    let state = this.sessions.get(sessionID)
    if (!state) {
      state = {
        busy: false,
        directory: this.deps.directoryOf?.(sessionID),
        runningChildren: new Set(),
        idlePending: false
      }
      this.sessions.set(sessionID, state)
    }
    return state
  }

  private assistantInfo(step: StepState, extra: JsonRecord = {}) {
    return toV1AssistantInfo(
      { id: step.messageID, agent: step.agent, model: step.model, time: { created: step.created }, ...extra },
      { sessionID: step.sessionID, parentID: step.parentID, directory: this.session(step.sessionID).directory }
    )
  }

  translate(event: JsonRecord): V1Event[] {
    const type = String(event?.type || '')
    const data: JsonRecord = event?.data ?? {}
    const sessionID: string | undefined = typeof data.sessionID === 'string' ? data.sessionID : undefined
    const out: V1Event[] = []

    switch (type) {
      case 'session.created': {
        const info = toV1Session({
          id: data.sessionID,
          projectID: data.projectID,
          parentID: data.parentID,
          slug: data.slug,
          title: data.title,
          location: data.location,
          agent: data.agent,
          model: data.model,
          metadata: data.metadata,
          version: data.version,
          time: { created: event.created, updated: event.created }
        })
        const created = this.session(data.sessionID)
        if (data.location?.directory) created.directory = data.location.directory
        if (data.parentID) {
          created.parentID = data.parentID
          this.session(data.parentID).runningChildren.add(data.sessionID)
        }
        out.push({ type: 'session.created', properties: { info } })
        break
      }
      case 'session.renamed':
      case 'session.archived':
      case 'session.unarchived':
      case 'session.metadata.updated':
        if (sessionID)
          out.push({
            type: 'session.updated',
            properties: { info: { id: sessionID, ...(data.title ? { title: data.title } : {}) }, partial: true }
          })
        break
      case 'session.deleted':
        if (sessionID) {
          out.push({ type: 'session.deleted', properties: { info: { id: sessionID } } })
          this.sessions.delete(sessionID)
        }
        break

      case 'session.inbox.enqueued': {
        // A user prompt (or a synthetic background report) entered the session.
        const item = data.item ?? {}
        if (sessionID && (item.type === 'user' || item.type === 'synthetic') && data.inboxID) {
          const state = this.session(sessionID)
          state.lastUserID = data.inboxID
          const text = String(item.payload?.text ?? '')
          out.push({
            type: 'message.updated',
            properties: {
              info: { id: data.inboxID, sessionID, role: 'user', time: { created: event.created } }
            }
          })
          out.push({
            type: 'message.part.updated',
            properties: {
              part: {
                id: textPartId(data.inboxID, 0),
                sessionID,
                messageID: data.inboxID,
                type: 'text',
                text,
                ...(item.type === 'synthetic' ? { synthetic: true } : {})
              }
            }
          })
        }
        break
      }

      case 'session.execution.started':
        if (sessionID) {
          const state = this.session(sessionID)
          state.busy = true
          state.idlePending = false
          if (state.idleTimer) clearTimeout(state.idleTimer)
          state.idleTimer = undefined
          if (state.parentID) this.session(state.parentID).runningChildren.add(sessionID)
          out.push({ type: 'session.status', properties: { sessionID, status: { type: 'busy' } } })
        }
        break

      case 'session.step.started': {
        if (!sessionID || !data.assistantMessageID) break
        const step: StepState = {
          sessionID,
          messageID: data.assistantMessageID,
          agent: data.agent,
          model: data.model,
          created: data.started ?? event.created ?? Date.now(),
          parentID: this.session(sessionID).lastUserID,
          texts: new Map(),
          tools: new Map()
        }
        this.steps.set(step.messageID, step)
        out.push({ type: 'message.updated', properties: { info: this.assistantInfo(step) } })
        out.push({
          type: 'message.part.updated',
          properties: {
            part: { id: stepPartId(step.messageID, 'start'), sessionID, messageID: step.messageID, type: 'step-start' }
          }
        })
        break
      }

      case 'session.text.started':
      case 'session.reasoning.started': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const kind = type === 'session.text.started' ? 'text' : 'reasoning'
        const ordinal = Number(data.ordinal ?? step.texts.size)
        const entry = { kind, text: '', start: event.created ?? Date.now() } as const
        step.texts.set(ordinal, { ...entry })
        out.push({ type: 'message.part.updated', properties: { part: this.textPart(step, ordinal) } })
        break
      }
      case 'session.text.delta':
      case 'session.reasoning.delta': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const ordinal = Number(data.ordinal ?? 0)
        let entry = step.texts.get(ordinal)
        if (!entry) {
          entry = {
            kind: type === 'session.text.delta' ? 'text' : 'reasoning',
            text: '',
            start: event.created ?? Date.now()
          }
          step.texts.set(ordinal, entry)
          out.push({ type: 'message.part.updated', properties: { part: this.textPart(step, ordinal) } })
        }
        const delta = String(data.delta ?? '')
        entry.text += delta
        out.push({
          type: 'message.part.delta',
          properties: {
            sessionID: step.sessionID,
            messageID: step.messageID,
            partID: textPartId(step.messageID, ordinal),
            field: 'text',
            delta
          }
        })
        break
      }
      case 'session.text.ended':
      case 'session.reasoning.ended': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const ordinal = Number(data.ordinal ?? 0)
        const entry = step.texts.get(ordinal) ?? {
          kind: type === 'session.text.ended' ? ('text' as const) : ('reasoning' as const),
          text: '',
          start: event.created ?? Date.now()
        }
        if (typeof data.text === 'string') entry.text = data.text
        step.texts.set(ordinal, entry)
        out.push({
          type: 'message.part.updated',
          properties: { part: this.textPart(step, ordinal, event.created ?? Date.now()) }
        })
        break
      }

      case 'session.tool.input.started': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const tool = {
          type: 'tool',
          id: data.id,
          name: data.name,
          state: { status: 'streaming', raw: '' },
          time: { created: event.created }
        }
        step.tools.set(data.id, tool)
        out.push(this.toolEvent(step, tool))
        break
      }
      case 'session.tool.input.ended': {
        const step = this.steps.get(data.assistantMessageID)
        const tool = step?.tools.get(data.id)
        if (!step || !tool) break
        tool.state = { ...tool.state, raw: String(data.text ?? '') }
        out.push(this.toolEvent(step, tool))
        break
      }
      case 'session.tool.called': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const tool = step.tools.get(data.id) ?? {
          type: 'tool',
          id: data.id,
          name: data.name,
          time: { created: event.created }
        }
        tool.state = { status: 'running', input: data.input ?? {} }
        tool.time = { ...tool.time, ran: event.created }
        step.tools.set(data.id, tool)
        out.push(this.toolEvent(step, tool))
        if (tool.name === 'todowrite' && Array.isArray(data.input?.todos)) {
          out.push({ type: 'todo.updated', properties: { sessionID: step.sessionID, todos: data.input.todos } })
        }
        break
      }
      case 'session.tool.progress': {
        const step = this.steps.get(data.assistantMessageID)
        const tool = step?.tools.get(data.id)
        if (!step || !tool) break
        tool.state = {
          ...tool.state,
          status: 'running',
          metadata: { ...tool.state?.metadata, ...data.metadata }
        }
        out.push(this.toolEvent(step, tool))
        break
      }
      case 'session.tool.success': {
        const step = this.steps.get(data.assistantMessageID)
        const tool = step?.tools.get(data.id)
        if (!step || !tool) break
        tool.state = {
          status: 'completed',
          input: tool.state?.input ?? {},
          content: data.content,
          metadata: { ...tool.state?.metadata, ...data.metadata }
        }
        tool.time = { ...tool.time, completed: event.created }
        out.push(this.toolEvent(step, tool))
        break
      }
      case 'session.tool.failed': {
        const step = this.steps.get(data.assistantMessageID)
        const tool = step?.tools.get(data.id)
        if (!step || !tool) break
        tool.state = {
          status: 'error',
          input: tool.state?.input ?? {},
          error: data.error,
          metadata: tool.state?.metadata
        }
        tool.time = { ...tool.time, completed: event.created }
        out.push(this.toolEvent(step, tool))
        break
      }

      case 'session.step.ended':
      case 'session.step.failed': {
        const step = this.steps.get(data.assistantMessageID)
        if (!step) break
        const finished = type === 'session.step.ended'
        const extra: JsonRecord = {
          time: { created: step.created, completed: event.created ?? Date.now() },
          cost: data.cost ?? 0,
          tokens: data.tokens,
          finish: finished ? data.finish : (data.finish ?? 'error'),
          ...(finished ? {} : { error: data.error })
        }
        out.push({
          type: 'message.part.updated',
          properties: {
            part: {
              id: stepPartId(step.messageID, 'finish'),
              sessionID: step.sessionID,
              messageID: step.messageID,
              type: 'step-finish',
              reason: extra.finish ?? 'stop',
              cost: extra.cost,
              tokens: {
                input: data.tokens?.input ?? 0,
                output: data.tokens?.output ?? 0,
                reasoning: data.tokens?.reasoning ?? 0,
                cache: { read: data.tokens?.cache?.read ?? 0, write: data.tokens?.cache?.write ?? 0 }
              }
            }
          }
        })
        out.push({ type: 'message.updated', properties: { info: this.assistantInfo(step, extra) } })
        this.steps.delete(step.messageID)
        break
      }

      case 'session.retry.scheduled':
        if (sessionID) {
          out.push({
            type: 'session.status',
            properties: {
              sessionID,
              status: {
                type: 'retry',
                attempt: data.attempt ?? 1,
                message: String(data.error?.message ?? ''),
                next: data.at ?? Date.now()
              }
            }
          })
        }
        break

      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted': {
        if (!sessionID) break
        this.session(sessionID).busy = false
        if (type === 'session.execution.failed') {
          out.push({ type: 'session.error', properties: { sessionID, error: toV1Error(data.error) } })
        }
        if (type === 'session.execution.interrupted' && data.reason === 'user') {
          out.push({
            type: 'session.error',
            properties: { sessionID, error: { name: 'MessageAbortedError', data: { message: 'Aborted' } } }
          })
        }
        // Steps left open by an interruption are closed so the UI doesn't keep spinning.
        for (const step of Array.from(this.steps.values())) {
          if (step.sessionID !== sessionID) continue
          out.push({
            type: 'message.updated',
            properties: {
              info: this.assistantInfo(step, {
                time: { created: step.created, completed: event.created ?? Date.now() }
              })
            }
          })
          this.steps.delete(step.messageID)
        }
        const state = this.session(sessionID)
        // A sub-agent finished: its parent will be re-run with the report. If the parent was only
        // waiting for this child, give it a grace period to resume, then release it.
        if (state.parentID) {
          const parent = this.session(state.parentID)
          parent.runningChildren.delete(sessionID)
          if (parent.idlePending && parent.runningChildren.size === 0) this.scheduleParentRelease(state.parentID)
        }
        const userAbort = type === 'session.execution.interrupted' && data.reason === 'user'
        if (!userAbort && state.runningChildren.size > 0) {
          // Sub-agents still run in the background: the turn is not over for EasyIdea's UI until the
          // parent has received their reports and answered.
          state.idlePending = true
          out.push({
            type: 'session.status',
            properties: { sessionID, status: { type: 'busy', waiting: 'subagents' } }
          })
          break
        }
        out.push(...this.idleEvents(sessionID))
        break
      }

      case 'session.compaction.ended':
        if (sessionID) out.push({ type: 'session.compacted', properties: { sessionID } })
        break
      case 'session.compaction.failed':
        if (sessionID)
          out.push({
            type: 'session.error',
            properties: { sessionID, error: toV1Error(data.error ?? { type: 'unknown', message: 'Compaction failed' }) }
          })
        break

      case 'permission.asked': {
        if (!sessionID) break
        const source = data.source?.type === 'tool' ? data.source : undefined
        out.push({
          type: 'permission.asked',
          properties: {
            id: data.id,
            sessionID,
            permission: toV1PermissionName(String(data.action || '')),
            patterns: Array.isArray(data.resources) ? data.resources : [],
            always: Array.isArray(data.save) ? data.save : Array.isArray(data.resources) ? data.resources : [],
            metadata: data.metadata ?? {},
            ...(data.message ? { message: data.message } : {}),
            ...(source ? { tool: { messageID: source.messageID, callID: source.id } } : {})
          }
        })
        break
      }
      case 'permission.replied':
        if (sessionID)
          out.push({
            type: 'permission.replied',
            properties: { sessionID, requestID: data.id ?? data.requestID, reply: data.decision }
          })
        break

      case 'form.created': {
        const form = data.form
        if (!form?.id) break
        this.deps.rememberForm?.(form)
        out.push({ type: 'question.asked', properties: toV1Question(form) })
        break
      }
      case 'form.replied':
      case 'form.cancelled': {
        const formID = data.formID ?? data.id ?? data.form?.id
        if (formID)
          out.push({
            type: type === 'form.replied' ? 'question.replied' : 'question.rejected',
            properties: { sessionID, requestID: formID }
          })
        break
      }
      default:
        break
    }
    return out
  }

  private idleEvents(sessionID: string): V1Event[] {
    const state = this.session(sessionID)
    state.idlePending = false
    if (state.idleTimer) clearTimeout(state.idleTimer)
    state.idleTimer = undefined
    this.deps.onIdle?.(sessionID)
    return [
      { type: 'session.status', properties: { sessionID, status: { type: 'idle' } } },
      { type: 'session.idle', properties: { sessionID } }
    ]
  }

  private scheduleParentRelease(parentID: string) {
    const parent = this.session(parentID)
    if (parent.idleTimer) clearTimeout(parent.idleTimer)
    parent.idleTimer = setTimeout(() => {
      parent.idleTimer = undefined
      if (parent.idlePending && !parent.busy && parent.runningChildren.size === 0) {
        this.deps.emit?.(this.idleEvents(parentID))
      }
    }, PARENT_RESUME_GRACE_MS)
  }

  /** The top-level session of the sub-agent tree a session belongs to. */
  rootOf(sessionID: string): string {
    let current = sessionID
    const seen = new Set<string>()
    while (true) {
      const parentID = this.sessions.get(current)?.parentID
      if (!parentID || seen.has(current)) return current
      seen.add(current)
      current = parentID
    }
  }

  /** Sub-agents currently running anywhere in the tree of `sessionID` (the root itself excluded). */
  runningInTree(sessionID: string): number {
    const root = this.rootOf(sessionID)
    let count = 0
    for (const [id, state] of this.sessions) {
      if (!state.parentID) continue
      const running = state.busy || this.sessions.get(state.parentID)?.runningChildren.has(id) === true
      if (running && this.rootOf(id) === root) count++
    }
    return count
  }

  /** Sessions whose turn is still open because background sub-agents are running. */
  runningChildrenOf(sessionID: string): string[] {
    return Array.from(this.sessions.get(sessionID)?.runningChildren ?? [])
  }

  private textPart(step: StepState, ordinal: number, end?: number): JsonRecord {
    const entry = step.texts.get(ordinal)!
    return {
      id: textPartId(step.messageID, ordinal),
      sessionID: step.sessionID,
      messageID: step.messageID,
      type: entry.kind,
      text: entry.text,
      time: { start: entry.start, ...(end ? { end } : {}) }
    }
  }

  private toolEvent(step: StepState, tool: JsonRecord): V1Event {
    const part = toV1ToolPart(tool, {
      sessionID: step.sessionID,
      messageID: step.messageID,
      fallbackTime: step.created
    })
    part.id = toolPartId(step.messageID, tool.id)
    return { type: 'message.part.updated', properties: { part } }
  }
}
