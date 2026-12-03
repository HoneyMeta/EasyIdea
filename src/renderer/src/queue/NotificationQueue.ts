import type { Notification } from '@renderer/types/notification'
import PQueue from 'p-queue'

type Listener = (notification: Notification) => Promise<void> | void

/**
 * The app-wide notification line: NotificationService adds, NotificationProvider listens.
 * Notifications are delivered one at a time; the next one waits until every listener has
 * finished with the current one (an on-screen toast holds it until it closes).
 */
export class NotificationQueue {
  private static shared: NotificationQueue | undefined

  static getInstance(): NotificationQueue {
    NotificationQueue.shared ??= new NotificationQueue()
    return NotificationQueue.shared
  }

  private readonly line = new PQueue({ concurrency: 1 })
  private readonly listeners = new Set<Listener>()

  subscribe(listener: Listener) {
    this.listeners.add(listener)
  }

  unsubscribe(listener: Listener) {
    this.listeners.delete(listener)
  }

  /** Resolves once every listener has handled `notification`. */
  async add(notification: Notification): Promise<void> {
    await this.line.add(() => Promise.all([...this.listeners].map((listener) => listener(notification))))
  }

  /** Drops the notifications still waiting; the one being shown stays. */
  clear(): void {
    this.line.clear()
  }

  /** Notifications being delivered right now. */
  get pending(): number {
    return this.line.pending
  }
}
