/**
 * 实验记录：编程模块每次运行代码（助手终端命令、运行配置）都追加一条到 <项目>/.easyidea/runs.jsonl，
 * 随项目一起存档。记录运行时的提交、参数、退出码、耗时，以及运行后新写出的指标文件与图片。
 */
import { loggerService } from '@logger'
import { db } from '@renderer/databases'
import type { NotesTreeNode } from '@renderer/types/note'
import { v4 as uuidv4 } from 'uuid'

import {
  type ExperimentRun,
  type ExperimentRunConfigFile,
  type ExperimentRunSource,
  extractMetricsFromJson,
  findConfigFileArgs,
  formatRunCitation,
  hashText,
  isArtifactFile,
  isExperimentRunCommand,
  isMetricsFile,
  mergeMetricSources,
  nextRunSeq,
  parseRunLog,
  parseRunParameters,
  tailOutput
} from './experimentRunsCore'

const logger = loggerService.withContext('ExperimentRunLogService')

export const EXPERIMENT_RUNS_RELATIVE_PATH = '.easyidea/runs.jsonl'
export const EXPERIMENT_RUN_RECORDED_EVENT = 'easyidea:experiment-run-recorded'

const RESULT_SCAN_DIRS = ['results', 'result', 'outputs', 'output', 'runs', 'metrics', 'figures', 'logs']
const ROOT_METRIC_FILES = ['metrics.json', 'results.json', 'result.json', 'scores.json', 'eval.json', 'summary.json']
const MAX_METRIC_FILES = 10
const MAX_ARTIFACTS = 40
const MTIME_TOLERANCE_MS = 2000
/** 写入 runs.jsonl / 自动备份本身造成的改动不算"有未提交改动" */
const DIRTY_IGNORED_PATHS = new Set([EXPERIMENT_RUNS_RELATIVE_PATH, '.easyidea/db_backup.json', 'opencode.json'])

function trimTrailingSlash(value: string): string {
  return String(value || '').replace(/[\\/]+$/, '')
}

function joinPath(base: string, relative: string): string {
  return `${trimTrailingSlash(base)}/${relative.replace(/^[\\/]+/, '')}`
}

function normalizeSlashes(value: string): string {
  return String(value || '').replace(/\\/g, '/')
}

function isAbsolutePath(value: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/])/.test(value)
}

/** 项目内的路径存相对路径（项目搬家后仍可用），项目外的存绝对路径 */
export function toProjectRelativePath(projectDataPath: string, filePath: string): string {
  const base = normalizeSlashes(trimTrailingSlash(projectDataPath))
  const target = normalizeSlashes(filePath)
  if (base && target.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
    return target.slice(base.length + 1)
  }
  return target
}

export function resolveProjectPath(projectDataPath: string, storedPath: string): string {
  return isAbsolutePath(storedPath) ? storedPath : joinPath(projectDataPath, storedPath)
}

export function getExperimentRunLogPath(projectDataPath: string): string {
  return joinPath(projectDataPath, EXPERIMENT_RUNS_RELATIVE_PATH)
}

export async function listExperimentRuns(projectDataPath: string): Promise<ExperimentRun[]> {
  if (!projectDataPath) return []
  const text = await window.api.fs.readText(getExperimentRunLogPath(projectDataPath)).catch(() => '')
  return parseRunLog(String(text || ''))
}

async function readGitState(projectDataPath: string): Promise<{ commit?: string; dirty?: boolean }> {
  try {
    const entries = (await window.api.git.log(projectDataPath, 1)) as Array<{ oid?: string }> | undefined
    const oid = entries?.[0]?.oid
    if (!oid) return {}
    const status = ((await window.api.git.statusDetailed(projectDataPath).catch(() => [])) || []) as Array<{
      path?: string
    }>
    const dirty = status.some((entry) => !DIRTY_IGNORED_PATHS.has(normalizeSlashes(String(entry.path || ''))))
    return { commit: oid.slice(0, 7), dirty }
  } catch {
    return {}
  }
}

async function hashConfigFiles(
  cwd: string,
  args: string[],
  projectDataPath: string
): Promise<ExperimentRunConfigFile[]> {
  const files: ExperimentRunConfigFile[] = []
  for (const file of findConfigFileArgs(args).slice(0, 5)) {
    const absolute = isAbsolutePath(file) ? file : joinPath(cwd, file)
    const content = await window.api.fs.readText(absolute).catch(() => null)
    if (typeof content === 'string') {
      files.push({ path: toProjectRelativePath(projectDataPath, absolute), hash: hashText(content) })
    }
  }
  return files
}

function flattenFiles(nodes: NotesTreeNode[] | undefined, output: Array<{ path: string; mtimeMs: number }>) {
  for (const node of nodes || []) {
    if (node.type === 'file') {
      output.push({ path: node.externalPath, mtimeMs: Date.parse(node.updatedAt) || 0 })
    } else if (node.children) {
      flattenFiles(node.children, output)
    }
  }
}

async function listCandidateFiles(baseDirs: string[]): Promise<Array<{ path: string; mtimeMs: number }>> {
  const files: Array<{ path: string; mtimeMs: number }> = []
  const seen = new Set<string>()
  const push = (entry: { path: string; mtimeMs: number }) => {
    const key = normalizeSlashes(entry.path).toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    files.push({ ...entry, path: normalizeSlashes(entry.path) })
  }

  for (const base of baseDirs) {
    for (const dirName of RESULT_SCAN_DIRS) {
      const dir = joinPath(base, dirName)
      if (!(await window.api.file.exists(dir).catch(() => false))) continue
      const tree = (await window.api.file
        .getDirectoryStructureAll(dir, { recursive: true, maxDepth: 3, includeDirectories: true, maxEntries: 600 })
        .catch(() => [])) as NotesTreeNode[]
      const nested: Array<{ path: string; mtimeMs: number }> = []
      flattenFiles(tree, nested)
      nested.forEach(push)
    }
    for (const name of ROOT_METRIC_FILES) {
      const filePath = joinPath(base, name)
      const stat = await window.api.file.statExternal(filePath).catch(() => null)
      if (stat?.exists && !stat.isDirectory) push({ path: filePath, mtimeMs: stat.mtimeMs || 0 })
    }
  }
  return files
}

/** 读取运行开始后新写出（或改写）的指标文件与图片 */
export async function collectRunResults(params: {
  projectDataPath: string
  baseDirs: string[]
  startedAtMs: number
}): Promise<Pick<ExperimentRun, 'metrics' | 'metricSources' | 'artifacts'>> {
  const baseDirs = Array.from(new Set(params.baseDirs.filter(Boolean).map(trimTrailingSlash)))
  const files = (await listCandidateFiles(baseDirs)).filter(
    (file) => file.mtimeMs >= params.startedAtMs - MTIME_TOLERANCE_MS
  )

  const metricFiles = files
    .filter(
      (file) => isMetricsFile(toProjectRelativePath(params.projectDataPath, file.path)) || isMetricsFile(file.path)
    )
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, MAX_METRIC_FILES)
  const sources: Array<{ path: string; metrics: Record<string, number> }> = []
  for (const file of metricFiles) {
    const text = await window.api.fs.readText(file.path).catch(() => '')
    try {
      sources.push({
        path: toProjectRelativePath(params.projectDataPath, file.path),
        metrics: extractMetricsFromJson(JSON.parse(String(text || '')))
      })
    } catch {
      // 不是合法 JSON 的结果文件跳过
    }
  }

  const artifacts = files
    .filter((file) => isArtifactFile(file.path))
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, MAX_ARTIFACTS)
    .map((file) => toProjectRelativePath(params.projectDataPath, file.path))

  return { ...mergeMetricSources(sources), artifacts }
}

async function appendRun(projectDataPath: string, run: ExperimentRun) {
  await window.api.file.appendText(getExperimentRunLogPath(projectDataPath), `${JSON.stringify(run)}\n`)
  window.dispatchEvent(new CustomEvent(EXPERIMENT_RUN_RECORDED_EVENT, { detail: { projectDataPath, runId: run.id } }))
}

export interface RecordExperimentRunInput {
  projectDataPath: string
  /** 编程工作区根目录（本地一般是 <项目>/codes） */
  workspaceRoot?: string
  /** 远程工作区：结果文件不在本机，不扫描 */
  isRemote?: boolean
  source: ExperimentRunSource
  command: string
  cwd?: string
  profileName?: string
  startedAtMs: number
  endedAtMs?: number
  exitCode: number | null
  background?: boolean
  output?: string
}

let recordQueue: Promise<unknown> = Promise.resolve()

/** 不是实验运行的命令直接忽略；返回写入的记录。逐条排队写入，保证编号不重复。 */
export function recordExperimentRun(input: RecordExperimentRunInput): Promise<ExperimentRun | null> {
  const command = String(input.command || '').trim()
  if (!input.projectDataPath || !command || !isExperimentRunCommand(command)) {
    return Promise.resolve(null)
  }
  const task = recordQueue.then(() => writeExperimentRun({ ...input, command }))
  recordQueue = task.catch(() => undefined)
  return task
}

async function writeExperimentRun(input: RecordExperimentRunInput): Promise<ExperimentRun | null> {
  const command = input.command

  try {
    const cwd = input.cwd || input.workspaceRoot || input.projectDataPath
    const { args, params } = parseRunParameters(command)
    const [existing, gitState, configFiles, results] = await Promise.all([
      listExperimentRuns(input.projectDataPath),
      readGitState(input.projectDataPath),
      input.isRemote ? Promise.resolve([]) : hashConfigFiles(cwd, args, input.projectDataPath),
      input.isRemote
        ? Promise.resolve({ metrics: {}, metricSources: [], artifacts: [] })
        : collectRunResults({
            projectDataPath: input.projectDataPath,
            baseDirs: [cwd, input.workspaceRoot || ''],
            startedAtMs: input.startedAtMs
          })
    ])

    const run: ExperimentRun = {
      id: uuidv4(),
      seq: nextRunSeq(existing),
      source: input.source,
      command,
      cwd: toProjectRelativePath(input.projectDataPath, cwd),
      profileName: input.profileName,
      args,
      params,
      configFiles: configFiles.length > 0 ? configFiles : undefined,
      startedAt: new Date(input.startedAtMs).toISOString(),
      endedAt: input.endedAtMs ? new Date(input.endedAtMs).toISOString() : undefined,
      durationMs: input.endedAtMs ? Math.max(0, input.endedAtMs - input.startedAtMs) : undefined,
      exitCode: input.exitCode,
      background: input.background || undefined,
      commit: gitState.commit,
      dirty: gitState.dirty,
      ...results,
      outputTail: input.output ? tailOutput(input.output) : undefined
    }
    await appendRun(input.projectDataPath, run)
    return run
  } catch (error) {
    logger.warn('Failed to record experiment run', error as Error)
    return null
  }
}

/** 长时间运行的任务结束后，重新读取运行开始以来写出的结果文件 */
export async function refreshExperimentRunResults(params: {
  projectDataPath: string
  workspaceRoot?: string
  runId: string
}): Promise<ExperimentRun | null> {
  const runs = await listExperimentRuns(params.projectDataPath)
  const run = runs.find((item) => item.id === params.runId)
  if (!run) return null
  const cwd = run.cwd ? resolveProjectPath(params.projectDataPath, run.cwd) : params.workspaceRoot || ''
  const results = await collectRunResults({
    projectDataPath: params.projectDataPath,
    baseDirs: [cwd, params.workspaceRoot || ''],
    startedAtMs: Date.parse(run.startedAt) || 0
  })
  const updated: ExperimentRun = { ...run, ...results, resultsRefreshedAt: new Date().toISOString() }
  await appendRun(params.projectDataPath, updated)
  return updated
}

/** 供写作/科研Claw 引用数字来源：返回精简记录与 citeAs 说法 */
export async function getExperimentRunsForTool(params: {
  projectId: string
  projectDataPath: string
  runs?: unknown
  limit?: unknown
}) {
  let projectDataPath = params.projectDataPath
  if (!projectDataPath && params.projectId) {
    projectDataPath = (await db.projects.get(params.projectId))?.dataPath || ''
  }
  const all = await listExperimentRuns(projectDataPath)
  const requested = (Array.isArray(params.runs) ? params.runs : params.runs !== undefined ? [params.runs] : [])
    .map((item) =>
      String(item ?? '')
        .trim()
        .replace(/^#/, '')
    )
    .filter(Boolean)
  const limit = Math.min(100, Math.max(1, Math.trunc(Number(params.limit) || 20)))
  const selected =
    requested.length > 0
      ? all.filter((run) => requested.includes(String(run.seq)) || requested.includes(run.id))
      : all.slice(-limit).reverse()

  return {
    success: true,
    logPath: EXPERIMENT_RUNS_RELATIVE_PATH,
    totalRuns: all.length,
    runs: selected.map((run) => ({
      seq: run.seq,
      id: run.id,
      citeAs: formatRunCitation(run),
      command: run.command,
      params: run.params,
      startedAt: run.startedAt,
      durationMs: run.durationMs ?? null,
      exitCode: run.exitCode,
      commit: run.commit || null,
      dirty: run.dirty ?? null,
      metrics: run.metrics,
      metricSources: run.metricSources,
      artifacts: run.artifacts
    })),
    hint:
      all.length === 0
        ? '还没有实验记录：在编程模块运行代码后才会有。不要编造实验数字。'
        : '引用实验数字时只用 metrics 里的原值，并注明来源，例如 “accuracy 0.983（run #3, commit 40bda8d）”；记录里没有的数字不要写。'
  }
}
