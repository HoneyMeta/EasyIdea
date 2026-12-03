/**
 * OpenCode resumes, when it starts, every session whose run was still going when the process ended
 * and every background sub-agent left in its job table ("The server restarted while you were
 * working. Continue…"), and calls the model again with nobody watching. EasyIdea releases those runs
 * in the database before OpenCode opens it, so a run cut off by a quit, kill or crash never starts
 * again on its own.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { releaseInterruptedRuns } from '../interruptedRuns'

// real files: the main test setup mocks these modules
vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

const dirs: string[] = []

function tempDatabase(schema: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-interrupted-'))
  dirs.push(dir)
  const file = path.join(dir, 'opencode.db')
  const db = new DatabaseSync(file)
  for (const statement of schema) db.exec(statement)
  db.close()
  return file
}

const OPENCODE_TABLES = [
  'create table session_v2 (id text primary key, parent_id text, time_suspended integer, resume_attempts integer not null default 0)',
  'create table job (notification_id text primary key, id text not null, session_id text not null, child_session_id text, kind text not null, status text not null, recovery text not null)',
  "insert into session_v2 values ('ses_report', null, 1796147260264, 0)",
  "insert into session_v2 values ('ses_child', 'ses_report', 1796147260300, 2)",
  "insert into session_v2 values ('ses_idle', null, null, 0)",
  "insert into job values ('msg_1', 'job_1', 'ses_report', 'ses_child', 'subagent', 'running', '{}')",
  "insert into job values ('msg_2', 'job_2', 'ses_report', 'ses_other', 'subagent', 'completed', '{}')"
]

function read(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(sql).all()
  } finally {
    db.close()
  }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('releaseInterruptedRuns', () => {
  it('clears the runs left suspended and the background jobs left over', () => {
    const file = tempDatabase(OPENCODE_TABLES)

    expect(releaseInterruptedRuns(file)).toEqual({ sessions: 2, jobs: 2 })

    expect(read(file, 'select id, time_suspended, resume_attempts from session_v2 order by id')).toEqual([
      { id: 'ses_child', time_suspended: null, resume_attempts: 0 },
      { id: 'ses_idle', time_suspended: null, resume_attempts: 0 },
      { id: 'ses_report', time_suspended: null, resume_attempts: 0 }
    ])
    expect(read(file, 'select count(*) as n from job')).toEqual([{ n: 0 }])
  })

  it('has nothing to do after a clean shutdown', () => {
    const file = tempDatabase(OPENCODE_TABLES.slice(0, 2))
    expect(releaseInterruptedRuns(file)).toEqual({ sessions: 0, jobs: 0 })
  })

  it('leaves a database without these tables and a missing database alone', () => {
    const file = tempDatabase(['create table other (id text)'])
    expect(releaseInterruptedRuns(file)).toEqual({ sessions: 0, jobs: 0 })
    expect(releaseInterruptedRuns(path.join(path.dirname(file), 'missing.db'))).toEqual({ sessions: 0, jobs: 0 })
    expect(fs.existsSync(path.join(path.dirname(file), 'missing.db'))).toBe(false)
  })

  it('runs in the host before OpenCode opens the database', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../entry.ts'), 'utf8')
    const release = source.indexOf('releaseInterruptedRuns(init.databasePath)')
    const create = source.indexOf('OpenCode.create(')
    expect(release).toBeGreaterThan(0)
    expect(release).toBeLessThan(create)
  })
})
