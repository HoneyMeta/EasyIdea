/**
 * Runs cut off by the last shutdown, released before OpenCode opens its database.
 *
 * When the in-process OpenCode host starts, OpenCode resumes every session whose run was still
 * going when the process ended (`session_v2.time_suspended` is set while a run executes) and every
 * background job left in its `job` table (a running sub-agent is restarted, a finished one is
 * reported to its parent, which wakes the parent). It adds "The server restarted while you were
 * working. Continue from where you left off…" and calls the model again, with nobody watching and
 * no way to stop it from the chat. In EasyIdea a run belongs to the page that started it: a run the
 * user stopped, or one cut off by a quit, kill or crash, must not start again without a new prompt.
 * So the suspended marks are cleared and the left-over jobs are dropped first; OpenCode then finds
 * nothing to resume. The sessions and their history stay as they are.
 */
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export type ReleasedRuns = { sessions: number; jobs: number }

export function releaseInterruptedRuns(databasePath: string): ReleasedRuns {
  if (!fs.existsSync(databasePath)) return { sessions: 0, jobs: 0 }
  const db = new DatabaseSync(databasePath)
  try {
    const tables = new Set(
      db
        .prepare("select name from sqlite_master where type = 'table'")
        .all()
        .map((row) => String(row.name))
    )
    const sessions = tables.has('session_v2')
      ? Number(
          db
            .prepare(
              'update session_v2 set time_suspended = null, resume_attempts = 0 where time_suspended is not null'
            )
            .run().changes
        )
      : 0
    // At start-up no job of this process exists yet: every row is left over from the last one.
    const jobs = tables.has('job') ? Number(db.prepare('delete from job').run().changes) : 0
    return { sessions, jobs }
  } finally {
    db.close()
  }
}
