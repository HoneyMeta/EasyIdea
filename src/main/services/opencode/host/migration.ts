/**
 * First-run database preparation for the in-process OpenCode 2 engine.
 *
 * OpenCode 2 converts V1 history (`session`/`message`/`part`) into its V2 tables in place, inside the
 * database it is pointed at (see patches/@opencode__core@2.4.1.patch). EasyIdea never lets it do that
 * to the live V1 file: before the first `OpenCode.create`, this module builds the V2 database as a
 * consistent copy of the V1 database the 1.18 sidecar used, plus the legacy merges that sidecar did at
 * startup (scripts/opencode/build-node.mjs, `migrateLegacyOpenCodeDatabaseIfNeeded`). Sources are only
 * ever opened read-only, so an older EasyIdea keeps working after a downgrade.
 *
 * Runs inside the opencode-host utility process: Node built-ins only.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

export type PrepareOpenCodeV2DatabaseStatus = 'existing' | 'copied' | 'fresh'

export interface PrepareOpenCodeV2DatabaseOptions {
  /** Defaults to `os.homedir()`. Every default path below is derived from it. */
  homeDir?: string
  /** V2 database to create. Default `<home>/.easyidea/opencode-v2/opencode.db`. */
  targetPath?: string
  /** The 1.18 sidecar's `$XDG_DATA_HOME/opencode`. Default `<home>/.easyidea/opencode-runtime/data/opencode`. */
  v1DataDir?: string
  /** The database the 1.18 sidecar used. Default `<v1DataDir>/opencode-stable.db` (channel "stable"). */
  v1DatabasePath?: string
  /**
   * Other EasyIdea-owned directories whose `opencode*.db` files are merged (besides `v1DataDir`).
   * Default: `%APPDATA%/EasyIdea(Dev)/OpenCodeRuntime/data/opencode` when `appDataDir` is known.
   */
  legacyDirs?: string[]
  /** Default `process.env.APPDATA`; only used to derive the default `legacyDirs`. */
  appDataDir?: string | null
  /**
   * OpenCode's default data directories, shared with a standalone OpenCode CLI. Only EasyIdea's own
   * sessions (title `EasyIdea ·%` / `researchclaw:%`, plus their child sessions) are imported.
   * Default `[<home>/.local/share/opencode]`.
   */
  sharedDirs?: string[]
  /**
   * The 1.18 sidecar's record of sources it already merged into `v1DatabasePath`
   * (`{ [normalized path]: "size:mtimeMs" }`). Unchanged sources are not merged again, so sessions the
   * user deleted after that merge stay deleted. Default `<dir of v1DatabasePath>/easyidea-legacy-migrations.json`;
   * `null` disables it.
   */
  manifestPath?: string | null
  /** Defaults to `process.platform`; controls case-insensitive path matching. */
  platform?: NodeJS.Platform
  log?: (level: 'info' | 'warn', message: string) => void
}

export interface LegacySourceReport {
  path: string
  kind: 'legacy' | 'shared'
  /** `manifest`: already merged by the 1.18 sidecar; `empty`: nothing to import. */
  outcome: 'merged' | 'manifest' | 'empty' | 'failed'
  /** Sessions added to the V2 database from this source. */
  added: number
  error?: string
}

export interface PrepareOpenCodeV2DatabaseResult {
  status: PrepareOpenCodeV2DatabaseStatus
  /** The database the copy was made from (`copied` only). */
  source?: string
  target: string
  /** Sessions added by legacy merges on top of `source` (`copied` only). */
  merged?: number
  /** Session rows in the prepared database (`copied` only). */
  sessions?: number
  legacy?: LegacySourceReport[]
  durationMs: number
}

// Same order as the 1.18 merge (parents before children). Tables not listed are merged afterwards.
const LEGACY_TABLE_ORDER = [
  'account',
  'control_account',
  'project',
  'workspace',
  'project_directory',
  'permission',
  'credential',
  'session',
  'message',
  'part',
  'todo',
  'session_share',
  'session_entry',
  'session_message',
  'session_input',
  'session_context_epoch',
  'event_sequence',
  'event',
  'account_state'
]

// Never merged (the 1.18 merge did copy them): rows from another schema version would mark migrations
// as applied that never ran on the copy, and OpenCode 2 reads `__drizzle_migrations` into `migration`.
// `kv` holds OpenCode 2's own state, including the V1->V2 migration cursor.
const NEVER_MERGED_TABLES = new Set(['__drizzle_migrations', 'migration', 'data_migration', 'kv'])

const LEGACY_DB_NAMES = ['opencode.db', 'opencode-stable.db', 'opencode-master.db']
const LEGACY_DB_PATTERN = /^opencode.*\.db$/i
const EASYIDEA_TITLE_PATTERNS = ['EasyIdea ·%', 'researchclaw:%']
const SHARED_IMPORT_CLEARED_TABLES = ['account', 'account_state', 'control_account', 'credential']
const WORK_DIR_PREFIX = '.v1-import-'

interface Context {
  target: string
  primary: string
  legacyDirs: string[]
  sharedDirs: string[]
  manifestPath: string | null
  platform: NodeJS.Platform
  log: (level: 'info' | 'warn', message: string) => void
  workDir: string
}

type SourceKind = LegacySourceReport['kind']

export function prepareOpenCodeV2Database(
  options: PrepareOpenCodeV2DatabaseOptions = {}
): PrepareOpenCodeV2DatabaseResult {
  const started = Date.now()
  const context = resolveOptions(options)
  const { target, platform } = context
  const done = (result: Omit<PrepareOpenCodeV2DatabaseResult, 'durationMs' | 'target'>) => ({
    ...result,
    target,
    durationMs: Date.now() - started
  })

  if (fs.existsSync(target)) return done({ status: 'existing' })

  const targetDir = path.dirname(target)
  fs.mkdirSync(targetDir, { recursive: true })
  removeAbandonedWorkDirs(targetDir)

  const legacy = uniquePaths(collectDbPaths(context.legacyDirs), platform).filter(
    (candidate) => !samePath(candidate, context.primary, platform) && !samePath(candidate, target, platform)
  )
  const shared = uniquePaths(collectDbPaths(context.sharedDirs), platform).filter(
    (candidate) => !samePath(candidate, target, platform)
  )

  fs.mkdirSync(context.workDir)
  try {
    const temp = path.join(context.workDir, path.basename(target))
    const base = createBase(context, legacy, shared, temp)
    if (!base) return done({ status: 'fresh' })

    // The 1.18 manifest describes merges into the primary database only.
    const manifest = base === context.primary ? readManifest(context.manifestPath) : {}
    const sources: Array<[string, SourceKind]> = [
      ...legacy.map((source): [string, SourceKind] => [source, 'legacy']),
      ...shared.map((source): [string, SourceKind] => [source, 'shared'])
    ].filter(([source]) => source !== base)

    const reports: LegacySourceReport[] = []
    const db = new DatabaseSync(temp)
    let sessions: number
    try {
      db.exec('PRAGMA foreign_keys = OFF')
      let baseline: number | undefined
      const violations = () => (baseline ??= foreignKeyViolations(db))
      for (const [source, kind] of sources) {
        reports.push(mergeLegacySource(db, source, kind, manifest, violations, context))
      }
      if (reports.some((report) => report.outcome === 'merged')) {
        const problems = db
          .prepare('PRAGMA main.quick_check')
          .all()
          .flatMap((row) => Object.values(row))
          .filter((value) => value !== 'ok')
        if (problems.length > 0) {
          throw new Error(`Prepared OpenCode database failed quick_check: ${problems.slice(0, 5).join('; ')}`)
        }
      }
      sessions = countRows(db, 'session')
    } finally {
      db.close()
    }

    const merged = reports.reduce((total, report) => total + report.added, 0)
    if (!publish(temp, target)) return done({ status: 'existing' })
    context.log(
      'info',
      `Prepared OpenCode V2 database ${target} from ${base} (${sessions} sessions, ${merged} merged from legacy sources)`
    )
    return done({ status: 'copied', source: base, merged, sessions, legacy: reports })
  } finally {
    fs.rmSync(context.workDir, { recursive: true, force: true })
  }
}

function resolveOptions(options: PrepareOpenCodeV2DatabaseOptions): Context {
  const home = options.homeDir ?? os.homedir()
  const v1DataDir = options.v1DataDir ?? path.join(home, '.easyidea', 'opencode-runtime', 'data', 'opencode')
  const primary = path.resolve(options.v1DatabasePath ?? path.join(v1DataDir, 'opencode-stable.db'))
  const appData = options.appDataDir === undefined ? process.env.APPDATA : options.appDataDir
  const target = path.resolve(options.targetPath ?? path.join(home, '.easyidea', 'opencode-v2', 'opencode.db'))
  return {
    target,
    primary,
    legacyDirs: [
      v1DataDir,
      ...(options.legacyDirs ??
        (appData
          ? [
              path.join(appData, 'EasyIdea', 'OpenCodeRuntime', 'data', 'opencode'),
              path.join(appData, 'EasyIdeaDev', 'OpenCodeRuntime', 'data', 'opencode')
            ]
          : []))
    ],
    sharedDirs: options.sharedDirs ?? [path.join(home, '.local', 'share', 'opencode')],
    manifestPath:
      options.manifestPath === undefined
        ? path.join(path.dirname(primary), 'easyidea-legacy-migrations.json')
        : options.manifestPath,
    platform: options.platform ?? process.platform,
    log: options.log ?? (() => {}),
    workDir: path.join(path.dirname(target), `${WORK_DIR_PREFIX}${process.pid}-${Date.now()}`)
  }
}

/**
 * Writes the base copy to `temp` and returns the source it came from: the primary V1 database, else
 * (as the 1.18 sidecar did when it had no database yet) the first legacy database with sessions, else
 * the EasyIdea sessions of a shared OpenCode database.
 */
function createBase(context: Context, legacy: string[], shared: string[], temp: string): string | undefined {
  if (fs.existsSync(context.primary) && withSource(context.primary, (db) => tableExists(db, 'session'))) {
    snapshot(context.primary, temp)
    return context.primary
  }
  for (const candidate of legacy) {
    if (sourceSessionCount(candidate, 'legacy', context) <= 0) continue
    snapshot(candidate, temp)
    return candidate
  }
  for (const candidate of shared) {
    if (sourceSessionCount(candidate, 'shared', context) <= 0) continue
    snapshot(candidate, temp)
    if (pruneToEasyIdeaSessions(temp, true) > 0) return candidate
    removeDatabaseFiles(temp)
  }
  return undefined
}

function mergeLegacySource(
  db: DatabaseSync,
  source: string,
  kind: SourceKind,
  manifest: Record<string, unknown>,
  baselineViolations: () => number,
  context: Context
): LegacySourceReport {
  const report = (outcome: LegacySourceReport['outcome'], added = 0, error?: string): LegacySourceReport => ({
    path: source,
    kind,
    outcome,
    added,
    ...(error ? { error } : {})
  })
  // Merge from our own snapshot, so the source is never attached (an attached database is writable).
  const scratch = path.join(context.workDir, `merge-${Date.now()}-${path.basename(source)}`)
  try {
    if (manifest[manifestKey(source, context.platform)] === signature(source)) return report('manifest')
    if (sourceSessionCount(source, kind, context) <= 0) return report('empty')
    snapshot(source, scratch)
    if (kind === 'shared' && pruneToEasyIdeaSessions(scratch, false) <= 0) return report('empty')
    const added = mergeDatabase(db, scratch, baselineViolations)
    context.log('info', `Merged ${added} session(s) from ${kind} OpenCode database ${source}`)
    return report('merged', added)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    context.log('warn', `Skipped ${kind} OpenCode database ${source}: ${message}`)
    return report('failed', 0, message)
  } finally {
    removeDatabaseFiles(scratch)
  }
}

/** INSERT OR IGNORE of every shared column, table by table, in one transaction per source. */
function mergeDatabase(db: DatabaseSync, file: string, baselineViolations: () => number): number {
  const baseline = baselineViolations()
  const before = countRows(db, 'session')
  db.exec(`ATTACH DATABASE ${quoteSqlString(file)} AS legacy`)
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      const targetTables = new Set(getTableNames(db, 'main'))
      const legacyTables = new Set(getTableNames(db, 'legacy'))
      const tables = [
        ...LEGACY_TABLE_ORDER.filter((table) => targetTables.has(table) && legacyTables.has(table)),
        ...[...legacyTables].filter((table) => targetTables.has(table) && !LEGACY_TABLE_ORDER.includes(table)).sort()
      ].filter((table) => !NEVER_MERGED_TABLES.has(table))

      for (const table of tables) {
        const targetColumns = new Set(getTableColumns(db, table, 'main'))
        const columns = getTableColumns(db, table, 'legacy').filter((column) => targetColumns.has(column))
        if (columns.length === 0) continue
        const columnList = columns.map(quoteSqlIdentifier).join(', ')
        const name = quoteSqlIdentifier(table)
        db.prepare(`INSERT OR IGNORE INTO main.${name} (${columnList}) SELECT ${columnList} FROM legacy.${name}`).run()
      }

      const violations = foreignKeyViolations(db)
      if (violations > baseline) throw new Error(`merge would add ${violations - baseline} foreign key violation(s)`)
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.exec('DETACH DATABASE legacy')
  }
  return countRows(db, 'session') - before
}

/**
 * Keeps only EasyIdea's sessions (by title, plus their child sessions) and drops the CLI's accounts and
 * credentials. Works on our own snapshot, never on the shared source.
 */
function pruneToEasyIdeaSessions(file: string, compact: boolean): number {
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA foreign_keys = OFF')
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('CREATE TEMP TABLE easyidea_keep_session (id TEXT PRIMARY KEY)')
      db.exec(`INSERT OR IGNORE INTO temp.easyidea_keep_session (id) ${easyIdeaSessionIdsSql(db)}`)
      const keep = 'SELECT id FROM temp.easyidea_keep_session'
      const tables = getTableNames(db, 'main')
      for (const table of tables) {
        const columns = getTableColumns(db, table, 'main')
        const name = quoteSqlIdentifier(table)
        if (table === 'session') db.exec(`DELETE FROM ${name} WHERE id NOT IN (${keep})`)
        else if (columns.includes('session_id')) db.exec(`DELETE FROM ${name} WHERE session_id NOT IN (${keep})`)
        else if (columns.includes('aggregate_id')) db.exec(`DELETE FROM ${name} WHERE aggregate_id NOT IN (${keep})`)
        else if (SHARED_IMPORT_CLEARED_TABLES.includes(table)) db.exec(`DELETE FROM ${name}`)
      }
      if (tables.includes('project') && getTableColumns(db, 'session', 'main').includes('project_id')) {
        db.exec('DELETE FROM project WHERE id NOT IN (SELECT project_id FROM session WHERE project_id IS NOT NULL)')
        for (const table of tables) {
          if (table !== 'project' && table !== 'session' && getTableColumns(db, table, 'main').includes('project_id')) {
            db.exec(`DELETE FROM ${quoteSqlIdentifier(table)} WHERE project_id NOT IN (SELECT id FROM project)`)
          }
        }
      }
      db.exec('DROP TABLE temp.easyidea_keep_session')
      db.exec('COMMIT')
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
    // When the pruned copy becomes the V2 database, the CLI's other conversations must not linger in free pages.
    if (compact) db.exec('VACUUM')
    return countRows(db, 'session')
  } finally {
    db.close()
  }
}

function easyIdeaSessionIdsSql(db: DatabaseSync): string {
  const titleFilter = EASYIDEA_TITLE_PATTERNS.map((pattern) => `title LIKE ${quoteSqlString(pattern)}`).join(' OR ')
  if (!getTableColumns(db, 'session', 'main').includes('parent_id')) {
    return `SELECT id FROM main.session WHERE ${titleFilter}`
  }
  return `WITH RECURSIVE picked(id) AS (SELECT id FROM main.session WHERE ${titleFilter} UNION SELECT child.id FROM main.session AS child JOIN picked ON child.parent_id = picked.id) SELECT id FROM picked`
}

/** Sessions a source would contribute: all of them, or only EasyIdea's for a shared database. */
function sourceSessionCount(source: string, kind: SourceKind, context: Context): number {
  try {
    return withSource(source, (db) => {
      if (!tableExists(db, 'session')) return 0
      if (kind === 'legacy') return countRows(db, 'session')
      return Number(db.prepare(`SELECT COUNT(*) AS count FROM (${easyIdeaSessionIdsSql(db)})`).get()?.count ?? 0)
    })
  } catch (error) {
    context.log(
      'warn',
      `Unable to read OpenCode database ${source}: ${error instanceof Error ? error.message : String(error)}`
    )
    return 0
  }
}

/**
 * Opens a source read-only. Without a `-wal`/`-journal` file there is no pending content, so
 * `immutable=1` reads the file without creating `-wal`/`-shm` next to it (a plain read-only open of a
 * WAL database would). With one, `mode=ro` reads through the WAL, so uncheckpointed writes are included.
 */
function openSource(source: string): DatabaseSync {
  const url = pathToFileURL(source)
  // SQLite URIs cannot name a UNC host; fall back to a plain read-only open there.
  if (url.host) return new DatabaseSync(source, { readOnly: true })
  url.searchParams.set('mode', 'ro')
  if (!fs.existsSync(`${source}-wal`) && !fs.existsSync(`${source}-journal`)) url.searchParams.set('immutable', '1')
  return new DatabaseSync(url, { readOnly: true })
}

function withSource<T>(source: string, read: (db: DatabaseSync) => T): T {
  const db = openSource(source)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    return read(db)
  } finally {
    db.close()
  }
}

/** `VACUUM INTO` from a read-only connection: a consistent snapshot that includes a live WAL. */
function snapshot(source: string, destination: string): void {
  removeDatabaseFiles(destination)
  withSource(source, (db) => db.exec(`VACUUM INTO ${quoteSqlString(destination)}`))
}

/** Moves the finished copy into place without ever replacing a database that appeared meanwhile. */
function publish(temp: string, target: string): boolean {
  const fd = fs.openSync(temp, 'r+')
  try {
    fs.fsyncSync(fd) // VACUUM INTO does not sync its output
  } finally {
    fs.closeSync(fd)
  }
  if (fs.existsSync(target)) return false
  // Sidecars without a main file are left over from a deleted database; SQLite would replay them.
  for (const suffix of ['-wal', '-shm', '-journal']) fs.rmSync(`${target}${suffix}`, { force: true })
  try {
    fs.linkSync(temp, target)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST' || fs.existsSync(target)) return false
    fs.renameSync(temp, target) // file systems without hard links
    return true
  }
}

function removeAbandonedWorkDirs(targetDir: string): void {
  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(WORK_DIR_PREFIX)) continue
    const pid = Number(entry.name.slice(WORK_DIR_PREFIX.length).split('-')[0])
    if (Number.isInteger(pid) && pid !== process.pid && isProcessAlive(pid)) continue
    fs.rmSync(path.join(targetDir, entry.name), { recursive: true, force: true })
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function removeDatabaseFiles(file: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${file}${suffix}`, { force: true })
}

/** Same discovery as the 1.18 sidecar: the well-known names in every directory, then any `opencode*.db`. */
function collectDbPaths(dirs: string[]): string[] {
  const resolvedDirs = dirs.map((dir) => path.resolve(dir))
  const paths = resolvedDirs.flatMap((dir) => LEGACY_DB_NAMES.map((name) => path.join(dir, name)))
  for (const dir of resolvedDirs) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if ((entry.isFile() || entry.isSymbolicLink()) && LEGACY_DB_PATTERN.test(entry.name)) {
        paths.push(path.join(dir, entry.name))
      }
    }
  }
  return paths.filter((candidate) => fs.existsSync(candidate))
}

function uniquePaths(paths: string[], platform: NodeJS.Platform): string[] {
  const seen = new Set<string>()
  return paths.filter((candidate) => {
    const key = manifestKey(candidate, platform)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function samePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return manifestKey(a, platform) === manifestKey(b, platform)
}

/** Same key and signature format as the 1.18 sidecar's easyidea-legacy-migrations.json. */
function manifestKey(candidate: string, platform: NodeJS.Platform): string {
  const resolved = path.resolve(candidate)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

function signature(file: string): string {
  const stat = fs.statSync(file)
  return `${stat.size}:${Math.floor(stat.mtimeMs)}`
}

function readManifest(manifestPath: string | null): Record<string, unknown> {
  if (!manifestPath) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function quoteSqlIdentifier(identifier: string): string {
  return `"${String(identifier).replace(/"/g, '""')}"`
}

function quoteSqlString(value: string): string {
  return `'${String(value).replace(/'/g, "''")}'`
}

function getTableNames(db: DatabaseSync, schema: string): string[] {
  return db
    .prepare(
      `SELECT name FROM ${quoteSqlIdentifier(schema)}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all()
    .map((row) => String(row.name))
}

function tableExists(db: DatabaseSync, table: string, schema = 'main'): boolean {
  return !!db
    .prepare(
      `SELECT 1 AS present FROM ${quoteSqlIdentifier(schema)}.sqlite_master WHERE type = 'table' AND name = ? LIMIT 1`
    )
    .get(table)
}

function getTableColumns(db: DatabaseSync, table: string, schema: string): string[] {
  return db
    .prepare(`PRAGMA ${quoteSqlIdentifier(schema)}.table_info(${quoteSqlString(table)})`)
    .all()
    .map((row) => String(row.name))
}

function countRows(db: DatabaseSync, table: string, schema = 'main'): number {
  if (!tableExists(db, table, schema)) return 0
  const row = db
    .prepare(`SELECT COUNT(*) AS count FROM ${quoteSqlIdentifier(schema)}.${quoteSqlIdentifier(table)}`)
    .get()
  return Number(row?.count ?? 0)
}

function foreignKeyViolations(db: DatabaseSync): number {
  return db.prepare('PRAGMA main.foreign_key_check').all().length
}
