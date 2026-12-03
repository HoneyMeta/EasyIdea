import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { prepareOpenCodeV2Database, type PrepareOpenCodeV2DatabaseOptions } from '../migration'

vi.unmock('node:fs')
vi.unmock('node:os')
vi.unmock('node:path')

interface SessionSpec {
  id: string
  title?: string
  parent?: string
  messages?: number
}

// A reduced V1 (OpenCode 1.18) schema: enough tables and foreign keys to exercise the copy and merges.
const V1_SCHEMA = `
  CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL);
  CREATE TABLE project (id TEXT PRIMARY KEY, worktree TEXT NOT NULL);
  CREATE TABLE account (id TEXT PRIMARY KEY, email TEXT NOT NULL);
  CREATE TABLE session (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    parent_id TEXT,
    title TEXT NOT NULL,
    time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL
  );
  CREATE TABLE message (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
    time_created INTEGER NOT NULL,
    data TEXT NOT NULL
  );
  CREATE TABLE part (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    data TEXT NOT NULL
  );
`

function createV1Db(file: string, sessions: SessionSpec[], options: { migrations?: string[] } = {}): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = WAL')
    db.exec(V1_SCHEMA)
    db.exec("INSERT INTO project (id, worktree) VALUES ('global', '/')")
    for (const id of options.migrations ?? ['0001_init']) {
      db.prepare('INSERT INTO migration (id, time_completed) VALUES (?, 1)').run(id)
    }
    db.prepare("INSERT INTO account (id, email) VALUES (?, 'someone@example.invalid')").run(
      `acc-${path.basename(file)}`
    )
    for (const session of sessions) insertSession(db, session)
  } finally {
    db.close()
  }
}

function insertSession(db: DatabaseSync, session: SessionSpec): void {
  db.prepare(
    "INSERT INTO session (id, project_id, parent_id, title, time_created, time_updated) VALUES (?, 'global', ?, ?, 1, 1)"
  ).run(session.id, session.parent ?? null, session.title ?? `EasyIdea · ${session.id}`)
  for (let index = 0; index < (session.messages ?? 1); index++) {
    const messageID = `${session.id}-m${index}`
    db.prepare("INSERT INTO message (id, session_id, time_created, data) VALUES (?, ?, 1, '{}')").run(
      messageID,
      session.id
    )
    db.prepare("INSERT INTO part (id, message_id, session_id, data) VALUES (?, ?, ?, '{}')").run(
      `${messageID}-p`,
      messageID,
      session.id
    )
  }
}

function readDb<T>(file: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

const sessionIds = (file: string) =>
  readDb(file, (db) =>
    db
      .prepare('SELECT id FROM session ORDER BY id')
      .all()
      .map((row) => String(row.id))
  )
const count = (file: string, table: string) =>
  readDb(file, (db) => Number(db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()?.n))

/**
 * sha256 of every file under `dir`, keyed by relative path (detects modified and newly created files).
 * A `-shm` file is only recorded as present: every WAL reader updates its read marks.
 */
function fingerprint(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else
        result[path.relative(dir, full)] = entry.name.endsWith('-shm')
          ? 'present'
          : createHash('sha256').update(fs.readFileSync(full)).digest('hex')
    }
  }
  walk(dir)
  return result
}

describe('prepareOpenCodeV2Database', () => {
  const roots: string[] = []
  const makeHome = () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-oc2-migration-'))
    roots.push(home)
    return home
  }
  const layout = (home: string) => ({
    target: path.join(home, '.easyidea', 'opencode-v2', 'opencode.db'),
    v1Dir: path.join(home, '.easyidea', 'opencode-runtime', 'data', 'opencode'),
    primary: path.join(home, '.easyidea', 'opencode-runtime', 'data', 'opencode', 'opencode-stable.db'),
    appData: path.join(home, 'AppData', 'Roaming'),
    shared: path.join(home, '.local', 'share', 'opencode')
  })
  // Every default is derived from homeDir; APPDATA is injected so the host's real one is never read.
  const options = (home: string, extra: PrepareOpenCodeV2DatabaseOptions = {}): PrepareOpenCodeV2DatabaseOptions => ({
    homeDir: home,
    appDataDir: layout(home).appData,
    ...extra
  })

  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
  })

  it('leaves an existing V2 database untouched', () => {
    const home = makeHome()
    const { target, primary } = layout(home)
    createV1Db(primary, [{ id: 'ses_a' }])
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, 'existing v2 database')

    const result = prepareOpenCodeV2Database(options(home))

    expect(result.status).toBe('existing')
    expect(result.target).toBe(target)
    expect(fs.readFileSync(target, 'utf8')).toBe('existing v2 database')
    expect(fs.readdirSync(path.dirname(target))).toEqual(['opencode.db'])
  })

  it('returns fresh and creates nothing when there is no V1 database', () => {
    const home = makeHome()
    const { target, shared } = layout(home)
    // A standalone CLI database without EasyIdea sessions is not a V1 source.
    createV1Db(path.join(shared, 'opencode.db'), [{ id: 'ses_cli', title: 'Fix the build' }])

    const result = prepareOpenCodeV2Database(options(home))

    expect(result.status).toBe('fresh')
    expect(fs.existsSync(target)).toBe(false)
    expect(fs.readdirSync(path.dirname(target))).toEqual([])
  })

  it('copies the V1 database, including writes still in its WAL', () => {
    const home = makeHome()
    const { target, primary } = layout(home)
    createV1Db(primary, [{ id: 'ses_a', messages: 3 }, { id: 'ses_b' }, { id: 'ses_b_child', parent: 'ses_b' }])

    // Simulate a running 1.18 sidecar: a writer holding uncheckpointed rows in the WAL.
    const writer = new DatabaseSync(primary)
    try {
      writer.exec('PRAGMA wal_autocheckpoint = 0')
      insertSession(writer, { id: 'ses_live', messages: 2 })
      expect(fs.statSync(`${primary}-wal`).size).toBeGreaterThan(0)
      const before = fingerprint(path.dirname(primary))

      const result = prepareOpenCodeV2Database(options(home))

      expect(result).toMatchObject({ status: 'copied', source: primary, target, merged: 0, sessions: 4 })
      expect(sessionIds(target)).toEqual(['ses_a', 'ses_b', 'ses_b_child', 'ses_live'].sort())
      expect(count(target, 'message')).toBe(3 + 1 + 1 + 2)
      expect(count(target, 'part')).toBe(7)
      // The copy is a standalone database: no WAL, no work directory left behind.
      expect(fs.readdirSync(path.dirname(target))).toEqual(['opencode.db'])
      expect(readDb(target, (db) => db.prepare('PRAGMA integrity_check').get()?.integrity_check)).toBe('ok')
      expect(fingerprint(path.dirname(primary))).toEqual(before)
    } finally {
      writer.close()
    }

    // Prepared once: a second call keeps the V2 database even though V1 changed.
    expect(prepareOpenCodeV2Database(options(home)).status).toBe('existing')
  })

  it('ports the 1.18 legacy merges into the copy', () => {
    const home = makeHome()
    const { target, v1Dir, primary, appData, shared } = layout(home)
    createV1Db(primary, [{ id: 'ses_primary' }, { id: 'ses_dup' }], { migrations: ['0001_init', '0002_v118'] })
    // Same EasyIdea data dir, older channel-less name.
    createV1Db(path.join(v1Dir, 'opencode.db'), [{ id: 'ses_old_name' }, { id: 'ses_dup', title: 'stale copy' }], {
      migrations: ['0001_init', '0099_from_another_build']
    })
    // Old XDG root under Electron userData.
    createV1Db(path.join(appData, 'EasyIdeaDev', 'OpenCodeRuntime', 'data', 'opencode', 'opencode-local.db'), [
      { id: 'ses_userdata', messages: 2 }
    ])
    // Already merged by the 1.18 sidecar (recorded in its manifest) and since deleted by the user in V1.
    const merged = path.join(appData, 'EasyIdea', 'OpenCodeRuntime', 'data', 'opencode', 'opencode.db')
    createV1Db(merged, [{ id: 'ses_deleted_after_merge' }])
    const stat = fs.statSync(merged)
    fs.writeFileSync(
      path.join(v1Dir, 'easyidea-legacy-migrations.json'),
      JSON.stringify({ [path.resolve(merged).toLowerCase()]: `${stat.size}:${Math.floor(stat.mtimeMs)}` })
    )
    // OpenCode's default directory, shared with the standalone CLI: only EasyIdea sessions and their children.
    createV1Db(path.join(shared, 'opencode-master.db'), [
      { id: 'ses_shared_ei', title: 'EasyIdea · literature' },
      { id: 'ses_shared_child', parent: 'ses_shared_ei', title: 'subagent run' },
      { id: 'ses_shared_claw', title: 'researchclaw:abc' },
      { id: 'ses_cli', title: 'Refactor my app' },
      { id: 'ses_cli_child', parent: 'ses_cli', title: 'subagent run' }
    ])
    const sources = [v1Dir, appData, shared].map((dir) => [dir, fingerprint(dir)] as const)

    const result = prepareOpenCodeV2Database(options(home, { platform: 'win32' }))

    expect(result.status).toBe('copied')
    expect(result.source).toBe(primary)
    expect(sessionIds(target)).toEqual(
      [
        'ses_dup',
        'ses_old_name',
        'ses_primary',
        'ses_shared_child',
        'ses_shared_claw',
        'ses_shared_ei',
        'ses_userdata'
      ].sort()
    )
    expect(result.merged).toBe(5)
    expect(result.sessions).toBe(7)
    const outcome = (file: string) => result.legacy?.find((report) => report.path === file)
    expect(outcome(path.join(v1Dir, 'opencode.db'))).toMatchObject({ kind: 'legacy', outcome: 'merged', added: 1 })
    expect(
      outcome(path.join(appData, 'EasyIdeaDev', 'OpenCodeRuntime', 'data', 'opencode', 'opencode-local.db'))
    ).toMatchObject({ kind: 'legacy', outcome: 'merged', added: 1 })
    expect(outcome(path.join(shared, 'opencode-master.db'))).toMatchObject({
      kind: 'shared',
      outcome: 'merged',
      added: 3
    })
    expect(outcome(merged)).toMatchObject({ kind: 'legacy', outcome: 'manifest', added: 0 })
    expect(result.legacy).toHaveLength(4)

    // INSERT OR IGNORE: the primary's row wins over a legacy duplicate.
    expect(readDb(target, (db) => db.prepare("SELECT title FROM session WHERE id = 'ses_dup'").get()?.title)).toBe(
      'EasyIdea · ses_dup'
    )
    expect(count(target, 'message')).toBe(2 + 1 + 2 + 3)
    // Migration bookkeeping comes from the primary only; the CLI's accounts are not imported.
    expect(
      readDb(target, (db) =>
        db
          .prepare('SELECT id FROM migration ORDER BY id')
          .all()
          .map((row) => row.id)
      )
    ).toEqual(['0001_init', '0002_v118'])
    expect(
      readDb(target, (db) =>
        db
          .prepare('SELECT id FROM account ORDER BY id')
          .all()
          .map((row) => row.id)
      )
    ).toEqual(['acc-opencode-local.db', 'acc-opencode-stable.db', 'acc-opencode.db'])
    expect(readDb(target, (db) => db.prepare('PRAGMA foreign_key_check').all())).toEqual([])
    expect(fs.readdirSync(path.dirname(target))).toEqual(['opencode.db'])

    // No source file was modified, and no -wal/-shm files were created next to any of them.
    for (const [dir, before] of sources) expect(fingerprint(dir)).toEqual(before)
  })

  it('uses the first legacy database with sessions when the 1.18 database is missing', () => {
    const home = makeHome()
    const { target, v1Dir, appData } = layout(home)
    createV1Db(path.join(v1Dir, 'opencode.db'), [])
    const userData = path.join(appData, 'EasyIdea', 'OpenCodeRuntime', 'data', 'opencode', 'opencode.db')
    createV1Db(userData, [{ id: 'ses_userdata' }])
    createV1Db(path.join(appData, 'EasyIdeaDev', 'OpenCodeRuntime', 'data', 'opencode', 'opencode.db'), [
      { id: 'ses_dev' }
    ])
    // Without the primary database the 1.18 manifest does not apply.
    fs.writeFileSync(
      path.join(v1Dir, 'easyidea-legacy-migrations.json'),
      JSON.stringify({ [path.resolve(userData).toLowerCase()]: 'irrelevant' })
    )

    const result = prepareOpenCodeV2Database(options(home))

    expect(result).toMatchObject({ status: 'copied', source: userData, merged: 1, sessions: 2 })
    expect(sessionIds(target)).toEqual(['ses_dev', 'ses_userdata'])
  })

  it('imports only EasyIdea sessions when the shared CLI database is the only source', () => {
    const home = makeHome()
    const { target, shared } = layout(home)
    createV1Db(path.join(shared, 'opencode.db'), [
      { id: 'ses_ei', title: 'EasyIdea · chat' },
      { id: 'ses_cli', title: 'private CLI work' }
    ])

    const result = prepareOpenCodeV2Database(options(home))

    expect(result).toMatchObject({ status: 'copied', source: path.join(shared, 'opencode.db'), sessions: 1 })
    expect(sessionIds(target)).toEqual(['ses_ei'])
    expect(count(target, 'account')).toBe(0)
    // Compacted, so the CLI conversation is not left behind in free pages.
    expect(fs.readFileSync(target).includes(Buffer.from('private CLI work'))).toBe(false)
  })

  it('skips a legacy source whose merge would add foreign key violations', () => {
    const home = makeHome()
    const { target, v1Dir, primary } = layout(home)
    createV1Db(primary, [{ id: 'ses_primary' }])
    const broken = path.join(v1Dir, 'opencode-master.db')
    createV1Db(broken, [{ id: 'ses_broken' }])
    const db = new DatabaseSync(broken)
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec("INSERT INTO message (id, session_id, time_created, data) VALUES ('orphan', 'ses_missing', 1, '{}')")
    db.close()

    const result = prepareOpenCodeV2Database(options(home))

    expect(result).toMatchObject({ status: 'copied', merged: 0, sessions: 1 })
    expect(result.legacy).toEqual([
      expect.objectContaining({
        path: broken,
        outcome: 'failed',
        added: 0,
        error: expect.stringMatching(/foreign key/)
      })
    ])
    expect(sessionIds(target)).toEqual(['ses_primary'])
    expect(count(target, 'message')).toBe(1)
  })

  it('removes work directories left by a crashed run', () => {
    const home = makeHome()
    const { target, primary } = layout(home)
    createV1Db(primary, [{ id: 'ses_a' }])
    const abandoned = path.join(path.dirname(target), '.v1-import-999999999-1')
    fs.mkdirSync(abandoned, { recursive: true })
    fs.writeFileSync(path.join(abandoned, 'opencode.db'), 'partial')

    expect(prepareOpenCodeV2Database(options(home)).status).toBe('copied')
    expect(fs.readdirSync(path.dirname(target))).toEqual(['opencode.db'])
  })
})
