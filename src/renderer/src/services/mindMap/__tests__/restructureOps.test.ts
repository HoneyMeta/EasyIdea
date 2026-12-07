import { describe, expect, it } from 'vitest'

import { WorkingTree } from '../ops'
import { buildRestructureOutline } from '../outline'
import {
  applyRestructureOps,
  childCounts,
  mainTopicLanguage,
  otherLanguageTopics,
  pruneEmptyTopics,
  RESTRUCTURE_SYSTEM_PROMPT,
  restructureUserPrompt,
  titleLanguage
} from '../restructureOps'
import { indexMindMap } from '../tree'
import { idMaker, leaf, MAP, node } from './fixtures'

// t1 Writing / t2 Intro (q1 q2) / t3 Introductions (q3) ; t4 Mine [locked] (q4) ; t5 Stats
const rows = [
  node('w', '', 'Writing'),
  node('i1', 'w', 'Intro'),
  leaf('l1', 'i1', 'How to open', { order: 0 }),
  leaf('l2', 'i1', 'Hook sentences', { order: 1 }),
  node('i2', 'w', 'Introductions', { order: 1 }),
  leaf('l3', 'i2', 'Length of an introduction'),
  node('m', '', 'Mine', { order: 1, locked: true }),
  leaf('l4', 'm', 'My own question'),
  node('s', '', 'Stats', { order: 2 })
]

function run(ops: unknown) {
  const outline = buildRestructureOutline(indexMindMap(rows))
  const tree = new WorkingTree(rows, MAP, 10, idMaker())
  const result = applyRestructureOps(tree, ops, outline.refs)
  return { tree, result, refs: outline.refs }
}

describe('restructure operations', () => {
  it('merges a topic into another, moving its children and deleting it', () => {
    const { tree, result } = run([{ op: 'merge', from: 't3', into: 't2' }])
    expect(result.applied).toEqual([{ op: 'merge' }])
    expect(tree.has('i2')).toBe(false)
    expect(tree.get('l3')?.parentId).toBe('i1')
  })

  it('renames, moves, collapses and creates roots that later ops can use', () => {
    const { tree, result } = run([
      { op: 'new_root', ref: 'n1', title: 'Methods' },
      { op: 'move', node: 't5', parent: 'n1' },
      { op: 'rename', node: 't2', title: 'Introductions and hooks' },
      { op: 'collapse', node: 't1' },
      { op: 'move', node: 't2', parent: 'root' }
    ])
    expect(result.rejected).toEqual([])
    const methods = tree.values().find((row) => row.title === 'Methods')!
    expect(tree.get('s')?.parentId).toBe(methods.id)
    expect(tree.get('i1')).toMatchObject({ title: 'Introductions and hooks', parentId: '' })
    expect(tree.get('w')?.collapsed).toBe(true)
  })

  it('splits a big topic into sub-topics of its own questions', () => {
    const { tree, result } = run([{ op: 'split', node: 't2', groups: [{ title: 'Hooks', questions: ['q2', 'q3'] }] }])
    expect(result.applied).toEqual([{ op: 'split' }])
    const hooks = tree.values().find((row) => row.title === 'Hooks')!
    expect(hooks).toMatchObject({ parentId: 'i1', collapsed: true })
    // q3 belongs to another topic and stays there
    expect(tree.get('l2')?.parentId).toBe(hooks.id)
    expect(tree.get('l3')?.parentId).toBe('i2')
  })

  it('moves a question filed under the wrong topic, and refuses refs of the wrong kind', () => {
    const { tree, result } = run([
      { op: 'move_question', question: 'q3', topic: 't5' },
      { op: 'move_question', question: 't2', topic: 't5' },
      { op: 'move_question', question: 'q1', topic: 'q2' },
      { op: 'move_question', question: 'q1', topic: 't2' },
      { op: 'move_question', question: 'q9', topic: 't5' }
    ])
    expect(result.applied).toEqual([{ op: 'move_question' }])
    expect(tree.get('l3')?.parentId).toBe('s')
    expect(result.rejected.map((entry) => entry.reason)).toEqual([
      't2 is not a question',
      'q2 is not a topic',
      'already there',
      'unknown ref q9'
    ])
  })

  it('asks to rename unlocked topics that are not in the map’s main language, and applies the rename', () => {
    const zhRows = [
      node('a', '', '统计建模'),
      node('b', 'a', '混合效应模型'),
      leaf('l1', 'b', '随机斜率什么时候需要加'),
      node('c', 'a', 'Nonparametric Tests', { order: 1 }),
      leaf('l2', 'c', 'Paired t-test or Wilcoxon signed-rank'),
      node('d', 'a', 'Meta Analysis', { order: 2, locked: true }),
      node('e', '', 'PyTorch训练调试', { order: 1 })
    ]
    const outline = buildRestructureOutline(indexMindMap(zhRows))
    const ref = outline.refs.idToRef.get('c')!
    const hint = otherLanguageTopics(zhRows, outline.refs)
    // the locked English topic and the English question are left alone
    expect(hint).toEqual({ language: 'zh', topics: [{ ref, title: 'Nonparametric Tests' }] })
    const prompt = restructureUserPrompt(outline.text, hint)
    expect(prompt).toContain('Main language of the map: Chinese.')
    expect(prompt.split('\n').at(-1)).toBe(`${ref} Nonparametric Tests`)
    expect(RESTRUCTURE_SYSTEM_PROMPT).toContain('Topics in another language')

    const tree = new WorkingTree(zhRows, MAP, 10, idMaker())
    const result = applyRestructureOps(tree, [{ op: 'rename', node: ref, title: '非参数检验' }], outline.refs)
    expect(result.applied).toEqual([{ op: 'rename' }])
    expect(tree.get('c')?.title).toBe('非参数检验')
  })

  it('tells the language of a title and of the map, and adds no hint when the titles agree', () => {
    expect(['LoRA合并', 'Python 数据处理', 'Nonparametric Tests', '2024', 'ベイズ統計'].map(titleLanguage)).toEqual([
      'zh',
      'zh',
      'en',
      null,
      null
    ])
    expect(mainTopicLanguage([{ title: '统计' }, { title: 'Stats' }])).toBeNull()
    expect(mainTopicLanguage([{ title: 'Writing' }, { title: 'Stats' }, { title: '统计' }])).toBe('en')
    // the fixture map is all English
    const outline = buildRestructureOutline(indexMindMap(rows))
    expect(otherLanguageTopics(rows, outline.refs)).toBeNull()
    expect(restructureUserPrompt(outline.text, null)).not.toContain('Main language')
  })

  it('never renames, moves or merges away a locked node', () => {
    const { tree, result } = run([
      { op: 'rename', node: 't4', title: 'Renamed' },
      { op: 'move', node: 't4', parent: 't1' },
      { op: 'merge', from: 't4', into: 't5' }
    ])
    expect(result.applied).toEqual([])
    expect(result.rejected.map((entry) => entry.reason)).toEqual([
      'node m is locked',
      'node m is locked',
      'source is locked'
    ])
    expect(tree.diff()).toEqual({ put: [], remove: [] })
  })

  it('refuses unknown refs, cycles, questions as topics and malformed lists', () => {
    const { result } = run([
      { op: 'merge', from: 't9', into: 't1' },
      { op: 'move', node: 't1', parent: 't2' },
      { op: 'rename', node: 'q1', title: 'x' },
      { op: 'new_root', ref: 'x1', title: 'Bad ref' },
      { op: 'explode' },
      'nonsense'
    ])
    expect(result.applied).toEqual([])
    expect(result.rejected.map((entry) => entry.reason)).toEqual([
      'unknown ref t9',
      'a node cannot move into its own subtree',
      'q1 is not a topic',
      'bad or reused new ref',
      'unknown op explode',
      'not an object'
    ])
    expect(run({ ops: [] }).result.rejected[0].reason).toBe('"ops" is not a list')
  })

  it('removes the topics the operations left empty, but not ones that were empty before', () => {
    const { tree } = run([
      { op: 'new_root', ref: 'n1', title: 'Unused' },
      { op: 'move', node: 't2', parent: 't5' },
      { op: 'move', node: 't3', parent: 't5' }
    ])
    expect(pruneEmptyTopics(tree, childCounts(rows))).toBe(2)
    expect(tree.values().some((row) => row.title === 'Unused')).toBe(false)
    expect(tree.has('w')).toBe(false)
    expect(tree.has('s')).toBe(true)
    expect(tree.has('m')).toBe(true)
  })
})
