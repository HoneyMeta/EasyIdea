import { describe, expect, it } from 'vitest'

import { addComment, listComments } from '../comments'
import { computeLayout } from '../layout'
import { clearTarget, createProposal, resolveProposal } from '../proposals'
import {
  hydrateReviewTargets,
  readLegacyReviewTargets,
  readReviewTargets,
  REVIEW_TARGETS_NS,
  upsertReviewTarget
} from '../reviewTargets'
import { listRevisions } from '../revisions'
import { validateDocx } from '../validate'
import { mainXml, openSpec, p, r, reopen, SECT } from './helpers'

describe('review targets', () => {
  it('stores targets in a custom XML part and round-trips', () => {
    const doc = openSpec(p(r('text'), 'AAAA0001') + SECT)
    upsertReviewTarget(doc, {
      targetId: 't1',
      kind: 'ai_rate',
      score: 87,
      riskLevel: 'high',
      paraIds: ['AAAA0001'],
      originalText: 'a < b & "c"'
    })
    upsertReviewTarget(doc, { targetId: 't1', status: 'rewriting', kind: 'ai_rate' })
    upsertReviewTarget(doc, { targetId: 't2', kind: 'polish' })
    const again = reopen(doc)
    const targets = readReviewTargets(again)
    expect(targets.map((t) => [t.targetId, t.kind, t.score ?? null, t.status ?? null])).toEqual([
      ['t1', 'ai_rate', 87, 'rewriting'],
      ['t2', 'polish', null, null]
    ])
    expect(targets[0].originalText).toBe('a < b & "c"')
    expect(targets[0].paraIds).toEqual(['AAAA0001'])
    expect(again.pkg.partNames()).toContain('customXml/item1.xml')
    expect(again.pkg.getText('customXml/item1.xml')).toContain(REVIEW_TARGETS_NS)
    expect(validateDocx(again).filter((issue) => issue.level === 'error')).toEqual([])
  })

  it('reads legacy comment-body metadata', () => {
    const doc = openSpec(p(r('原句需要改写。'), 'BBBB0001') + SECT)
    addComment(doc, {
      anchor: { paragraph: 'BBBB0001', start: 0, end: 7 },
      author: 'EasyIdea',
      text: 'EasyIdea rewrite proposal\nKind: polish\nStatus: pending\nAI 改写：新句子。\n原文：原句需要改写。\nEasyIdea target: tgt-9\nEasyIdea metadata: {"easyidea":"docx-review-target","easyideaTargetId":"tgt-9","kind":"polish","proposalText":"新句子。"}'
    })
    addComment(doc, { anchor: { paragraph: 'BBBB0001', start: 0, end: 2 }, author: 'Advisor', text: '原文：这里要改' })
    const legacy = readLegacyReviewTargets(doc)
    expect(legacy.length).toBe(1)
    expect(legacy[0]).toMatchObject({
      targetId: 'tgt-9',
      kind: 'proposal',
      proposalText: '新句子。',
      sourceKind: 'polish'
    })
    expect(hydrateReviewTargets(doc).length).toBe(1)
  })

  it('creates proposals as tracked changes with a comment and accepts/rejects them', () => {
    const doc = openSpec(p(r('The results are very good.', '<w:b/>'), 'CCCC0001') + SECT)
    const proposal = createProposal(doc, {
      paragraph: 'CCCC0001',
      quote: 'very good',
      proposalText: 'excellent',
      sourceKind: 'polish',
      proposalSummary: '更正式'
    })
    expect(proposal.replacementVerified).toBe(true)
    expect(proposal.exactRangeVerified).toBe(true)
    expect(listRevisions(doc).every((rev) => rev.author === 'EasyIdea AI')).toBe(true)
    expect(mainXml(doc)).not.toContain('w:highlight')
    expect(listComments(doc)[0].anchorText).toBe('excellent')
    const reopened = reopen(doc)
    const accepted = resolveProposal(reopened, proposal.target.targetId, true)
    expect(accepted.target?.status).toBe('accepted')
    expect(computeLayout(reopened.resolveParagraph('CCCC0001').el).text).toBe('The results are excellent.')
    const d2 = openSpec(p(r('The results are very good.'), 'CCCC0002') + SECT)
    const p2 = createProposal(d2, { paragraph: 'CCCC0002', quote: 'very good', proposalText: 'excellent' })
    resolveProposal(d2, p2.target.targetId, false)
    expect(computeLayout(d2.resolveParagraph('CCCC0002').el).text).toBe('The results are very good.')
    expect(listComments(d2)).toEqual([])
    clearTarget(d2, p2.target.targetId)
    expect(readReviewTargets(d2)).toEqual([])
    expect(validateDocx(reopen(d2)).filter((issue) => issue.level === 'error')).toEqual([])
  })
})
