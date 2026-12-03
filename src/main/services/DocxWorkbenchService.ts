/**
 * Main-process side of the Word (.docx) workbench.
 *
 * - File I/O for the in-house editor: read bytes, atomic save (temp file + rename, EPERM/EBUSY
 *   retries for files locked by Word/WPS/antivirus), backups under userData (rotated, never next to
 *   the user's document), external-change detection by content hash.
 * - Native actions without a live editor session: open the file with the docx engine, run the
 *   action, save only when it succeeded and changed something.
 * - Offline transactions on closed files: an in-memory engine document (checkpoint = the file as
 *   read at begin) that is committed atomically or dropped. Live-editor transactions keep their
 *   checkpoint in the renderer; main only records them for ownership, turn-end cleanup and timeouts.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { loggerService } from '@logger'
import { type DocxDocument, newIssues, openDocx, saveDocx, validateDocx } from '@shared/docx-engine'
import {
  buildDocxWorkbenchCapabilities,
  DOCX_WORKBENCH_IPC_CHANNELS,
  DOCX_WORKBENCH_TRANSACTION_TIMEOUT_MS,
  type DocxWorkbenchEvent,
  type DocxWorkbenchLiveTransactionRecord,
  type DocxWorkbenchNativeActionRequest,
  type DocxWorkbenchNativeActionResult,
  type DocxWorkbenchNativeCapabilitiesRequest,
  type DocxWorkbenchNativeCapabilitiesResult,
  type DocxWorkbenchOpenResult,
  type DocxWorkbenchSaveRequest,
  type DocxWorkbenchSaveResult,
  type DocxWorkbenchStatResult
} from '@shared/docxWorkbench'
import { isReadOnlyDocxToolAction, normalizeDocxToolAction, runDocxToolAction } from '@shared/docxWorkbenchTools'
import { app, BrowserWindow } from 'electron'

const logger = loggerService.withContext('DocxWorkbenchService')

/** Errors that no amount of waiting fixes; everything else (locks, sharing violations) is retried. */
const FILE_REPLACE_PERMANENT_CODES = new Set([
  'ENOENT',
  'ENOTDIR',
  'EISDIR',
  'ENOSPC',
  'EROFS',
  'EINVAL',
  'ENAMETOOLONG'
])
const FILE_REPLACE_RETRY_DELAYS_MS = [120, 250, 500, 900, 1500]
const BACKUPS_PER_FILE = 5
const MAX_DOCX_BYTES = 512 * 1024 * 1024

const LIVE_ONLY_REASON = '该操作需要在 EasyIdea Word 编辑器中打开文档后执行（依赖实时选区/版面）。'

type MainTransaction = {
  route: 'main'
  transactionId: string
  filePath: string
  doc: DocxDocument
  baseHash: string
  ownerSessionId?: string
  workflowKind?: string
  reason?: string
  createdAt: number
  operations: Array<{ action: string; status: string; changed: boolean; at: number }>
  timer: ReturnType<typeof setTimeout> | null
}

type LiveTransaction = DocxWorkbenchLiveTransactionRecord & {
  route: 'live'
  createdAt: number
  timer: ReturnType<typeof setTimeout> | null
}

type Transaction = MainTransaction | LiveTransaction

export interface DocxWorkbenchServiceOptions {
  /** Directory for rotated backups (default: <userData>/docx-backups). */
  backupDir?: () => string
  /** Sends events to renderer windows (default: every BrowserWindow). */
  emit?: (event: DocxWorkbenchEvent) => void
  transactionTimeoutMs?: number
}

function osUserName(): string | undefined {
  try {
    const name = os.userInfo().username?.trim()
    if (name) return name
  } catch {
    // no passwd entry / restricted environment
  }
  return (process.env.USERNAME || process.env.USER || '').trim() || undefined
}

function sha256(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function pathKey(filePath: string): string {
  const normalized = path.resolve(String(filePath || '').trim())
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function assertDocxPath(filePath: unknown): string {
  const value = String(filePath || '').trim()
  if (!value) throw new Error('filePath 不能为空')
  if (!path.isAbsolute(value)) throw new Error(`DOCX 路径必须是绝对路径: ${value}`)
  if (path.extname(value).toLowerCase() !== '.docx') throw new Error(`只支持 .docx 文件: ${value}`)
  return path.resolve(value)
}

async function clearReadOnlyAttribute(filePath: string): Promise<void> {
  try {
    const stat = await fs.promises.stat(filePath)
    // 0o200 is the owner-write bit; on Windows Node maps it to the read-only attribute.
    if (!(stat.mode & 0o200)) await fs.promises.chmod(filePath, stat.mode | 0o200)
  } catch {
    // best effort
  }
}

/**
 * Replace `targetPath` with `tempPath`, tolerating transient Windows file locks: rename() cannot
 * overwrite a file another process holds open, so fall back to copyFile and retry with backoff
 * (~3.3 s in total). Lock errors are reported with different codes by Word, WPS, antivirus and
 * sync clients (EPERM / EBUSY / EACCES / UNKNOWN...), so every error except clearly permanent ones
 * is retried. A persistent lock still throws (annotated with `attempts` / `elapsedMs`) so the
 * caller surfaces it.
 */
export async function replaceFileWithRetry(tempPath: string, targetPath: string): Promise<void> {
  const started = Date.now()
  let lastError: NodeJS.ErrnoException | undefined
  for (let attempt = 0; attempt <= FILE_REPLACE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      await fs.promises.rename(tempPath, targetPath)
      return
    } catch (renameError) {
      lastError = renameError as NodeJS.ErrnoException
      if (FILE_REPLACE_PERMANENT_CODES.has(String(lastError.code))) throw lastError
      await clearReadOnlyAttribute(targetPath)
      try {
        await fs.promises.copyFile(tempPath, targetPath)
        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined)
        return
      } catch (copyError) {
        lastError = copyError as NodeJS.ErrnoException
        if (FILE_REPLACE_PERMANENT_CODES.has(String(lastError.code))) break
        if (attempt < FILE_REPLACE_RETRY_DELAYS_MS.length) await sleep(FILE_REPLACE_RETRY_DELAYS_MS[attempt])
      }
    }
  }
  if (lastError) {
    Object.assign(lastError, {
      attempts: FILE_REPLACE_RETRY_DELAYS_MS.length + 1,
      elapsedMs: Date.now() - started
    })
    throw lastError
  }
}

function describeWriteError(error: unknown, filePath: string): string {
  const code = String((error as NodeJS.ErrnoException)?.code || '')
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'UNKNOWN')
    return `无法写入 ${path.basename(filePath)}：文件被其他程序占用或没有写权限（${code}）。请关闭 Word/WPS 中打开的同一文件后重试。`
  return error instanceof Error ? error.message : String(error)
}

function defaultBackupDir(): string {
  return path.join(app.getPath('userData'), 'docx-backups')
}

function defaultEmit(event: DocxWorkbenchEvent): void {
  try {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send(DOCX_WORKBENCH_IPC_CHANNELS.event, event)
    }
  } catch (error) {
    logger.warn('Failed to emit DOCX workbench event', error as Error)
  }
}

function result(
  status: DocxWorkbenchNativeActionResult['status'],
  changed: boolean,
  summary: string,
  data?: Record<string, unknown>,
  extra: Partial<DocxWorkbenchNativeActionResult> = {}
): DocxWorkbenchNativeActionResult {
  return {
    status,
    changed,
    summary,
    route: 'main',
    requestId: extra.requestId ?? `docx-main-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    data,
    ...extra
  }
}

const CLOSE_REQUIREMENT = {
  closeRequired: true,
  mustCloseBeforeFinalAnswer: true,
  nextRequiredAction:
    '必须在最终回复用户前调用 writing_docx_commit_offline_transaction 提交；如果没有实际修改或决定放弃，必须调用 writing_docx_abort_offline_transaction 或 writing_docx_unlock_offline_edit。'
}

export class DocxWorkbenchService {
  private readonly transactions = new Map<string, Transaction>()
  private readonly statCache = new Map<string, { size: number; mtimeMs: number; hash: string }>()
  private readonly options: Required<DocxWorkbenchServiceOptions>

  constructor(options: DocxWorkbenchServiceOptions = {}) {
    this.options = {
      backupDir: options.backupDir ?? defaultBackupDir,
      emit: options.emit ?? defaultEmit,
      transactionTimeoutMs: options.transactionTimeoutMs ?? DOCX_WORKBENCH_TRANSACTION_TIMEOUT_MS
    }
  }

  // ------------------------------------------------------------------ file I/O

  async open(filePath: string): Promise<DocxWorkbenchOpenResult> {
    const resolved = assertDocxPath(filePath)
    const stat = await fs.promises.stat(resolved)
    if (!stat.isFile()) throw new Error(`DOCX 文件不存在或不是文件: ${resolved}`)
    if (stat.size > MAX_DOCX_BYTES) throw new Error(`DOCX 文件过大（${Math.round(stat.size / 1048576)} MB）`)
    const bytes = new Uint8Array(await fs.promises.readFile(resolved))
    return {
      filePath: resolved,
      bytes,
      size: bytes.byteLength,
      mtimeMs: stat.mtimeMs,
      hash: sha256(bytes),
      osUserName: osUserName()
    }
  }

  async stat(filePath: string): Promise<DocxWorkbenchStatResult> {
    const resolved = assertDocxPath(filePath)
    try {
      const stat = await fs.promises.stat(resolved)
      if (!stat.isFile()) return { filePath: resolved, exists: false }
      // hash only when size/mtime moved: the workbench polls this to detect external changes
      const key = pathKey(resolved)
      const cached = this.statCache.get(key)
      if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs)
        return { filePath: resolved, exists: true, size: stat.size, mtimeMs: stat.mtimeMs, hash: cached.hash }
      const hash = sha256(await fs.promises.readFile(resolved))
      this.statCache.set(key, { size: stat.size, mtimeMs: stat.mtimeMs, hash })
      return { filePath: resolved, exists: true, size: stat.size, mtimeMs: stat.mtimeMs, hash }
    } catch {
      return { filePath: resolved, exists: false }
    }
  }

  /** Atomic save with an optional optimistic-concurrency check and a rotated backup. */
  async save(request: DocxWorkbenchSaveRequest): Promise<DocxWorkbenchSaveResult> {
    const filePath = assertDocxPath(request.filePath)
    const bytes = request.bytes instanceof Uint8Array ? request.bytes : new Uint8Array(request.bytes as ArrayBuffer)
    if (!bytes.byteLength) return { success: false, filePath, error: '保存内容为空' }
    try {
      openDocx(bytes)
    } catch (error) {
      return { success: false, filePath, error: `保存内容不是有效的 DOCX，原文件未改动：${(error as Error).message}` }
    }
    let current: Buffer | null = null
    try {
      current = await fs.promises.readFile(filePath)
    } catch {
      current = null
    }
    const currentHash = current ? sha256(current) : undefined
    if (request.baseHash && currentHash && currentHash !== request.baseHash && !request.force) {
      return {
        success: false,
        filePath,
        externalChange: true,
        hash: currentHash,
        error: `${path.basename(filePath)} 在磁盘上已被其他程序修改。`
      }
    }
    const newHash = sha256(bytes)
    let backupPath: string | undefined
    if (current && currentHash !== newHash) {
      backupPath = await this.backup(filePath, current).catch((error) => {
        logger.warn('DOCX backup failed (save continues)', { filePath, error: (error as Error).message })
        return undefined
      })
    }
    const tempPath = path.join(
      path.dirname(filePath),
      `.~${path.basename(filePath)}.${process.pid}.${Date.now().toString(36)}.easyidea-save.tmp`
    )
    try {
      await fs.promises.writeFile(tempPath, bytes)
      await replaceFileWithRetry(tempPath, filePath)
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => undefined)
      const failure = error as NodeJS.ErrnoException & { attempts?: number; elapsedMs?: number }
      logger.error('DOCX save failed', error as Error, {
        filePath,
        code: failure?.code,
        attempts: failure?.attempts,
        elapsedMs: failure?.elapsedMs
      })
      return { success: false, filePath, error: describeWriteError(error, filePath), backupPath }
    }
    const stat = await fs.promises.stat(filePath)
    return { success: true, filePath, size: bytes.byteLength, mtimeMs: stat.mtimeMs, hash: newHash, backupPath }
  }

  private async backup(filePath: string, bytes: Uint8Array): Promise<string> {
    const root = this.options.backupDir()
    const dir = path.join(
      root,
      `${crypto.createHash('sha1').update(pathKey(filePath)).digest('hex').slice(0, 16)}-${path
        .basename(filePath, '.docx')
        .replace(/[^\w一-鿿.-]+/g, '_')
        .slice(0, 60)}`
    )
    await fs.promises.mkdir(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = path.join(dir, `${stamp}.docx`)
    await fs.promises.writeFile(target, bytes)
    await fs.promises.writeFile(path.join(dir, 'source.txt'), filePath, 'utf8').catch(() => undefined)
    const backups = (await fs.promises.readdir(dir)).filter((name) => name.endsWith('.docx')).sort()
    for (const name of backups.slice(0, Math.max(0, backups.length - BACKUPS_PER_FILE))) {
      await fs.promises.rm(path.join(dir, name), { force: true }).catch(() => undefined)
    }
    return target
  }

  // ------------------------------------------------------------------ capabilities

  getCapabilities(request: DocxWorkbenchNativeCapabilitiesRequest = {}): DocxWorkbenchNativeCapabilitiesResult {
    return {
      actions: buildDocxWorkbenchCapabilities({ live: false }),
      filePath: request.filePath,
      runtimeReady: true
    }
  }

  // ------------------------------------------------------------------ transactions (bookkeeping)

  private findTransaction(args: Record<string, unknown>): Transaction | undefined {
    const id = String(args.transactionId || '').trim()
    if (id) return this.transactions.get(id)
    const filePath = String(args.filePath || '').trim()
    if (!filePath) return undefined
    const key = pathKey(filePath)
    return [...this.transactions.values()].find((tx) => pathKey(tx.filePath) === key)
  }

  private armTimeout(tx: Transaction): void {
    if (tx.timer) clearTimeout(tx.timer)
    tx.timer = setTimeout(() => {
      logger.warn('DOCX transaction timed out; rolling back', { transactionId: tx.transactionId })
      this.dropTransaction(tx, 'transaction-timeout')
    }, this.options.transactionTimeoutMs)
    tx.timer.unref?.()
  }

  private dropTransaction(tx: Transaction, reason: string): void {
    if (tx.timer) clearTimeout(tx.timer)
    this.transactions.delete(tx.transactionId)
    if (tx.route === 'live') {
      this.options.emit({
        type: 'live-transaction-abort',
        filePath: tx.filePath,
        transactionId: tx.transactionId,
        reason
      })
    }
  }

  registerLiveTransaction(record: DocxWorkbenchLiveTransactionRecord): { success: boolean; error?: string } {
    const existing = this.findTransaction({ filePath: record.filePath })
    if (existing && existing.transactionId !== record.transactionId) {
      return { success: false, error: `该 DOCX 已有未关闭的事务 ${existing.transactionId}` }
    }
    const tx: LiveTransaction = { ...record, route: 'live', createdAt: Date.now(), timer: null }
    this.transactions.set(record.transactionId, tx)
    this.armTimeout(tx)
    return { success: true }
  }

  releaseLiveTransaction(transactionId: string): void {
    const tx = this.transactions.get(transactionId)
    if (tx?.route !== 'live') return
    if (tx.timer) clearTimeout(tx.timer)
    this.transactions.delete(transactionId)
  }

  /**
   * Turn-end cleanup: roll back the uncommitted transactions owned by one OpenCode session (live
   * ones are rolled back by the renderer on the emitted event). Transactions without an owner or
   * owned by other conversations are left alone (they time out on their own).
   */
  abortTransactionsForSession(input: {
    sessionId?: string
    reason: string
  }): Array<{ filePath: string; transactionId: string; route: 'live' | 'main'; unlocked: boolean }> {
    const sessionId = String(input.sessionId || '').trim()
    if (!sessionId) return []
    const owned = [...this.transactions.values()].filter((tx) => tx.ownerSessionId === sessionId)
    for (const tx of owned) this.dropTransaction(tx, input.reason)
    return owned.map((tx) => ({
      filePath: tx.filePath,
      transactionId: tx.transactionId,
      route: tx.route,
      unlocked: true
    }))
  }

  listTransactions(): Array<{
    transactionId: string
    filePath: string
    route: 'live' | 'main'
    ownerSessionId?: string
  }> {
    return [...this.transactions.values()].map((tx) => ({
      transactionId: tx.transactionId,
      filePath: tx.filePath,
      route: tx.route,
      ownerSessionId: tx.ownerSessionId
    }))
  }

  // ------------------------------------------------------------------ native actions

  async execute(request: DocxWorkbenchNativeActionRequest): Promise<DocxWorkbenchNativeActionResult> {
    const action = normalizeDocxToolAction(String(request.action || ''))
    const args = { ...request.args } as Record<string, unknown>
    const filePathArg = args.filePath ?? request.scope?.filePath
    const ownerSessionId = String(request.options?.ownerSessionId || args.ownerSessionId || '').trim() || undefined
    const requestId = request.requestId
    try {
      switch (action) {
        case 'docx.capabilities.inspect':
          return result('success', false, 'capabilities', { ...this.getCapabilities({}) }, { requestId })
        case 'docx.offline.beginTransaction':
          return await this.begin(filePathArg, args, ownerSessionId, requestId)
        case 'docx.offline.getActiveTransaction': {
          const tx = this.findTransaction({ ...args, filePath: filePathArg })
          return result(
            'success',
            false,
            tx ? `transaction ${tx.transactionId} is open` : 'no open transaction',
            tx
              ? {
                  transactionOpen: true,
                  transactionId: tx.transactionId,
                  filePath: tx.filePath,
                  route: tx.route,
                  workflowKind: tx.workflowKind,
                  ownerSessionId: tx.ownerSessionId,
                  ageMs: Date.now() - tx.createdAt,
                  ...CLOSE_REQUIREMENT
                }
              : { transactionOpen: false },
            { requestId }
          )
        }
        case 'docx.offline.getStructure':
          return await this.structure(filePathArg, args, requestId)
        case 'docx.offline.executeAction':
          return this.executeInTransaction(args, requestId)
        case 'docx.offline.commitTransaction':
          return await this.commit(args, requestId)
        case 'docx.offline.abortTransaction':
        case 'docx.offline.forceUnlock': {
          const tx = this.findTransaction({ ...args, filePath: filePathArg })
          if (!tx)
            return result(
              'success',
              false,
              'no open transaction',
              { transactionOpen: false, aborted: false },
              { requestId }
            )
          this.dropTransaction(tx, String(args.reason || action))
          return result(
            'success',
            false,
            `transaction ${tx.transactionId} rolled back`,
            { transactionOpen: false, aborted: true, transactionId: tx.transactionId, route: tx.route, unlocked: true },
            { requestId }
          )
        }
        default:
          return await this.executeWithoutSession(action, filePathArg, args, requestId)
      }
    } catch (error) {
      logger.warn('DOCX native action failed', { action, error: (error as Error).message })
      return result('failed', false, error instanceof Error ? error.message : String(error), undefined, { requestId })
    }
  }

  private async begin(
    filePathArg: unknown,
    args: Record<string, unknown>,
    ownerSessionId: string | undefined,
    requestId?: string
  ): Promise<DocxWorkbenchNativeActionResult> {
    const filePath = assertDocxPath(filePathArg)
    const existing = this.findTransaction({ filePath })
    if (existing) {
      return result(
        'failed',
        false,
        `该 DOCX 已有未关闭的事务 ${existing.transactionId}；请先提交或取消它。`,
        { transactionOpen: true, transactionId: existing.transactionId, route: existing.route, ...CLOSE_REQUIREMENT },
        { requestId }
      )
    }
    const opened = await this.open(filePath)
    const doc = openDocx(opened.bytes)
    const transactionId = `docx-tx-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
    const tx: MainTransaction = {
      route: 'main',
      transactionId,
      filePath,
      doc,
      baseHash: opened.hash,
      ownerSessionId,
      workflowKind: typeof args.workflowKind === 'string' ? args.workflowKind : undefined,
      reason: typeof args.reason === 'string' ? args.reason : undefined,
      createdAt: Date.now(),
      operations: [],
      timer: null
    }
    this.transactions.set(transactionId, tx)
    this.armTimeout(tx)
    return result(
      'success',
      false,
      `transaction ${transactionId} opened on the closed file`,
      {
        transactionId,
        transactionOpen: true,
        filePath,
        route: 'main',
        workflowKind: tx.workflowKind,
        checkpointHash: opened.hash,
        timeoutMs: this.options.transactionTimeoutMs,
        ...CLOSE_REQUIREMENT
      },
      { requestId }
    )
  }

  private async structure(
    filePathArg: unknown,
    args: Record<string, unknown>,
    requestId?: string
  ): Promise<DocxWorkbenchNativeActionResult> {
    const tx = args.transactionId ? this.transactions.get(String(args.transactionId)) : undefined
    if (args.transactionId && !tx)
      return result(
        'failed',
        false,
        `事务 ${String(args.transactionId)} 不存在或已关闭`,
        { transactionOpen: false },
        {
          requestId
        }
      )
    if (tx?.route === 'live')
      return result('failed', false, '该事务属于打开中的编辑器，请在编辑器所在窗口中读取。', undefined, { requestId })
    const doc = tx ? tx.doc : openDocx((await this.open(assertDocxPath(filePathArg))).bytes)
    const out = runDocxToolAction(doc, 'docx.offline.getStructure', args, { requestId })
    return {
      ...out,
      route: 'main',
      data: {
        ...out.data,
        transactionId: tx?.transactionId,
        transactionOpen: Boolean(tx),
        ...(tx ? CLOSE_REQUIREMENT : {})
      }
    }
  }

  private executeInTransaction(args: Record<string, unknown>, requestId?: string): DocxWorkbenchNativeActionResult {
    const tx = this.transactions.get(String(args.transactionId || ''))
    if (!tx)
      return result('failed', false, `事务 ${String(args.transactionId || '')} 不存在或已关闭`, undefined, {
        requestId
      })
    if (tx.route === 'live')
      return result('failed', false, '该事务属于打开中的编辑器，请在编辑器所在窗口中执行。', undefined, { requestId })
    const action = normalizeDocxToolAction(String(args.action || ''))
    if (!action) return result('failed', false, 'action 不能为空', undefined, { requestId })
    const inner = (args.args && typeof args.args === 'object' ? args.args : {}) as Record<string, unknown>
    const out = runDocxToolAction(tx.doc, action, inner, { requestId })
    tx.operations.push({ action, status: out.status, changed: out.changed, at: Date.now() })
    this.armTimeout(tx)
    return {
      ...out,
      route: 'offline',
      data: { ...out.data, transactionId: tx.transactionId, transactionOpen: true, ...CLOSE_REQUIREMENT }
    }
  }

  private async commit(args: Record<string, unknown>, requestId?: string): Promise<DocxWorkbenchNativeActionResult> {
    const tx = this.findTransaction(args)
    if (!tx)
      return result('failed', false, `事务 ${String(args.transactionId || '')} 不存在或已关闭`, undefined, {
        requestId
      })
    if (tx.route === 'live')
      return result('failed', false, '该事务属于打开中的编辑器，请在编辑器所在窗口中提交。', undefined, { requestId })
    const changedOps = tx.operations.filter((op) => op.changed && op.status === 'success').length
    if (changedOps === 0) {
      this.dropTransaction(tx, 'commit-without-changes')
      return result(
        'success',
        false,
        'nothing to commit',
        { committed: false, transactionOpen: false, transactionId: tx.transactionId },
        { requestId }
      )
    }
    const before = validateDocx(openDocx((await this.open(tx.filePath)).bytes))
    const after = validateDocx(tx.doc)
    const introduced = newIssues(before, after).filter((issue) => issue.level === 'error')
    if (introduced.length) {
      return result(
        'failed',
        false,
        `提交前校验失败：${introduced.length} 个新问题，文档未写入。`,
        {
          issues: introduced.slice(0, 20),
          transactionOpen: true,
          transactionId: tx.transactionId,
          ...CLOSE_REQUIREMENT
        },
        { requestId }
      )
    }
    const saved = await this.save({ filePath: tx.filePath, bytes: saveDocx(tx.doc), baseHash: tx.baseHash })
    if (!saved.success) {
      return result(
        'failed',
        false,
        saved.error || '保存失败',
        {
          externalChange: saved.externalChange,
          transactionOpen: true,
          transactionId: tx.transactionId,
          ...CLOSE_REQUIREMENT
        },
        { requestId }
      )
    }
    this.dropTransaction(tx, 'committed')
    this.options.emit({ type: 'file-changed', filePath: tx.filePath, reason: 'offline-transaction-committed' })
    return result(
      'success',
      true,
      `transaction ${tx.transactionId} committed`,
      {
        committed: true,
        transactionOpen: false,
        transactionId: tx.transactionId,
        filePath: tx.filePath,
        size: saved.size,
        hash: saved.hash,
        backupPath: saved.backupPath,
        operations: tx.operations.length,
        reloadRequired: false
      },
      { requestId }
    )
  }

  private async executeWithoutSession(
    action: string,
    filePathArg: unknown,
    args: Record<string, unknown>,
    requestId?: string
  ): Promise<DocxWorkbenchNativeActionResult> {
    if (
      [
        'docx.text.getSelectionContext',
        'word.comment.selectTarget',
        'word.equation.getSelection',
        'word.equation.replaceSelection',
        'word.mode.set',
        'word.page.resolve',
        'word.review.display.set',
        'word.review.showComments',
        'word.review.showRevisions',
        'word.table.selection.get',
        'word.viewport.get',
        'word.viewport.restore'
      ].includes(action)
    ) {
      return result('unsupported', false, LIVE_ONLY_REASON, undefined, {
        requestId,
        unsupportedReason: 'live-editor-required'
      })
    }
    const filePath = assertDocxPath(filePathArg)
    const readOnly = isReadOnlyDocxToolAction(action)
    const tx = this.findTransaction({ filePath })
    if (tx && !readOnly) {
      return result(
        'failed',
        false,
        `该 DOCX 有未关闭的事务 ${tx.transactionId}；请在事务内执行或先提交/取消。`,
        { blockedByOfflineTransaction: true, transactionOpen: true, transactionId: tx.transactionId },
        { requestId }
      )
    }
    const opened = await this.open(filePath)
    const doc = openDocx(opened.bytes)
    const out = runDocxToolAction(doc, action, args, { requestId })
    if (readOnly || out.status !== 'success' || !out.changed) return { ...out, route: 'main' }
    const saved = await this.save({ filePath, bytes: saveDocx(doc), baseHash: opened.hash })
    if (!saved.success) {
      return {
        ...out,
        route: 'main',
        status: 'failed',
        summary: saved.error || '保存失败',
        data: { ...out.data, saved: false, externalChange: saved.externalChange }
      }
    }
    this.options.emit({ type: 'file-changed', filePath, reason: `native-action:${action}` })
    return {
      ...out,
      route: 'main',
      data: { ...out.data, saved: true, backupPath: saved.backupPath, hash: saved.hash }
    }
  }
}

export const docxWorkbenchService = new DocxWorkbenchService()
