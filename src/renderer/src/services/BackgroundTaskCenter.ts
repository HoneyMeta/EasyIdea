/**
 * 后台任务中心：记录各模块 AI 对话轮次（运行中/已完成/失败/已停止），供顶栏任务列表展示、跳转和停止。
 * 只在渲染进程内存里保存，本次运行有效。停止回调不可序列化，所以不放 Redux，用小型 store + useSyncExternalStore。
 *
 * 其他功能（如窗口失焦时的系统通知）可以通过 onTaskFinished 订阅「一轮结束」事件。
 */
import { useSyncExternalStore } from 'react'

export type BackgroundTaskStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface BackgroundTask {
  id: string
  /** ModuleChatPanel 的 moduleType，如 coding / writing / datahub */
  module: string
  projectId?: string
  /** 同模块下的会话隔离 key（如 reference:xxx） */
  sessionScopeKey?: string
  /** OpenCode 会话 id，开始时可能还没有，收到首个事件后补上 */
  sessionId?: string
  /** 请求的第一行 */
  title: string
  /** 发起时所在的页面路由（HashRouter 路径），点击任务时跳回这里 */
  route?: string
  startedAt: number
  finishedAt?: number
  status: BackgroundTaskStatus
  error?: string
}

export interface StartBackgroundTaskInput {
  module: string
  projectId?: string
  sessionScopeKey?: string
  sessionId?: string
  prompt: string
  route?: string
  /** 停止这一轮；由发起方传入（复用模块对话自己的停止逻辑） */
  cancel?: () => void
}

/** 跳转到任务后，请对应的模块对话面板切到该会话 */
export interface BackgroundTaskFocusRequest {
  module: string
  projectId?: string
  sessionScopeKey?: string
  sessionId: string
}

export const MAX_FINISHED_BACKGROUND_TASKS = 50
export const BACKGROUND_TASK_FOCUS_EVENT = 'easyidea:background-task-focus'
const TITLE_MAX_LENGTH = 80

export function buildBackgroundTaskTitle(prompt: string): string {
  const firstLine =
    String(prompt || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) || ''
  return firstLine.length > TITLE_MAX_LENGTH ? `${firstLine.slice(0, TITLE_MAX_LENGTH - 1)}…` : firstLine
}

/** 耗时显示：不到 1 小时为 m:ss，否则 h:mm:ss */
export function formatBackgroundTaskElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** 运行中的任务全部保留；已结束的只留最近 limit 条 */
export function trimFinishedTasks(tasks: BackgroundTask[], limit = MAX_FINISHED_BACKGROUND_TASKS): BackgroundTask[] {
  let finishedCount = 0
  return tasks.filter((task) => {
    if (task.status === 'running') return true
    finishedCount += 1
    return finishedCount <= limit
  })
}

let taskSequence = 0

export class BackgroundTaskCenter {
  /** 新任务在前 */
  private tasks: BackgroundTask[] = []
  private readonly cancelers = new Map<string, () => void>()
  private readonly listeners = new Set<() => void>()
  private readonly finishedListeners = new Set<(task: BackgroundTask) => void>()
  private pendingFocus: BackgroundTaskFocusRequest | null = null

  getSnapshot = (): readonly BackgroundTask[] => this.tasks

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 一轮结束（完成/失败/停止）时回调，返回取消订阅函数 */
  onTaskFinished(listener: (task: BackgroundTask) => void): () => void {
    this.finishedListeners.add(listener)
    return () => {
      this.finishedListeners.delete(listener)
    }
  }

  start(input: StartBackgroundTaskInput, now = Date.now()): string {
    taskSequence += 1
    const id = `bg-task-${now.toString(36)}-${taskSequence}`
    const task: BackgroundTask = {
      id,
      module: input.module,
      projectId: input.projectId,
      sessionScopeKey: input.sessionScopeKey,
      sessionId: input.sessionId || undefined,
      title: buildBackgroundTaskTitle(input.prompt),
      route: input.route,
      startedAt: now,
      status: 'running'
    }
    if (input.cancel) {
      this.cancelers.set(id, input.cancel)
    }
    this.commit(trimFinishedTasks([task, ...this.tasks]))
    return id
  }

  update(id: string, patch: Partial<Pick<BackgroundTask, 'sessionId' | 'title' | 'route'>>): void {
    const current = this.tasks.find((task) => task.id === id)
    if (!current) return
    const changed = (Object.keys(patch) as Array<keyof typeof patch>).some(
      (key) => patch[key] !== undefined && patch[key] !== current[key]
    )
    if (!changed) return
    const definedPatch = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
    this.commit(this.tasks.map((task) => (task.id === id ? { ...task, ...definedPatch } : task)))
  }

  finish(id: string, status: Exclude<BackgroundTaskStatus, 'running'>, error?: string, now = Date.now()): void {
    const current = this.tasks.find((task) => task.id === id)
    this.cancelers.delete(id)
    if (!current || current.status !== 'running') return
    const finished: BackgroundTask = {
      ...current,
      status,
      finishedAt: now,
      ...(error ? { error } : {})
    }
    this.commit(trimFinishedTasks(this.tasks.map((task) => (task.id === id ? finished : task))))
    for (const listener of this.finishedListeners) {
      try {
        listener(finished)
      } catch {
        // 订阅方出错不影响任务列表
      }
    }
  }

  canCancel(id: string): boolean {
    return this.cancelers.has(id)
  }

  /** 调用发起方的停止逻辑；任务状态由发起方在本轮真正结束时通过 finish 更新 */
  cancel(id: string): boolean {
    const cancel = this.cancelers.get(id)
    if (!cancel) return false
    cancel()
    return true
  }

  clearFinished(): void {
    const next = this.tasks.filter((task) => task.status === 'running')
    if (next.length !== this.tasks.length) {
      this.commit(next)
    }
  }

  remove(id: string): void {
    const target = this.tasks.find((task) => task.id === id)
    if (!target || target.status === 'running') return
    this.commit(this.tasks.filter((task) => task.id !== id))
  }

  requestFocus(task: BackgroundTask): void {
    if (!task.sessionId) {
      this.pendingFocus = null
      return
    }
    this.pendingFocus = {
      module: task.module,
      projectId: task.projectId,
      sessionScopeKey: task.sessionScopeKey,
      sessionId: task.sessionId
    }
    window.dispatchEvent(new CustomEvent(BACKGROUND_TASK_FOCUS_EVENT))
  }

  /** 模块对话面板挂载或收到聚焦事件时调用；匹配当前面板时取走请求 */
  consumeFocus(target: { module: string; projectId?: string; sessionScopeKey?: string }): string | null {
    const pending = this.pendingFocus
    if (
      !pending ||
      pending.module !== target.module ||
      (pending.projectId || '') !== (target.projectId || '') ||
      (pending.sessionScopeKey || '') !== (target.sessionScopeKey || '')
    ) {
      return null
    }
    this.pendingFocus = null
    return pending.sessionId
  }

  /** 仅供测试 */
  reset(): void {
    this.tasks = []
    this.cancelers.clear()
    this.pendingFocus = null
    this.notify()
  }

  private commit(next: BackgroundTask[]): void {
    this.tasks = next
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export const backgroundTaskCenter = new BackgroundTaskCenter()

export function useBackgroundTasks(): readonly BackgroundTask[] {
  return useSyncExternalStore(backgroundTaskCenter.subscribe, backgroundTaskCenter.getSnapshot)
}
