import { openWorkingFileDiff } from '@renderer/components/Git/WorkingFileDiffModal'
import type { GitFileUiStatus } from '@renderer/hooks/useGitFileStatuses'
import type { MenuProps } from 'antd'
import { Input, Modal } from 'antd'

type MenuItems = NonNullable<MenuProps['items']>

type Translate = (key: string, defaultValue: string) => string

export interface GitFileMenuOptions {
  /** git 仓库所在目录（项目根即可，会自动解析真正的仓库根） */
  repoPath?: string | null
  filePath: string
  isFolder: boolean
  gitStatus?: GitFileUiStatus
  t: Translate
  /** 状态可能变化后（暂存/回滚/忽略）回调，用于刷新文件树着色 */
  onChanged?: () => void
}

function toErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeSlash(value: string): string {
  return value.replace(/\\/g, '/')
}

/** 计算相对仓库根的路径；不在仓库内返回 null */
async function resolveRepoRelativePath(
  repoPath: string,
  filePath: string
): Promise<{ root: string; rel: string } | null> {
  const repoInfo = await window.api.git.getRepoInfo(repoPath)
  if (!repoInfo?.isRepo) return null
  const root = normalizeSlash(repoInfo.rootPath || repoPath).replace(/\/+$/, '')
  const normalized = normalizeSlash(filePath)
  if (!normalized.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return null
  return { root, rel: normalized.slice(root.length + 1) }
}

/** IntelliJ 式文件树 Git 子菜单：显示差异 / 加入 Git / 回滚更改 / 加入 .gitignore */
export function buildGitFileMenuItems(options: GitFileMenuOptions): MenuItems {
  const { repoPath, filePath, isFolder, gitStatus, t, onChanged } = options
  if (!repoPath) return []
  const fileName = normalizeSlash(filePath).split('/').pop() || filePath

  // IntelliJ 式左右分栏对比窗：左=上次提交，右=本地(可切换编辑并保存)
  const showDiff = async () => {
    try {
      const resolved = await resolveRepoRelativePath(repoPath, filePath)
      if (!resolved) {
        window.toast?.warning?.(t('git.fileMenu.notInRepo', '该文件不在存档范围内（项目未开启存档）'))
        return
      }
      openWorkingFileDiff({
        repoRoot: resolved.root,
        relPath: resolved.rel,
        absolutePath: filePath,
        untracked: gitStatus === 'untracked',
        onChanged
      })
    } catch (error) {
      window.toast?.error?.(toErrorText(error))
    }
  }

  const addToGit = async () => {
    try {
      const resolved = await resolveRepoRelativePath(repoPath, filePath)
      if (!resolved) return
      await window.api.git.stage(resolved.root, [resolved.rel])
      window.toast?.success?.(t('git.fileMenu.addedToGit', '已加入待存档'))
      onChanged?.()
    } catch (error) {
      window.toast?.error?.(toErrorText(error))
    }
  }

  // IntelliJ 式"提交文件…"：只提交这一个文件（夹），弹窗填提交信息
  const commitFile = () => {
    let message = `更新 ${fileName}`
    Modal.confirm({
      title: t('git.fileMenu.commitTitle', '存档文件'),
      okText: t('git.fileMenu.commitOk', '存档'),
      cancelText: t('common.cancel', '取消'),
      content: (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--color-text-3)', marginBottom: 6 }}>{fileName}</div>
          <Input.TextArea
            rows={2}
            defaultValue={message}
            placeholder={t('git.fileMenu.commitPlaceholder', '存档说明（写清改了什么）')}
            onChange={(event) => {
              message = event.target.value
            }}
          />
        </div>
      ),
      onOk: async () => {
        const trimmed = message.trim()
        if (!trimmed) {
          window.toast?.warning?.(t('git.fileMenu.commitEmpty', '请填写存档说明'))
          throw new Error('empty message')
        }
        try {
          const resolved = await resolveRepoRelativePath(repoPath, filePath)
          if (!resolved) return
          await window.api.git.stage(resolved.root, [resolved.rel])
          await window.api.git.commit(resolved.root, trimmed)
          window.toast?.success?.(t('git.fileMenu.commitDone', '已存档'))
          onChanged?.()
        } catch (error) {
          window.toast?.error?.(toErrorText(error))
          throw error
        }
      }
    })
  }

  const rollback = () => {
    Modal.confirm({
      title: t('git.fileMenu.rollbackTitle', '撤销未存档的更改'),
      okText: t('git.fileMenu.rollbackOk', '撤销更改'),
      okType: 'danger',
      cancelText: t('common.cancel', '取消'),
      content: t(
        'git.fileMenu.rollbackContent',
        '将丢弃该文件（夹）未存档的本地更改，恢复为上次存档的内容。此操作不可撤销，继续？'
      ),
      onOk: async () => {
        try {
          const resolved = await resolveRepoRelativePath(repoPath, filePath)
          if (!resolved) return
          await window.api.git.discard(resolved.root, [resolved.rel])
          window.toast?.success?.(t('git.fileMenu.rollbackDone', '已恢复为上次存档'))
          onChanged?.()
        } catch (error) {
          window.toast?.error?.(toErrorText(error))
        }
      }
    })
  }

  const addToGitignore = async () => {
    try {
      const resolved = await resolveRepoRelativePath(repoPath, filePath)
      if (!resolved) return
      const ignorePath = `${resolved.root}/.gitignore`
      const entry = isFolder ? `${resolved.rel}/` : resolved.rel
      const existing = await window.api.fs.readText(ignorePath).catch(() => '')
      const lines = existing.split(/\r?\n/).map((line) => line.trim())
      if (lines.includes(entry)) {
        window.toast?.info?.(t('git.fileMenu.alreadyIgnored', '忽略清单中已存在该条目'))
        return
      }
      const next = existing ? `${existing.replace(/\n+$/, '')}\n${entry}\n` : `${entry}\n`
      await window.api.file.write(ignorePath, next)
      window.toast?.success?.(t('git.fileMenu.ignoredAdded', '已排除存档'))
      onChanged?.()
    } catch (error) {
      window.toast?.error?.(toErrorText(error))
    }
  }

  return [
    { type: 'divider' },
    {
      key: 'gitSubmenu',
      label: t('git.fileMenu.menuTitle', '存档'),
      children: [
        !isFolder
          ? {
              key: 'gitShowDiff',
              label: t('git.fileMenu.showDiff', '查看更改'),
              disabled: !gitStatus,
              onClick: () => void showDiff()
            }
          : null,
        gitStatus
          ? {
              key: 'gitCommitFile',
              label: t('git.fileMenu.commitFile', '单独存档…'),
              onClick: commitFile
            }
          : null,
        gitStatus === 'untracked' || gitStatus === 'modified'
          ? {
              key: 'gitAdd',
              label: t('git.fileMenu.addToGit', '加入待存档'),
              onClick: () => void addToGit()
            }
          : null,
        gitStatus && gitStatus !== 'untracked'
          ? {
              key: 'gitRollback',
              label: t('git.fileMenu.rollback', '撤销未存档的更改…'),
              onClick: rollback
            }
          : null,
        {
          key: 'gitIgnore',
          label: t('git.fileMenu.addToGitignore', '排除存档（加入忽略清单）'),
          onClick: () => void addToGitignore()
        }
      ].filter(Boolean) as MenuItems
    }
  ]
}
