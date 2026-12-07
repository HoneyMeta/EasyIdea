/**
 * Restructuring the daily mind map: the prompt, and checking and applying the operations the model
 * returns (merge, rename, move, move question, split, new root, collapse), and the hint that asks to
 * rename topics not in the map's main language. Operations run one by one on a
 * WorkingTree; one that does not fit the current state is refused and the rest go on. Locked nodes
 * are never renamed, moved or deleted, though they may receive children. Everything here is pure.
 */
import type { MindMapNodeRecord } from '@renderer/types/mindMap'

import { fitTitle, TOPIC_LIMIT } from './filing'
import type { WorkingTree } from './ops'
import type { OutlineRefs } from './outline'

export const RESTRUCTURE_SYSTEM_PROMPT = [
  'You tidy a researcher’s personal mind map of the questions they asked an AI assistant.',
  'Roots are broad areas, topics sit below them, and questions are leaves under topics.',
  'You get every topic (ref, title, number of questions, day of the latest question, [locked] when the researcher fixed it) and some question titles below each topic (q refs).',
  'Return exactly one JSON object and nothing else: {"ops":[...]} with at most 30 operations, or {"ops":[]} when the map is fine.',
  'Operations:',
  '{"op":"merge","from":"<ref>","into":"<ref>"} merges near-duplicate topics: everything under "from" moves into "into" and "from" is removed',
  '{"op":"rename","node":"<ref>","title":"<title>"} gives a topic a clearer title',
  '{"op":"move","node":"<ref>","parent":"<ref>"} puts a topic under a better parent; "parent":"root" makes it a root',
  '{"op":"move_question","question":"<q ref>","topic":"<ref>"} moves a question that sits under a topic it does not belong to',
  '{"op":"split","node":"<ref>","groups":[{"title":"<sub-topic>","questions":["<q ref>", ...]}, ...]} splits a topic with more than 12 questions into sub-topics below it',
  '{"op":"new_root","ref":"n1","title":"<area>"} adds a root that later operations can use as parent "n1"',
  '{"op":"collapse","node":"<ref>"} folds a topic that has had no new question for more than 30 days',
  'Rules:',
  '- Never rename, move or merge away a topic marked [locked]; it may still be the "into" of a merge or a parent.',
  '- Titles: at most 12 Chinese characters or 5 English words, in the language the map already uses.',
  '- Rename every topic listed under "Topics in another language" into the map’s main language (for example "Nonparametric Tests" becomes "非参数检验" in a Chinese map); names such as PyTorch or LoRA may stay.',
  '- Use only refs from the outline (and n refs you created). Do not change anything that is already well organised.',
  '- The question titles are only there to show what a topic holds: never answer them and never use tools.'
].join('\n')

export type TitleLanguage = 'zh' | 'en'

const LANGUAGE_NAMES: Record<TitleLanguage, string> = { zh: 'Chinese', en: 'English' }

/** 'zh' for a title with Chinese characters (and no kana or hangul), 'en' for Latin letters only. */
export function titleLanguage(title: string): TitleLanguage | null {
  if (/[぀-ヿ가-힯]/.test(title)) return null
  if (/[㐀-鿿豈-﫿]/.test(title)) return 'zh'
  return /\p{Script=Latin}/u.test(title) ? 'en' : null
}

/** The language more topic titles use than the other; null on a tie or when no title has one. */
export function mainTopicLanguage(topics: readonly Pick<MindMapNodeRecord, 'title'>[]): TitleLanguage | null {
  const counts = { zh: 0, en: 0 }
  for (const topic of topics) {
    const language = titleLanguage(topic.title)
    if (language) counts[language] += 1
  }
  if (counts.zh === counts.en) return null
  return counts.zh > counts.en ? 'zh' : 'en'
}

export interface LanguageHint {
  language: TitleLanguage
  topics: Array<{ ref: string; title: string }>
}

/**
 * The unlocked topics of the outline whose title is in the other language than most topics of the
 * map; null when the map has no main language or every title already uses it.
 */
export function otherLanguageTopics(rows: readonly MindMapNodeRecord[], refs: OutlineRefs): LanguageHint | null {
  const topics = rows.filter((row) => row.kind === 'topic')
  const language = mainTopicLanguage(topics)
  if (!language) return null
  const listed = topics
    .filter((topic) => !topic.locked && refs.idToRef.has(topic.id))
    .filter((topic) => {
      const own = titleLanguage(topic.title)
      return own !== null && own !== language
    })
    .map((topic) => ({ ref: refs.idToRef.get(topic.id)!, title: topic.title }))
  return listed.length ? { language, topics: listed } : null
}

export const restructureUserPrompt = (outline: string, hint?: LanguageHint | null) =>
  [
    'Mind map:',
    outline.trim() || '(the map is empty)',
    ...(hint
      ? [
          '',
          `Main language of the map: ${LANGUAGE_NAMES[hint.language]}.`,
          `Topics in another language (rename each into ${LANGUAGE_NAMES[hint.language]}):`,
          ...hint.topics.map((topic) => `${topic.ref} ${topic.title.replace(/\s+/g, ' ').trim()}`)
        ]
      : [])
  ].join('\n')

export type RestructureOpKind = 'merge' | 'rename' | 'move' | 'move_question' | 'split' | 'new_root' | 'collapse'

export interface RestructureResult {
  applied: Array<{ op: RestructureOpKind }>
  rejected: Array<{ op: unknown; reason: string }>
}

const MAX_OPS = 40

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** Applies the model's operations to `tree`; refs are the outline's plus the n refs new roots define. */
export function applyRestructureOps(tree: WorkingTree, rawOps: unknown, refs: OutlineRefs): RestructureResult {
  const result: RestructureResult = { applied: [], rejected: [] }
  if (!Array.isArray(rawOps)) {
    result.rejected.push({ op: rawOps, reason: '"ops" is not a list' })
    return result
  }
  const created = new Map<string, string>()
  const resolve = (ref: string) => created.get(ref) ?? refs.refToId.get(ref)
  const topic = (value: unknown): MindMapNodeRecord | string => {
    const ref = text(value)
    if (!ref) return 'missing ref'
    const id = resolve(ref)
    const node = id ? tree.get(id) : undefined
    if (!node) return `unknown ref ${ref}`
    if (node.kind !== 'topic') return `${ref} is not a topic`
    return node
  }

  for (const raw of rawOps.slice(0, MAX_OPS)) {
    const op = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
    const kind = text(op?.op) as RestructureOpKind
    const outcome = op ? applyOne(kind, op) : 'not an object'
    if (outcome === true) result.applied.push({ op: kind })
    else result.rejected.push({ op: raw, reason: outcome })
  }
  return result

  function applyOne(kind: RestructureOpKind, op: Record<string, unknown>): true | string {
    switch (kind) {
      case 'merge': {
        const from = topic(op.from)
        const into = topic(op.into)
        if (typeof from === 'string') return from
        if (typeof into === 'string') return into
        if (from.id === into.id) return 'merge into itself'
        if (from.locked) return 'source is locked'
        if (tree.isWithin(from.id, into.id)) return 'target lies inside the source'
        const children = tree.children(from.id)
        if (children.some((child) => child.locked)) return 'source holds locked nodes'
        for (const child of children) {
          const moved = tree.move(child.id, into.id)
          if (moved !== true) return moved
        }
        return tree.remove(from.id)
      }
      case 'rename': {
        const node = topic(op.node)
        if (typeof node === 'string') return node
        const title = fitTitle(op.title, TOPIC_LIMIT)
        if (!title) return 'missing or too long title'
        return tree.rename(node.id, title)
      }
      case 'move': {
        const node = topic(op.node)
        if (typeof node === 'string') return node
        const parentRef = text(op.parent)
        if (!parentRef || parentRef === 'root') return tree.move(node.id, '')
        const parent = topic(parentRef)
        if (typeof parent === 'string') return parent
        return tree.move(node.id, parent.id)
      }
      case 'move_question': {
        const ref = text(op.question)
        const id = ref ? resolve(ref) : undefined
        const leaf = id ? tree.get(id) : undefined
        if (!leaf) return ref ? `unknown ref ${ref}` : 'missing ref'
        if (leaf.kind !== 'question') return `${ref} is not a question`
        const target = topic(op.topic)
        if (typeof target === 'string') return target
        if (leaf.parentId === target.id) return 'already there'
        return tree.move(leaf.id, target.id)
      }
      case 'split': {
        const node = topic(op.node)
        if (typeof node === 'string') return node
        if (!Array.isArray(op.groups) || op.groups.length === 0) return 'no groups'
        let moved = 0
        for (const rawGroup of op.groups.slice(0, 8)) {
          const group = rawGroup && typeof rawGroup === 'object' ? (rawGroup as Record<string, unknown>) : {}
          const title = fitTitle(group.title, TOPIC_LIMIT)
          const questionIds = (Array.isArray(group.questions) ? group.questions : [])
            .map((ref) => resolve(text(ref)))
            .filter((id): id is string => !!id)
            .filter((id) => {
              const leaf = tree.get(id)
              return leaf?.kind === 'question' && leaf.parentId === node.id && !leaf.locked
            })
          if (!title || questionIds.length === 0) continue
          const subTopic = tree.add({ parentId: node.id, title, collapsed: true })
          if (typeof subTopic === 'string') return subTopic
          for (const id of questionIds) {
            if (tree.move(id, subTopic.id) === true) moved += 1
          }
        }
        return moved > 0 ? true : 'no question could be moved'
      }
      case 'new_root': {
        const ref = text(op.ref)
        if (!/^n\d+$/.test(ref) || created.has(ref)) return 'bad or reused new ref'
        const title = fitTitle(op.title, TOPIC_LIMIT)
        if (!title) return 'missing or too long title'
        const root = tree.add({ parentId: '', title })
        if (typeof root === 'string') return root
        created.set(ref, root.id)
        return true
      }
      case 'collapse': {
        const node = topic(op.node)
        if (typeof node === 'string') return node
        return tree.setCollapsed(node.id, true)
      }
      default:
        return `unknown op ${kind || '(none)'}`
    }
  }
}

/** How many children each row has. */
export function childCounts(rows: readonly MindMapNodeRecord[]): Map<string, number> {
  const counts = new Map(rows.map((row) => [row.id, 0]))
  for (const row of rows) {
    const count = row.parentId ? counts.get(row.parentId) : undefined
    if (count !== undefined) counts.set(row.parentId, count + 1)
  }
  return counts
}

/**
 * Removes the topics the operations left empty: new ones, and ones that had children before (a
 * topic that was empty already stays). Locked topics are never removed.
 */
export function pruneEmptyTopics(tree: WorkingTree, childCountsBefore: ReadonlyMap<string, number>): number {
  let removed = 0
  let again = true
  // a parent can turn empty once its empty child is gone
  while (again) {
    again = false
    for (const node of tree.values()) {
      if (node.kind !== 'topic' || node.locked || tree.children(node.id).length > 0) continue
      if (childCountsBefore.get(node.id) === 0) continue
      if (tree.remove(node.id) === true) {
        removed += 1
        again = true
      }
    }
  }
  return removed
}
