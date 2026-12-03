import { describe, expect, it } from 'vitest'

import type { ExperimentRun } from '../experimentRunsCore'
import {
  buildWeeklyDigestData,
  buildWeeklyDigestFileName,
  type DigestProjectInput,
  formatLocalDate,
  isNoiseCommit,
  renderWeeklyDigestFacts,
  resolveDigestRange
} from '../weeklyDigestCore'

const NOW = new Date(2026, 10, 10, 15, 0, 0)
const range = resolveDigestRange({ now: NOW })
const local = (day: number, hour = 10) => new Date(2026, 10, day, hour, 0, 0)
const iso = (day: number, hour = 10) => local(day, hour).toISOString()
const unix = (day: number, hour = 10) => Math.floor(local(day, hour).getTime() / 1000)

function run(partial: Partial<ExperimentRun>): ExperimentRun {
  return {
    id: 'r',
    seq: 1,
    source: 'assistant-bash',
    command: 'python train.py',
    args: [],
    params: {},
    startedAt: iso(9),
    exitCode: 0,
    metrics: {},
    metricSources: [],
    artifacts: [],
    ...partial
  }
}

const project: DigestProjectInput = {
  id: 'p1',
  name: '水声识别',
  statusId: 'experimenting',
  progress: 60,
  statusHistory: [
    { at: iso(9), source: 'ai', progress: 60, note: '完成消融实验' },
    { at: iso(5), source: 'user', statusId: 'experimenting' },
    { at: iso(1), source: 'user', statusId: 'idea', progress: 40 }
  ],
  todos: [
    { id: 't1', text: '跑消融实验', done: true, createdAt: iso(2), doneAt: iso(8) },
    { id: 't2', text: '写方法部分', done: false, createdAt: iso(6), dueDate: '2026-11-20' },
    { id: 't3', text: '整理数据集', done: false, createdAt: iso(1), dueDate: '2026-11-08' },
    { id: 't4', text: '旧的已完成', done: true, createdAt: iso(1), doneAt: iso(2) }
  ]
}

const statusLabel = (id: string) => ({ idea: '构思', experimenting: '实验中' })[id] || id

describe('resolveDigestRange', () => {
  it('defaults to the last 7 days including today', () => {
    expect(range.sinceDate).toBe('2026-11-04')
    expect(range.untilDate).toBe('2026-11-10')
    expect(range.until.getHours()).toBe(23)
  })

  it('accepts explicit dates, a day count and swaps reversed ranges', () => {
    expect(resolveDigestRange({ since: '2026-11-01', until: '2026-11-03', now: NOW })).toMatchObject({
      sinceDate: '2026-11-01',
      untilDate: '2026-11-03'
    })
    expect(resolveDigestRange({ days: 14, now: NOW }).sinceDate).toBe('2026-10-28')
    expect(resolveDigestRange({ since: '2026-11-09', until: '2026-11-02', now: NOW })).toMatchObject({
      sinceDate: '2026-11-02',
      untilDate: '2026-11-09'
    })
    expect(formatLocalDate(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('buildWeeklyDigestData', () => {
  const data = buildWeeklyDigestData({
    project,
    range,
    statusLabel,
    now: NOW,
    commits: [
      { oid: 'aaaaaaa111', message: 'feat(coding): 加入消融实验', timestamp: unix(8), files: ['codes/train.py'] },
      { oid: 'bbbbbbb222', message: '自动备份', timestamp: unix(7), files: ['.easyidea/db_backup.json'] },
      { oid: 'ccccccc333', message: '初版提交', timestamp: unix(5) },
      { oid: 'ddddddd444', message: 'docs: 上周的', timestamp: unix(2) },
      {
        oid: 'eeeeeee555',
        message: 'feat(writing): 方法初稿',
        timestamp: unix(6),
        files: ['paper/main.tex', 'opencode.json']
      }
    ],
    runs: [
      run({ id: 'a', seq: 3, commit: '40bda8d', metrics: { accuracy: 0.983 } }),
      run({ id: 'b', seq: 4, exitCode: 1, startedAt: iso(9, 11) }),
      run({ id: 'c', seq: 1, startedAt: iso(1) })
    ]
  })

  it('collects status and progress changes in range with their previous values', () => {
    expect(data.status).toEqual({
      current: '实验中',
      changes: [{ at: iso(5), from: '构思', to: '实验中', note: undefined, source: 'user' }]
    })
    expect(data.progress).toEqual({
      start: 40,
      end: 60,
      changes: [{ at: iso(9), from: 40, to: 60, note: '完成消融实验' }]
    })
  })

  it('keeps only real commits in range, oldest first, without noise files', () => {
    expect(data.commits).toEqual([
      {
        shortOid: 'eeeeeee',
        date: '2026-11-06',
        message: 'feat(writing): 方法初稿',
        files: ['paper/main.tex'],
        fileCount: 1
      },
      {
        shortOid: 'aaaaaaa',
        date: '2026-11-08',
        message: 'feat(coding): 加入消融实验',
        files: ['codes/train.py'],
        fileCount: 1
      }
    ])
    expect(isNoiseCommit({ oid: 'x', message: 'chore', timestamp: 0, files: ['opencode.json'] })).toBe(true)
    expect(isNoiseCommit({ oid: 'x', message: 'chore', timestamp: 0 })).toBe(false)
  })

  it('splits todos into completed, added, overdue and upcoming', () => {
    expect(data.todos.completed).toEqual([{ text: '跑消融实验', doneAt: iso(8) }])
    expect(data.todos.added.map((todo) => todo.text)).toEqual(['写方法部分'])
    expect(data.todos.overdue).toEqual([{ text: '整理数据集', dueDate: '2026-11-08' }])
    expect(data.todos.upcoming).toEqual([{ text: '写方法部分', dueDate: '2026-11-20' }])
    expect(data.todos.openCount).toBe(2)
  })

  it('includes runs in range with citations and counts failures', () => {
    expect(data.runs.map((item) => [item.seq, item.citeAs, item.metrics])).toEqual([
      [3, 'run #3, commit 40bda8d', { accuracy: 0.983 }],
      [4, 'run #4', {}]
    ])
    expect(data.failedRunCount).toBe(1)
    expect(data.isEmpty).toBe(false)
  })

  it('marks a project without activity as empty and says so in the facts', () => {
    const empty = buildWeeklyDigestData({
      project: { id: 'p2', name: '空课题' },
      range,
      statusLabel,
      commits: [],
      runs: [],
      now: NOW
    })
    expect(empty.isEmpty).toBe(true)
    const facts = renderWeeklyDigestFacts([empty])
    expect(facts).toContain('## 空课题（2026-11-04 ~ 2026-11-10）')
    expect(facts).toContain('没有存档提交、状态变化、待办变化或实验记录')
  })

  it('renders facts with commits, todos and run metrics', () => {
    const facts = renderWeeklyDigestFacts([data])
    expect(facts).toContain('- 状态：构思 → 实验中')
    expect(facts).toContain('- 进度：40% → 60%')
    expect(facts).toContain('- 状态备注：完成消融实验')
    expect(facts).toContain('  - 2026-11-08 aaaaaaa feat(coding): 加入消融实验（codes/train.py）')
    expect(facts).toContain('- 完成的待办：跑消融实验')
    expect(facts).toContain('- 已逾期未完成：整理数据集（截止 2026-11-08）')
    expect(facts).toContain('  - run #3, commit 40bda8d：python train.py（退出码 0；指标 accuracy=0.983）')
  })
})

describe('buildWeeklyDigestFileName', () => {
  it('uses the end date and a safe title', () => {
    expect(buildWeeklyDigestFileName('2026-11-10')).toBe('2026-11-10-本周进展.md')
    expect(buildWeeklyDigestFileName('2026-11-10', '组会/汇报:第3周')).toBe('2026-11-10-组会 汇报 第3周.md')
  })
})
