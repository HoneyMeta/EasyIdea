import { useEffect, useState } from 'react'

/** IntelliJ 式文件 git 状态：untracked=红(未版本化)、added=绿(新增已暂存)、modified=蓝(有变动)、deleted=红 */
export type GitFileUiStatus = 'untracked' | 'added' | 'modified' | 'deleted'

function normalizeStatusPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * 加载某个目录所在 git 仓库的文件状态映射（绝对路径小写 → 状态）。
 * refreshToken 变化时重新加载（如文件树刷新）。非 git 仓库返回空 Map。
 */
export function useGitFileStatuses(rootPath?: string | null, refreshToken?: unknown): Map<string, GitFileUiStatus> {
  const [statusMap, setStatusMap] = useState<Map<string, GitFileUiStatus>>(() => new Map())

  useEffect(() => {
    let cancelled = false
    if (!rootPath) {
      setStatusMap(new Map())
      return
    }
    ;(async () => {
      try {
        const repoInfo = await window.api.git.getRepoInfo(rootPath)
        if (!repoInfo?.isRepo) {
          if (!cancelled) setStatusMap(new Map())
          return
        }
        const files = await window.api.git.statusDetailed(rootPath)
        const repoRoot = normalizeStatusPath(repoInfo.rootPath || rootPath)
        const map = new Map<string, GitFileUiStatus>()
        for (const file of files) {
          const status: GitFileUiStatus = file.untracked
            ? 'untracked'
            : file.summary === 'added'
              ? 'added'
              : file.summary === 'deleted'
                ? 'deleted'
                : 'modified'
          map.set(`${repoRoot}/${normalizeStatusPath(file.path)}`, status)
        }
        if (!cancelled) setStatusMap(map)
      } catch {
        if (!cancelled) setStatusMap(new Map())
      }
    })()
    return () => {
      cancelled = true
    }
  }, [rootPath, refreshToken])

  return statusMap
}

/**
 * 查某个绝对路径的 git 状态；精确命中优先，否则逐级向上找目录命中
 * （git 对未跟踪目录只报目录本身，其子文件继承 untracked）。
 */
export function resolveGitFileStatus(
  statusMap: Map<string, GitFileUiStatus>,
  absolutePath?: string | null
): GitFileUiStatus | undefined {
  if (!absolutePath || statusMap.size === 0) return undefined
  let current = normalizeStatusPath(absolutePath)
  const exact = statusMap.get(current)
  if (exact) return exact
  // 向上找未跟踪目录（最多 12 层，防御环）
  for (let depth = 0; depth < 12; depth++) {
    const slash = current.lastIndexOf('/')
    if (slash <= 0) break
    current = current.slice(0, slash)
    const status = statusMap.get(current)
    if (status === 'untracked') return 'untracked'
  }
  return undefined
}
