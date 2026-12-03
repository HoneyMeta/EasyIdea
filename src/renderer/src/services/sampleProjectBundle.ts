/**
 * 内置示例课题资源包的纯函数部分：资源路径解析、占位路径改写、待办日期平移。
 * 资源包位于 resources/sample-project：files/ 是课题文件，db_backup.json 是项目备份，
 * 备份里的路径都以 SAMPLE_PROJECT_ROOT_TOKEN 开头，安装时替换成实际课题目录。
 */
import type { ProjectBackupData } from './ProjectExportService'

export const SAMPLE_PROJECT_ROOT_TOKEN = '{{EASYIDEA_SAMPLE_ROOT}}'
export const SAMPLE_PROJECT_RESOURCE_DIR = 'sample-project'
export const SAMPLE_PROJECT_BACKUP_FILE = 'db_backup.json'
export const SAMPLE_PROJECT_FILES_DIR = 'files'
/** files/ 下的顶层条目，安装时逐个复制到课题目录 */
export const SAMPLE_PROJECT_ENTRIES = ['README.md', 'codes', 'datahub', 'papers', 'references'] as const
export const SAMPLE_PROJECT_FOLDER_NAME = '示例课题-铸件表面缺陷检测'

const DAY_MS = 24 * 60 * 60 * 1000

export function joinNativePath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') ? '\\' : '/'
  const segments = parts.flatMap((part) => part.split(/[\\/]+/)).filter(Boolean)
  return [base.replace(/[\\/]+$/, ''), ...segments].join(sep)
}

/** 打包后 resources/** 被 asarUnpack 解包，复制目录要走 app.asar.unpacked 下的真实路径 */
export function resolveSampleBundleDir(resourcesPath: string): string {
  const unpacked = resourcesPath.replace(/([\\/])app\.asar([\\/]|$)/, '$1app.asar.unpacked$2')
  return joinNativePath(unpacked, SAMPLE_PROJECT_RESOURCE_DIR)
}

export function rewriteSamplePath(value: string, targetDir: string): string {
  if (!value.startsWith(SAMPLE_PROJECT_ROOT_TOKEN)) return value
  const sep = targetDir.includes('\\') ? '\\' : '/'
  const rest = value.slice(SAMPLE_PROJECT_ROOT_TOKEN.length).replace(/[\\/]+/g, sep)
  return `${targetDir.replace(/[\\/]+$/, '')}${rest}`
}

function rewriteValue(value: unknown, key: string | undefined, targetDir: string): unknown {
  if (typeof value === 'string') {
    // xxxJson 字段是嵌套的 JSON 字符串（如 imagePathsJson），解析后再改写，避免转义层级出错
    if (key?.endsWith('Json') && value.includes(SAMPLE_PROJECT_ROOT_TOKEN)) {
      try {
        return JSON.stringify(rewriteValue(JSON.parse(value), undefined, targetDir))
      } catch {
        // 不是合法 JSON 时按普通字符串处理
      }
    }
    return rewriteSamplePath(value, targetDir)
  }
  if (Array.isArray(value)) {
    return value.map((entry) => rewriteValue(entry, undefined, targetDir))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([entryKey, entry]) => [
        entryKey,
        rewriteValue(entry, entryKey, targetDir)
      ])
    )
  }
  return value
}

function formatLocalDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 待办截止日期按「距创建日的天数」平移到今天之后，示例课题打开时不会全是过期待办 */
export function shiftSampleTodoDueDate(dueDate: string, createdAt: string, now: Date): string {
  const due = Date.parse(dueDate.slice(0, 10))
  const created = Date.parse(createdAt.slice(0, 10))
  if (Number.isNaN(due) || Number.isNaN(created)) return dueDate
  const offsetDays = Math.max(0, Math.round((due - created) / DAY_MS))
  return formatLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays))
}

export function rewriteSampleBackup(
  backup: ProjectBackupData,
  targetDir: string,
  now: Date = new Date()
): ProjectBackupData {
  const rewritten = rewriteValue(backup, undefined, targetDir) as ProjectBackupData
  const nowIso = now.toISOString()
  rewritten.project = {
    ...rewritten.project,
    dataPath: targetDir,
    isSample: true,
    gitInitialized: false,
    statusHistory: [],
    todos: (rewritten.project.todos || []).map((todo) => ({
      ...todo,
      createdAt: nowIso,
      dueDate: todo.dueDate ? shiftSampleTodoDueDate(todo.dueDate, todo.createdAt, now) : todo.dueDate
    }))
  }
  rewritten.module_chat_sessions = []
  return rewritten
}
