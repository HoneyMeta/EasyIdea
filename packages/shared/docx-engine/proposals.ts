/**
 * EasyIdea review proposals as real tracked changes: the replacement is written as w:del/w:ins by
 * the EasyIdea author, a comment is anchored on the proposed text, and the target metadata lives
 * in the review-targets custom XML part. User runs keep their formatting (no highlight/colour).
 */
import { addComment, removeComment } from './comments'
import { applyHunks } from './diff'
import type { DocxDocument, ParagraphRef } from './document'
import { DocxError } from './errors'
import { computeLayout } from './layout'
import {
  readReviewTargets,
  removeReviewTarget,
  type ReviewTarget,
  type ReviewTargetKind,
  upsertReviewTarget
} from './reviewTargets'
import { acceptAllRevisions, rejectAllRevisions } from './revisions'
import { type PreservedAtom, replaceRange } from './text'

export const EASYIDEA_AI_AUTHOR = 'EasyIdea AI'

export interface CreateProposalOptions {
  paragraph: ParagraphRef
  /** Range of the original text; or `quote`. */
  start?: number
  end?: number
  quote?: string
  occurrence?: number
  proposalText: string
  proposalSummary?: string
  sourceKind?: ReviewTargetKind | string
  targetId?: string
  score?: number
  riskLevel?: string
  author?: string
  date?: string
}

export interface ProposalResult {
  op: 'createProposal'
  target: ReviewTarget
  commentId: string
  revisionIds: number[]
  replacementVerified: boolean
  originalTextRemoved: boolean
  exactRangeVerified: boolean
  preservedAtoms: PreservedAtom[]
}

function newTargetId(): string {
  return `t-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e8).toString(36)}`
}

export function createProposal(doc: DocxDocument, options: CreateProposalOptions): ProposalResult {
  const author = options.author ?? EASYIDEA_AI_AUTHOR
  const entry = doc.resolveParagraph(options.paragraph)
  const layout = computeLayout(entry.el, entry.fieldsIn)
  let start = options.start ?? 0
  let end = options.end ?? layout.text.length
  if (options.quote !== undefined) {
    let from = 0
    let found = -1
    for (let n = 0; n < (options.occurrence ?? 1); n++) {
      found = layout.text.indexOf(options.quote, from)
      if (found < 0) break
      from = found + options.quote.length
    }
    if (found < 0) throw new DocxError(`Text "${options.quote}" not found`, 'text-not-found')
    start = found
    end = found + options.quote.length
  }
  const originalText = layout.text.slice(start, end)
  const summary = replaceRange(doc, { part: entry.part, index: entry.index }, start, end, options.proposalText, {
    tracked: { author, date: options.date }
  })
  const after = computeLayout(entry.el, entry.fieldsIn)
  // the proposed region spans the new text plus any preserved atoms inside the old range
  const proposedEnd = after.text.length - (layout.text.length - end)
  const expected = applyHunks(layout.text, summary.hunks)
  const replacementVerified = after.text === expected
  const comment = addComment(doc, {
    anchor: { paragraph: summary.paraId, start, end: proposedEnd },
    text: ['候选预览', options.proposalSummary ?? ''].filter(Boolean).join('\n'),
    author,
    initials: 'AI',
    date: options.date
  })
  const target = upsertReviewTarget(doc, {
    targetId: options.targetId ?? newTargetId(),
    commentId: comment.commentId,
    paraIds: [summary.paraId],
    kind: 'proposal',
    sourceKind: options.sourceKind ?? null,
    score: options.score ?? null,
    riskLevel: options.riskLevel ?? null,
    status: 'proposal',
    revisionState: 'pending',
    previewState: 'tracked',
    proposalText: options.proposalText,
    proposalSummary: options.proposalSummary ?? null,
    originalText,
    revisionIds: summary.revisionIds.join(',')
  })
  const preservedAtoms = summary.preservedAtoms
  return {
    op: 'createProposal',
    target,
    commentId: comment.commentId,
    revisionIds: summary.revisionIds,
    replacementVerified,
    originalTextRemoved: after.text === expected,
    exactRangeVerified: after.text === expected,
    preservedAtoms
  }
}

function targetOrThrow(doc: DocxDocument, targetId: string): ReviewTarget {
  const target = readReviewTargets(doc).find((item) => item.targetId === targetId)
  if (!target) throw new DocxError(`Review target ${targetId} not found`, 'target-not-found')
  return target
}

/** Accept (or reject) a proposal: resolves its tracked changes, removes its comment, updates metadata. */
export function resolveProposal(
  doc: DocxDocument,
  targetId: string,
  accept: boolean
): { op: string; target: ReviewTarget | null; revisionsProcessed: number } {
  const target = targetOrThrow(doc, targetId)
  const ids = (target.revisionIds ?? '').split(',').filter(Boolean)
  const summary = ids.length
    ? accept
      ? acceptAllRevisions(doc, { ids })
      : rejectAllRevisions(doc, { ids })
    : { processed: 0 }
  if (target.commentId) {
    try {
      removeComment(doc, target.commentId)
    } catch {
      // comment already removed by the user
    }
  }
  const updated = upsertReviewTarget(doc, {
    ...target,
    status: accept ? 'accepted' : 'reverted',
    revisionState: accept ? 'accepted' : 'rejected',
    commentId: null
  })
  return { op: accept ? 'acceptProposal' : 'rejectProposal', target: updated, revisionsProcessed: summary.processed }
}

/** Remove a target's comment and metadata without touching the text. */
export function clearTarget(doc: DocxDocument, targetId: string): { op: 'clearTarget'; removed: boolean } {
  const target = targetOrThrow(doc, targetId)
  if (target.commentId) {
    try {
      removeComment(doc, target.commentId)
    } catch {
      // already gone
    }
  }
  return { op: 'clearTarget', removed: removeReviewTarget(doc, targetId) }
}
