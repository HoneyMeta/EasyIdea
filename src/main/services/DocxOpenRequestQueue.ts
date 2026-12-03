/**
 * Queue of `.docx` files the OS asked EasyIdea to open (Explorer double-click / "Open with" / the
 * right-click verb, a second launch, macOS `open-file`).
 *
 * Requests can arrive long before anything can show them: on a cold start argv is parsed before
 * `app.ready`, and macOS may emit `open-file` before `will-finish-launching`. They wait here until a
 * renderer says it is ready by consuming the queue; after that, new requests are pushed to it directly.
 * A renderer stops being the target when it reloads, crashes or detaches, and requests queue again.
 *
 * No Electron imports: delivery, validation and window handling are injected (see
 * DocxOpenRequestService for the real wiring) so the ordering rules can be unit-tested.
 */
import { docxPathKey } from '../utils/docxOpenArgs'

export interface DocxOpenRequestQueueDeps {
  /** Canonical path when `filePath` is an existing `.docx` file EasyIdea should open, else null. */
  validate(filePath: string): string | null
  /** Sends paths to the ready renderer; false when it cannot right now (gone, reloading). */
  deliver(targetId: number, paths: string[]): boolean
  /** Brings the main window to the front (called when new files arrive and when they are handed over). */
  reveal(): void
  platform?: NodeJS.Platform
}

export class DocxOpenRequestQueue {
  private pending: string[] = []
  private readyTargetId: number | null = null

  constructor(private readonly deps: DocxOpenRequestQueueDeps) {}

  /** Validates and queues paths, then pushes them if a renderer is ready. Returns the accepted paths. */
  enqueue(paths: readonly string[]): string[] {
    const accepted: string[] = []
    const platform = this.deps.platform ?? process.platform
    const known = new Set(this.pending.map((item) => docxPathKey(item, platform)))
    for (const candidate of paths) {
      const valid = this.deps.validate(candidate)
      if (!valid) continue
      const key = docxPathKey(valid, platform)
      if (known.has(key)) continue
      known.add(key)
      this.pending.push(valid)
      accepted.push(valid)
    }
    if (accepted.length) {
      this.deps.reveal()
      this.flush()
    }
    return accepted
  }

  /**
   * Called by a renderer once it can open documents: marks it as the push target and hands over
   * everything queued so far (the caller opens them; nothing is re-sent).
   */
  consume(targetId: number): string[] {
    this.readyTargetId = targetId
    const paths = this.pending
    this.pending = []
    if (paths.length) this.deps.reveal()
    return paths
  }

  /** The renderer reloaded / crashed / unmounted its handler: queue again until it consumes. */
  detach(targetId?: number): void {
    if (targetId === undefined || this.readyTargetId === targetId) this.readyTargetId = null
  }

  get isRendererReady(): boolean {
    return this.readyTargetId !== null
  }

  get pendingPaths(): readonly string[] {
    return this.pending
  }

  private flush(): void {
    if (this.readyTargetId === null || !this.pending.length) return
    const paths = this.pending
    if (this.deps.deliver(this.readyTargetId, paths)) {
      this.pending = []
      return
    }
    // keep the paths; the next consume() (after a reload) picks them up
    this.readyTargetId = null
  }
}
