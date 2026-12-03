/**
 * Undoable engine-side operations (accept/reject of tracked changes).
 *
 * An engine operation becomes one ProseMirror history event: the transaction that reloads the
 * affected paragraphs plus a zero-width EngineOpStep naming the operation. History inverts every
 * step of the event; when an inverted EngineOpStep is replayed (undo / redo) the controller restores
 * the engine snapshot (or its inverse) and reloads the restored paragraphs. The step itself never
 * changes the document, so positions and mapping are unaffected.
 */
import type { Node as PMNode, Schema } from '@tiptap/pm/model'
import { Step, StepMap, StepResult } from '@tiptap/pm/transform'

export type EngineOpDirection = 'do' | 'undo' | 'redo'

export class EngineOpStep extends Step {
  constructor(
    readonly opId: number,
    readonly direction: EngineOpDirection
  ) {
    super()
  }

  apply(doc: PMNode): StepResult {
    return StepResult.ok(doc)
  }

  getMap(): StepMap {
    return StepMap.empty
  }

  invert(): EngineOpStep {
    return new EngineOpStep(this.opId, this.direction === 'undo' ? 'redo' : 'undo')
  }

  /** Never dropped by mapping: the operation is about engine state, not positions. */
  map(): EngineOpStep {
    return this
  }

  merge(): null {
    return null
  }

  toJSON(): { stepType: string; opId: number; direction: EngineOpDirection } {
    return { stepType: 'docxEngineOp', opId: this.opId, direction: this.direction }
  }

  static fromJSON(_schema: Schema, json: { opId: number; direction: EngineOpDirection }): EngineOpStep {
    return new EngineOpStep(json.opId, json.direction)
  }
}

try {
  Step.jsonID('docxEngineOp', EngineOpStep)
} catch {
  // already registered (hot reload)
}

/** An engine operation that can be undone/redone through snapshots. */
export interface EngineOp {
  /** Token restoring the state before the operation (engine snapshot). */
  undoToken: unknown
  /** Token restoring the state after the operation (inverse returned by the undo restore). */
  redoToken?: unknown
  /** Runs before the engine restore on redo (e.g. delete the comment re-created by an undo). */
  beforeRedo?(): string[]
  /** Runs after the engine restore on undo (e.g. re-create the proposal's comment); returns paraIds. */
  afterUndo?(): string[]
  afterRedo?(): string[]
}
