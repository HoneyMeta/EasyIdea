/**
 * EasyIdea review-target metadata, stored in a custom XML part (customXml/itemN.xml +
 * itemPropsN.xml, related from the main document part) whose root is in the namespace
 * "urn:easyidea:docx-review-targets:v1". One <rt:target> per target.
 *
 * A reader for the legacy text fallback the old offline writer put into comment bodies
 * ("AI改写: …", "原文: …", "EasyIdea target: <id>", "EasyIdea metadata: {json}") keeps old
 * documents hydrating.
 */
import { listComments } from './comments'
import type { DocxDocument } from './document'
import { DocxError } from './errors'
import { relativeTarget } from './package'
import { type Document, type Element, elementChildren } from './xml'

export const REVIEW_TARGETS_NS = 'urn:easyidea:docx-review-targets:v1'
const DS_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/customXml'
const REL_CUSTOM_XML = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml'
const REL_CUSTOM_XML_PROPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps'
const CT_CUSTOM_XML_PROPS = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml'

export type ReviewTargetKind = 'polish' | 'ai_rate' | 'plagiarism' | 'proposal'

export interface ReviewTarget {
  targetId: string
  commentId?: string | null
  paraIds?: string[]
  kind: ReviewTargetKind
  sourceKind?: string | null
  score?: number | null
  riskLevel?: string | null
  status?: string | null
  revisionState?: string | null
  previewState?: string | null
  proposalText?: string | null
  proposalSummary?: string | null
  originalText?: string | null
  /** Tracked-change ids of a proposal (comma separated in storage). */
  revisionIds?: string | null
  createdAt?: string | null
  updatedAt?: string | null
  /** Where the record came from when hydrating. */
  source?: 'customXml' | 'legacyComment'
}

const SCALAR_FIELDS = [
  'commentId',
  'revisionIds',
  'kind',
  'sourceKind',
  'score',
  'riskLevel',
  'status',
  'revisionState',
  'previewState',
  'createdAt',
  'updatedAt'
] as const
const TEXT_FIELDS = ['proposalText', 'proposalSummary', 'originalText'] as const
const KINDS = new Set<ReviewTargetKind>(['polish', 'ai_rate', 'plagiarism', 'proposal'])

function findTargetsPart(doc: DocxDocument): string | null {
  const rels = doc.pkg.rels(doc.mainPart)
  for (const rel of rels.byType(REL_CUSTOM_XML)) {
    const part = rels.targetPart(rel)
    if (!part || !doc.pkg.hasPart(part)) continue
    // cheap check before parsing
    if (!doc.pkg.getText(part).includes(REVIEW_TARGETS_NS)) continue
    const root = doc.pkg.getXml(part).documentElement
    if (root?.namespaceURI === REVIEW_TARGETS_NS) return doc.pkg.partName(part)
  }
  return null
}

function randomGuid(): string {
  const hex = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .toUpperCase()
      .padStart(4, '0')
  return `{${hex()}${hex()}-${hex()}-4${hex().slice(1)}-${hex()}-${hex()}${hex()}${hex()}}`
}

function ensureTargetsPart(doc: DocxDocument): { part: string; dom: Document } {
  const existing = findTargetsPart(doc)
  if (existing) return { part: existing, dom: doc.pkg.getXml(existing) }
  let n = 1
  while (doc.pkg.hasPart(`customXml/item${n}.xml`) || doc.pkg.hasPart(`customXml/itemProps${n}.xml`)) n++
  const item = `customXml/item${n}.xml`
  const props = `customXml/itemProps${n}.xml`
  doc.pkg.ensureDefaultContentType('xml', 'application/xml')
  doc.pkg.setPartText(
    item,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<rt:reviewTargets xmlns:rt="${REVIEW_TARGETS_NS}" version="1"></rt:reviewTargets>`
  )
  doc.pkg.setPartText(
    props,
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<ds:datastoreItem ds:itemID="${randomGuid()}" xmlns:ds="${DS_NS}"><ds:schemaRefs><ds:schemaRef ds:uri="${REVIEW_TARGETS_NS}"/></ds:schemaRefs></ds:datastoreItem>`,
    CT_CUSTOM_XML_PROPS
  )
  doc.pkg.rels(item).add(REL_CUSTOM_XML_PROPS, relativeTarget(item, props))
  doc.pkg.rels(doc.mainPart).add(REL_CUSTOM_XML, relativeTarget(doc.mainPart, item))
  return { part: item, dom: doc.pkg.getXml(item) }
}

function parseTarget(el: Element): ReviewTarget | null {
  const targetId = el.getAttribute('targetId')
  if (!targetId) return null
  const kind = (el.getAttribute('kind') || 'polish') as ReviewTargetKind
  const target: ReviewTarget = { targetId, kind: KINDS.has(kind) ? kind : 'polish', source: 'customXml' }
  for (const field of SCALAR_FIELDS) {
    if (field === 'kind') continue
    if (!el.hasAttribute(field)) continue
    const value = el.getAttribute(field)
    if (field === 'score') target.score = value === '' || value === null ? null : Number(value)
    else (target as unknown as Record<string, unknown>)[field] = value
  }
  for (const child of elementChildren(el)) {
    const local = child.localName as string
    if (local === 'paraId') (target.paraIds ??= []).push(child.textContent || '')
    else if ((TEXT_FIELDS as readonly string[]).includes(local))
      (target as unknown as Record<string, unknown>)[local] = child.textContent ?? ''
  }
  return target
}

function buildTarget(dom: Document, target: ReviewTarget): Element {
  const el = dom.createElementNS(REVIEW_TARGETS_NS, 'rt:target')
  el.setAttribute('targetId', target.targetId)
  for (const field of SCALAR_FIELDS) {
    const value = (target as unknown as Record<string, unknown>)[field]
    if (value === undefined || value === null) continue
    el.setAttribute(field, String(value))
  }
  for (const paraId of target.paraIds ?? []) {
    const child = dom.createElementNS(REVIEW_TARGETS_NS, 'rt:paraId')
    child.appendChild(dom.createTextNode(paraId))
    el.appendChild(child)
  }
  for (const field of TEXT_FIELDS) {
    const value = target[field]
    if (value === undefined || value === null) continue
    const child = dom.createElementNS(REVIEW_TARGETS_NS, `rt:${field}`)
    child.appendChild(dom.createTextNode(value))
    el.appendChild(child)
  }
  return el
}

/** Targets stored in the custom XML part. */
export function readReviewTargets(doc: DocxDocument): ReviewTarget[] {
  const part = findTargetsPart(doc)
  if (!part) return []
  const root = doc.pkg.getXml(part).documentElement as Element
  return elementChildren(root)
    .filter((el) => el.localName === 'target' && el.namespaceURI === REVIEW_TARGETS_NS)
    .map(parseTarget)
    .filter((target): target is ReviewTarget => !!target)
}

/** Replace all stored targets. */
export function writeReviewTargets(doc: DocxDocument, targets: ReviewTarget[]): { part: string; count: number } {
  const { part, dom } = ensureTargetsPart(doc)
  const root = dom.documentElement as Element
  for (const child of elementChildren(root)) root.removeChild(child)
  const seen = new Set<string>()
  for (const target of targets) {
    if (!target.targetId) throw new DocxError('targetId is required', 'invalid-argument')
    if (seen.has(target.targetId)) throw new DocxError(`Duplicate targetId ${target.targetId}`, 'invalid-argument')
    seen.add(target.targetId)
    root.appendChild(buildTarget(dom, target))
  }
  doc.pkg.markDirty(part)
  return { part, count: targets.length }
}

/** Insert or update (merge) one target by targetId. */
export function upsertReviewTarget(doc: DocxDocument, target: ReviewTarget): ReviewTarget {
  const now = new Date().toISOString()
  const current = readReviewTargets(doc)
  const index = current.findIndex((item) => item.targetId === target.targetId)
  const merged: ReviewTarget =
    index >= 0
      ? ({ ...current[index], ...stripUndefined(target), updatedAt: target.updatedAt ?? now } as ReviewTarget)
      : ({ createdAt: now, updatedAt: now, ...stripUndefined(target) } as ReviewTarget)
  delete merged.source
  if (index >= 0) current[index] = merged
  else current.push(merged)
  writeReviewTargets(
    doc,
    current.map((item) => ({ ...item, source: undefined }))
  )
  return merged
}

export function removeReviewTarget(doc: DocxDocument, targetId: string): boolean {
  const current = readReviewTargets(doc)
  const next = current.filter((item) => item.targetId !== targetId)
  if (next.length === current.length) return false
  writeReviewTargets(doc, next)
  return true
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>
}

// ---------------------------------------------------------------------------
// Legacy comment-body fallback
// ---------------------------------------------------------------------------

const LEGACY_PROPOSAL = /^AI\s*改写\s*[:：]\s*(.*)$/
const LEGACY_ORIGINAL = /^原文\s*[:：]\s*(.*)$/
const LEGACY_TARGET = /^EasyIdea target\s*[:：]\s*(\S+)/
const LEGACY_METADATA = /^EasyIdea metadata\s*[:：]\s*(\{[\s\S]*\})\s*$/
const LEGACY_KIND = /^Kind\s*[:：]\s*(\S+)/
const LEGACY_STATUS = /^Status\s*[:：]\s*(\S+)/
const AI_RATE = /AI\s*率\s*[:：]\s*(\d+(?:\.\d+)?)\s*%/
const PLAGIARISM = /重复率标注\s*(\d+(?:\.\d+)?)\s*%\s*(\S+)?/

function normalizeKind(value: unknown): ReviewTargetKind | null {
  const text = String(value ?? '').toLowerCase()
  if (KINDS.has(text as ReviewTargetKind)) return text as ReviewTargetKind
  if (text === 'airate' || text === 'ai-rate') return 'ai_rate'
  return null
}

/**
 * Parse targets from comments written by the old offline writer / live bridge text fallback.
 * Only comments carrying an explicit EasyIdea marker are considered (target line, metadata JSON,
 * proposal/original lines, or EasyIdea-authored score comments).
 */
export function readLegacyReviewTargets(doc: DocxDocument): ReviewTarget[] {
  const out: ReviewTarget[] = []
  for (const comment of listComments(doc)) {
    const lines = comment.text.split('\n').map((line) => line.trim())
    let meta: Record<string, unknown> = {}
    let targetId: string | null = null
    let proposalText: string | null = null
    let originalText: string | null = null
    let kind: ReviewTargetKind | null = null
    let status: string | null = null
    let score: number | null = null
    let riskLevel: string | null = null
    let marker = false
    for (const line of lines) {
      const metadata = LEGACY_METADATA.exec(line)
      if (metadata) {
        try {
          meta = JSON.parse(metadata[1])
          marker = true
        } catch {
          // ignore broken JSON
        }
        continue
      }
      const target = LEGACY_TARGET.exec(line)
      if (target) {
        targetId = target[1]
        marker = true
        continue
      }
      const proposal = LEGACY_PROPOSAL.exec(line)
      if (proposal) {
        proposalText = proposal[1]
        marker = true
        continue
      }
      const original = LEGACY_ORIGINAL.exec(line)
      if (original) {
        originalText = original[1]
        continue
      }
      const kindLine = LEGACY_KIND.exec(line)
      if (kindLine) kind = normalizeKind(kindLine[1]) ?? kind
      const statusLine = LEGACY_STATUS.exec(line)
      if (statusLine) status = statusLine[1]
      const aiRate = AI_RATE.exec(line)
      if (aiRate && comment.author.startsWith('EasyIdea')) {
        kind = kind ?? 'ai_rate'
        score = Number(aiRate[1])
        marker = true
      }
      const plagiarism = PLAGIARISM.exec(line)
      if (plagiarism && comment.author.startsWith('EasyIdea')) {
        kind = kind ?? 'plagiarism'
        score = Number(plagiarism[1])
        riskLevel = plagiarism[2] ?? null
        marker = true
      }
      if ((line === '候选预览' || line === 'DOCX 选区引用') && comment.author.startsWith('EasyIdea')) marker = true
    }
    if (!marker) continue
    const metaKind = normalizeKind(meta.kind) ?? normalizeKind(meta.sourceKind)
    const id = String(meta.easyideaTargetId ?? meta.targetId ?? targetId ?? `legacy-comment-${comment.id}`)
    const proposal = (meta.proposalText ?? meta.replacementText ?? proposalText) as string | null | undefined
    out.push({
      targetId: id,
      commentId: comment.id,
      paraIds: comment.anchor?.startParaId ? [comment.anchor.startParaId] : undefined,
      kind: proposal ? 'proposal' : (metaKind ?? kind ?? 'polish'),
      sourceKind: (meta.sourceKind as string) ?? (proposal ? (metaKind ?? kind) : null) ?? null,
      score: meta.score !== undefined ? Number(meta.score) : score,
      riskLevel: (meta.riskLevel as string) ?? riskLevel,
      status: (meta.status as string) ?? status ?? (proposal ? 'proposal' : 'pending'),
      revisionState: (meta.revisionState as string) ?? (proposal ? 'pending' : null),
      previewState: (meta.previewState as string) ?? null,
      proposalText: proposal ?? null,
      proposalSummary: (meta.proposalSummary as string) ?? null,
      originalText: (meta.originalText ??
        meta.sourceExcerpt ??
        meta.text ??
        originalText ??
        comment.anchorText) as string,
      createdAt: comment.date,
      updatedAt: comment.date,
      source: 'legacyComment'
    })
  }
  return out
}

/** Custom-XML targets plus legacy comment targets not already present (by targetId or commentId). */
export function hydrateReviewTargets(doc: DocxDocument): ReviewTarget[] {
  const stored = readReviewTargets(doc)
  const ids = new Set(stored.map((target) => target.targetId))
  const commentIds = new Set(stored.map((target) => target.commentId).filter(Boolean))
  const legacy = readLegacyReviewTargets(doc).filter(
    (target) => !ids.has(target.targetId) && !commentIds.has(target.commentId)
  )
  return [...stored, ...legacy]
}
