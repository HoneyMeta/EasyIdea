import { describe, expect, it } from 'vitest'

import {
  applyPlacement,
  checkPlacement,
  fitTitle,
  LEAF_LIMIT,
  parseJsonObject,
  type Placement,
  TOPIC_LIMIT
} from '../filing'
import { WorkingTree } from '../ops'
import { buildPlacementOutline } from '../outline'
import { indexMindMap } from '../tree'
import { idMaker, leaf, MAP, node } from './fixtures'

const rows = [node('a', '', '论文写作'), node('a1', 'a', '引言', { collapsed: true }), leaf('q1', 'a1', '引言怎么开头')]

function setup() {
  const outline = buildPlacementOutline(indexMindMap(rows), '')
  return { refs: outline.refs, tree: new WorkingTree(rows, MAP, 50, idMaker()) }
}

describe('titles from the model', () => {
  it('keeps short titles and strips quotes and final punctuation', () => {
    expect(fitTitle('「引言怎么写？」', LEAF_LIMIT)).toBe('引言怎么写')
    expect(fitTitle('  "How to write an introduction."  ', LEAF_LIMIT)).toBe('How to write an introduction')
  })

  it('clips titles up to twice the limit and refuses longer ones', () => {
    expect(fitTitle('one two three four five six seven eight nine ten', LEAF_LIMIT)).toBe(
      'one two three four five six seven eight…'
    )
    expect(fitTitle('一二三四五六七八九十一二三四', TOPIC_LIMIT)).toBe('一二三四五六七八九十一二…')
    expect(fitTitle('a b c d e f g h i j k l m n o p q', LEAF_LIMIT)).toBeNull()
    expect(fitTitle('', LEAF_LIMIT)).toBeNull()
    expect(fitTitle(42, LEAF_LIMIT)).toBeNull()
  })

  it('counts a Latin word as one unit inside a Chinese title', () => {
    expect(fitTitle('用 Python 画图', TOPIC_LIMIT)).toBe('用 Python 画图')
  })
})

describe('parsing the model answer', () => {
  it('reads plain, fenced and wrapped JSON objects', () => {
    expect(parseJsonObject('{"action":"skip"}')).toEqual({ action: 'skip' })
    expect(parseJsonObject('```json\n{"action":"skip"}\n```')).toEqual({ action: 'skip' })
    expect(parseJsonObject('Sure! {"action":"skip"} Hope this helps')).toEqual({ action: 'skip' })
  })

  it('returns null for anything else', () => {
    for (const bad of ['', 'no json here', '[1,2]', '{"action":', 'null', undefined, null]) {
      expect(parseJsonObject(bad as string)).toBeNull()
    }
  })
})

describe('checking a placement', () => {
  it('accepts the four answer shapes', () => {
    const { refs, tree } = setup()
    expect(checkPlacement({ action: 'place', topic: 't2', title: '引言写多长' }, refs, tree)).toEqual({
      ok: true,
      placement: { action: 'place', topicId: 'a1', title: '引言写多长' }
    })
    expect(
      checkPlacement({ action: 'new_topic', parent: 't1', topic_title: '摘要', title: '摘要写什么' }, refs, tree)
    ).toMatchObject({ ok: true, placement: { action: 'new_topic', parentId: 'a', topicTitle: '摘要' } })
    expect(checkPlacement({ action: 'new_root', root_title: '统计', title: 't 检验' }, refs, tree)).toEqual({
      ok: true,
      placement: { action: 'new_root', rootTitle: '统计', title: 't 检验' }
    })
    expect(checkPlacement({ action: 'SKIP' }, refs, tree)).toEqual({ ok: true, placement: { action: 'skip' } })
  })

  it('refuses invented refs, questions as targets, missing titles and unknown actions', () => {
    const { refs, tree } = setup()
    expect(checkPlacement({ action: 'place', topic: 't9', title: 'x 题' }, refs, tree)).toEqual({
      ok: false,
      error: 'unknown ref t9'
    })
    refs.refToId.set('q1', 'q1')
    expect(checkPlacement({ action: 'place', topic: 'q1', title: '某题' }, refs, tree)).toEqual({
      ok: false,
      error: 'ref q1 is not a topic'
    })
    expect(checkPlacement({ action: 'place', topic: 't2' }, refs, tree)).toMatchObject({ ok: false })
    expect(checkPlacement({ action: 'new_topic', parent: 't1', title: '标题' }, refs, tree)).toMatchObject({
      ok: false,
      error: 'missing or too long "topic_title"'
    })
    expect(checkPlacement({ action: 'move', title: '标题' }, refs, tree)).toEqual({
      ok: false,
      error: 'unknown action move'
    })
    expect(checkPlacement('place', refs, tree)).toEqual({ ok: false, error: 'not an object' })
  })

  it('refuses a topic that was deleted after the outline was made', () => {
    const { refs, tree } = setup()
    tree.remove('a1', { asUser: true })
    expect(checkPlacement({ action: 'place', topic: 't2', title: '题' }, refs, tree)).toEqual({
      ok: false,
      error: 'ref t2 no longer exists'
    })
  })
})

describe('applying a placement', () => {
  const apply = (placement: Placement) => {
    const { tree } = setup()
    const leafRow = applyPlacement(tree, placement, 'question-9')
    return { tree, leafRow }
  }

  it('adds the question leaf under an existing topic', () => {
    const { leafRow } = apply({ action: 'place', topicId: 'a1', title: '引言写多长' })
    expect(leafRow).toMatchObject({ parentId: 'a1', kind: 'question', questionId: 'question-9', title: '引言写多长' })
  })

  it('creates a folded topic, or reuses one with the same title', () => {
    const created = apply({ action: 'new_topic', parentId: 'a', topicTitle: '摘要', title: '摘要写什么' })
    const topic = created.tree.get(created.leafRow!.parentId)
    expect(topic).toMatchObject({ parentId: 'a', title: '摘要', collapsed: true, kind: 'topic' })
    expect(topic?.locked).toBeUndefined()

    const reused = apply({ action: 'new_topic', parentId: 'a', topicTitle: ' 引言 ', title: '引言写多长' })
    expect(reused.leafRow?.parentId).toBe('a1')
  })

  it('creates an open root with an optional folded topic', () => {
    const { tree, leafRow } = apply({ action: 'new_root', rootTitle: '统计', topicTitle: '检验', title: 't 检验' })
    const topic = tree.get(leafRow!.parentId)!
    expect(topic).toMatchObject({ title: '检验', collapsed: true })
    expect(tree.get(topic.parentId)).toMatchObject({ parentId: '', title: '统计' })
    expect(tree.get(topic.parentId)?.collapsed).toBeUndefined()
  })

  it('files nothing for a skip', () => {
    const { tree, leafRow } = apply({ action: 'skip' })
    expect(leafRow).toBeNull()
    expect(tree.diff()).toEqual({ put: [], remove: [] })
  })
})
