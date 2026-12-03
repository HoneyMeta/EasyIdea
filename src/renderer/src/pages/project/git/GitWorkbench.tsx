import {
  Archive,
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  Eye,
  GitBranch,
  Graph,
  Plus,
  Trash,
  UploadSimple
} from '@phosphor-icons/react'
import { openWorkingFileDiff } from '@renderer/components/Git/WorkingFileDiffModal'
import { restoreProjectDataFromBackupFile } from '@renderer/services/ProjectExportService'
import { getMeaningfulGitStatusFiles, isProjectBackupGitPath } from '@renderer/services/ProjectGitArchiveService'
import { getArchiveTourSteps } from '@renderer/services/tour'
import { tourService } from '@renderer/services/TourService'
import { Button, Checkbox, Empty, Input, Modal, Select, Space, Spin, Tag, Tooltip, Typography } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { dispatchProjectDataRestoreEvent } from '../shared/projectDataRestoreEvents'
import GitFileTree, { filterVisibleGitFiles, type GitFileTreeAction, type GitFileTreeEntry } from './gitFileTree'
import GitVersionTree, { type GitGraphEntry } from './GitVersionTree'

interface GitWorkbenchProps {
  /** The project folder the archive belongs to. */
  repoPath?: string | null
  ensureRepository?: (repoPath: string) => Promise<unknown>
  /** 初始标签页；默认 history（版本树优先，普通用户视角） */
  defaultTab?: 'changes' | 'history'
  codeGraphImpactAvailable?: boolean
  codeGraphImpactLoading?: boolean
  codeGraphWorkspaceRoot?: string | null
  onOpenCodeGraphImpact?: () => void
}

interface GitRemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

interface GitRepoInfo {
  isRepo: boolean
  rootPath: string
  currentBranch: string | null
  upstream: string | null
  ahead: number
  behind: number
  remotes: GitRemoteInfo[]
}

interface GitStatusDetail {
  path: string
  indexStatus: string
  workTreeStatus: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  renamedFrom?: string
  summary: string
}

interface GitBranchInfo {
  name: string
  current: boolean
  upstream: string | null
}

type WorkbenchTab = 'changes' | 'history'

const DISCARD_CONFIRM_STORAGE_KEY = 'easyidea.git.skipDiscardConfirm'

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function normalizeGitPath(value?: string | null): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
}

function buildDefaultArchiveMessage(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `存档 · ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function getGitPathScope(repoPath?: string | null, workspaceRoot?: string | null): string {
  const normalizedRepo = normalizeGitPath(repoPath).replace(/\/+$/, '')
  const normalizedWorkspace = normalizeGitPath(workspaceRoot).replace(/\/+$/, '')
  if (!normalizedRepo || !normalizedWorkspace) {
    return '.'
  }
  if (normalizedRepo.toLowerCase() === normalizedWorkspace.toLowerCase()) {
    return '.'
  }
  if (normalizedWorkspace.toLowerCase().startsWith(`${normalizedRepo.toLowerCase()}/`)) {
    return normalizedWorkspace.slice(normalizedRepo.length + 1) || '.'
  }
  return normalizedWorkspace
}

function isGitStatusPathInScope(filePath: string | undefined, scopePath: string): boolean {
  const normalizedPath = normalizeGitPath(filePath).replace(/^\/+|\/+$/g, '')
  const normalizedScope = normalizeGitPath(scopePath).replace(/^\/+|\/+$/g, '')
  if (!normalizedPath) {
    return false
  }
  if (!normalizedScope || normalizedScope === '.') {
    return true
  }
  const lowerPath = normalizedPath.toLowerCase()
  const lowerScope = normalizedScope.toLowerCase()
  return lowerPath === lowerScope || lowerPath.startsWith(`${lowerScope}/`)
}

function joinRepoPath(repoPath: string, filePath: string): string {
  const separator = repoPath.includes('\\') ? '\\' : '/'
  return `${repoPath.replace(/[\\/]+$/, '')}${separator}${filePath.replace(/[\\/]+/g, separator)}`
}

function getArchiveSyncLabel(t: ReturnType<typeof useTranslation>['t'], ahead: number, behind: number): string | null {
  if (ahead > 0 && behind > 0) {
    return t('git.archiveSync.localAndRemote', {
      defaultValue: '本机有 {{ahead}} 个待同步存档，云端有 {{behind}} 个新存档',
      ahead,
      behind
    })
  }
  if (ahead > 0) {
    return t('git.archiveSync.localAhead', {
      defaultValue: '本机有 {{ahead}} 个待同步存档',
      ahead
    })
  }
  if (behind > 0) {
    return t('git.archiveSync.remoteAhead', {
      defaultValue: '云端有 {{behind}} 个新存档',
      behind
    })
  }
  return null
}

const GitWorkbench: FC<GitWorkbenchProps> = ({
  repoPath,
  ensureRepository,
  defaultTab = 'history',
  codeGraphImpactAvailable,
  codeGraphImpactLoading,
  codeGraphWorkspaceRoot,
  onOpenCodeGraphImpact
}) => {
  const { t } = useTranslation()
  const activeRepoPath = repoPath || ''
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [repoInfo, setRepoInfo] = useState<GitRepoInfo | null>(null)

  // 首次打开存档面板（版本树就绪）时启动引导
  const archiveTourStartedRef = useRef(false)
  useEffect(() => {
    if (archiveTourStartedRef.current || loading || !repoInfo?.isRepo) return
    archiveTourStartedRef.current = true
    const timer = window.setTimeout(() => {
      void tourService.startTourWhenReady('archive', getArchiveTourSteps(t))
    }, 800)
    return () => window.clearTimeout(timer)
  }, [loading, repoInfo?.isRepo, t])
  const [statusFiles, setStatusFiles] = useState<GitStatusDetail[]>([])
  const [branches, setBranches] = useState<GitBranchInfo[]>([])
  const [graphEntries, setGraphEntries] = useState<GitGraphEntry[]>([])
  const [activeTab, setActiveTab] = useState<WorkbenchTab>(defaultTab)
  const [commitMessage, setCommitMessage] = useState('')
  const [newBranchModalOpen, setNewBranchModalOpen] = useState(false)
  const [newBranchName, setNewBranchName] = useState('')
  const [remoteModalOpen, setRemoteModalOpen] = useState(false)
  const [newRemoteName, setNewRemoteName] = useState('origin')
  const [newRemoteUrl, setNewRemoteUrl] = useState('')
  const [remoteDrafts, setRemoteDrafts] = useState<Record<string, string>>({})
  const [lastCommandOutput, setLastCommandOutput] = useState('')
  const [changesPreparing, setChangesPreparing] = useState(false)
  const [quickArchiveModalOpen, setQuickArchiveModalOpen] = useState(false)
  const [quickArchiveMessage, setQuickArchiveMessage] = useState('')
  const changesPrepareTimerRef = useRef<number | null>(null)
  const visibleStatusFiles = useMemo(() => filterVisibleGitFiles(statusFiles), [statusFiles])

  const codeGraphScopedStatusFiles = useMemo(() => {
    if (!codeGraphWorkspaceRoot || !repoInfo?.isRepo) {
      return []
    }
    const scopePath = getGitPathScope(repoInfo.rootPath || activeRepoPath, codeGraphWorkspaceRoot)
    return visibleStatusFiles.filter(
      (item) => isGitStatusPathInScope(item.path, scopePath) || isGitStatusPathInScope(item.renamedFrom, scopePath)
    )
  }, [activeRepoPath, codeGraphWorkspaceRoot, repoInfo?.isRepo, repoInfo?.rootPath, visibleStatusFiles])

  const showCodeGraphImpactEntry = Boolean(codeGraphImpactAvailable && codeGraphScopedStatusFiles.length > 0)

  const hasRemote = Boolean(repoInfo?.remotes?.length)
  const archiveSyncLabel = repoInfo ? getArchiveSyncLabel(t, repoInfo.ahead, repoInfo.behind) : null

  useEffect(() => {
    const nextDrafts: Record<string, string> = {}
    for (const remote of repoInfo?.remotes ?? []) {
      nextDrafts[remote.name] = remote.fetchUrl || remote.pushUrl || ''
    }
    setRemoteDrafts(nextDrafts)
  }, [repoInfo?.remotes])

  const loadRepoData = useCallback(async () => {
    if (!activeRepoPath) {
      setRepoInfo(null)
      setStatusFiles([])
      setBranches([])
      setGraphEntries([])
      return
    }

    setLoading(true)
    try {
      let nextRepoInfo = await window.api.git.getRepoInfo(activeRepoPath)
      if (!nextRepoInfo.isRepo && ensureRepository) {
        try {
          await ensureRepository(activeRepoPath)
          nextRepoInfo = await window.api.git.getRepoInfo(activeRepoPath)
        } catch (error) {
          setRepoInfo(nextRepoInfo)
          throw error
        }
      }

      const [nextStatusFiles, nextBranches, nextGraph] = nextRepoInfo.isRepo
        ? await Promise.all([
            getMeaningfulGitStatusFiles(activeRepoPath),
            window.api.git.listBranches(activeRepoPath),
            window.api.git.graphLog(activeRepoPath, 200)
          ])
        : [[], [], []]

      setRepoInfo(nextRepoInfo)
      setStatusFiles(nextStatusFiles)
      setBranches(nextBranches)
      setGraphEntries(nextGraph)
    } catch (error) {
      window.toast?.error?.(toErrorMessage(error))
    } finally {
      setLoading(false)
    }
  }, [activeRepoPath, ensureRepository])

  useEffect(() => {
    loadRepoData()
  }, [loadRepoData])

  useEffect(
    () => () => {
      if (changesPrepareTimerRef.current !== null) {
        window.clearTimeout(changesPrepareTimerRef.current)
      }
    },
    []
  )

  const restoreProjectDataFromCurrentBackup = useCallback(
    async (changedPaths?: string[]) => {
      if (!activeRepoPath) {
        return
      }
      if (changedPaths && !changedPaths.some((path) => isProjectBackupGitPath(path))) {
        return
      }

      dispatchProjectDataRestoreEvent({ phase: 'started', dataPath: activeRepoPath })
      const result = await restoreProjectDataFromBackupFile(activeRepoPath)
      dispatchProjectDataRestoreEvent({
        phase: 'completed',
        projectId: result.projectId,
        dataPath: activeRepoPath
      })
    },
    [activeRepoPath]
  )

  const handleProjectFilesRestored = useCallback(
    async (paths: string[]) => {
      await restoreProjectDataFromCurrentBackup(paths)
      await loadRepoData()
    },
    [loadRepoData, restoreProjectDataFromCurrentBackup]
  )

  const showHistoryTab = useCallback(() => {
    if (changesPrepareTimerRef.current !== null) {
      window.clearTimeout(changesPrepareTimerRef.current)
      changesPrepareTimerRef.current = null
    }
    setChangesPreparing(false)
    setActiveTab('history')
  }, [])

  const showChangesTab = useCallback(() => {
    if (activeTab === 'changes') {
      return
    }
    if (changesPrepareTimerRef.current !== null) {
      window.clearTimeout(changesPrepareTimerRef.current)
    }
    setActiveTab('changes')
    setChangesPreparing(true)
    changesPrepareTimerRef.current = window.setTimeout(() => {
      changesPrepareTimerRef.current = null
      setChangesPreparing(false)
    }, 120)
  }, [activeTab])

  const handleResetCommit = useCallback(
    (oid: string, isHead: boolean) => {
      if (!activeRepoPath || !oid) return
      Modal.confirm({
        title: isHead ? t('git.resetHead.title', '放弃当前所有更改？') : t('git.reset.title', '回到此版本？'),
        okText: isHead ? t('git.resetHead.ok', '放弃更改') : t('git.reset.ok', '回到此版本'),
        okType: 'danger',
        cancelText: t('common.cancel', '取消'),
        content: isHead
          ? t('git.resetHead.content', '将丢弃当前工作区所有未提交更改，并恢复到当前版本。此操作不可撤销，继续？')
          : t(
              'git.reset.content',
              '将回到所选版本，所选版本之后的提交会从当前分支移除；操作前会自动创建 backup/ 备份分支。继续？'
            ),
        onOk: async () => {
          setBusy(true)
          try {
            if (isHead) {
              const restoredPaths = visibleStatusFiles.map((file) => file.path)
              await window.api.git.discard(activeRepoPath, restoredPaths)
              await restoreProjectDataFromCurrentBackup(restoredPaths)
              window.toast?.success?.(t('git.resetHead.done', '已放弃当前更改'))
              await loadRepoData()
              return
            }

            const result = await window.api.git.reset(activeRepoPath, oid)
            await restoreProjectDataFromCurrentBackup()
            window.toast?.success?.(
              result?.backupBranch
                ? t('git.reset.doneBackup', {
                    defaultValue: '已回退，原状态已备份到分支 {{branch}}',
                    branch: result.backupBranch
                  })
                : t('git.reset.done', '已回退到该版本')
            )
            await loadRepoData()
          } catch (error) {
            window.toast?.error?.(toErrorMessage(error))
          } finally {
            setBusy(false)
          }
        }
      })
    },
    [activeRepoPath, loadRepoData, restoreProjectDataFromCurrentBackup, t, visibleStatusFiles]
  )

  const handleOpenQuickArchive = useCallback(() => {
    if (visibleStatusFiles.length === 0) {
      window.toast?.warning?.(t('git.no_changes', '没有变更'))
      return
    }
    setQuickArchiveMessage('')
    setQuickArchiveModalOpen(true)
  }, [t, visibleStatusFiles.length])

  const handleSubmitQuickArchive = useCallback(async () => {
    if (!activeRepoPath) return
    setBusy(true)
    try {
      if (!repoInfo?.isRepo) {
        await window.api.git.init(activeRepoPath)
      }
      await window.api.git.addAll(activeRepoPath)
      const message = quickArchiveMessage.trim() || buildDefaultArchiveMessage()
      await window.api.git.commit(activeRepoPath, message)
      setQuickArchiveModalOpen(false)
      setQuickArchiveMessage('')
      window.toast?.success?.(t('git.quickArchiveDone', '已存档为一个新版本'))
      await loadRepoData()
    } catch (error) {
      window.toast?.error?.(toErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }, [activeRepoPath, loadRepoData, quickArchiveMessage, repoInfo?.isRepo, t])

  const handleViewChangesFromQuickArchive = useCallback(() => {
    setQuickArchiveModalOpen(false)
    showChangesTab()
  }, [showChangesTab])

  const runAction = useCallback(
    async (action: () => Promise<unknown>, successText?: string) => {
      setBusy(true)
      try {
        const result = await action()
        if (typeof result === 'string' && result.trim()) {
          setLastCommandOutput(result.trim())
        }
        if (successText) {
          window.toast?.success?.(successText)
        }
        await loadRepoData()
      } catch (error) {
        window.toast?.error?.(toErrorMessage(error))
      } finally {
        setBusy(false)
      }
    },
    [loadRepoData]
  )

  const handleInitRepo = useCallback(async () => {
    if (!activeRepoPath) return
    await runAction(
      () => (ensureRepository ? ensureRepository(activeRepoPath) : window.api.git.init(activeRepoPath)),
      t('git.init_success', '存档已开启')
    )
  }, [activeRepoPath, ensureRepository, runAction, t])

  const handleKeepFile = useCallback(
    async (path: string) => {
      if (!activeRepoPath) return
      await runAction(() => window.api.git.stage(activeRepoPath, [path]))
    },
    [activeRepoPath, runAction]
  )

  const runDiscardFiles = useCallback(
    async (paths: string[]) => {
      if (!activeRepoPath || paths.length === 0) return
      await runAction(async () => {
        await window.api.git.discard(activeRepoPath, paths)
        await restoreProjectDataFromCurrentBackup(paths)
      })
    },
    [activeRepoPath, restoreProjectDataFromCurrentBackup, runAction]
  )

  const confirmDiscardFiles = useCallback(
    (paths: string[]) => {
      if (!activeRepoPath || paths.length === 0) return
      if (localStorage.getItem(DISCARD_CONFIRM_STORAGE_KEY) === '1') {
        void runDiscardFiles(paths)
        return
      }

      let skipNextTime = false
      Modal.confirm({
        title:
          paths.length > 1
            ? t('git.rollbackAllConfirmTitle', '回退全部更改？')
            : t('git.rollbackConfirmTitle', '回退此文件？'),
        content: (
          <ConfirmContent>
            <div>
              {paths.length > 1
                ? t('git.rollbackAllConfirmContent', {
                    defaultValue: '将回退当前列表中的 {{count}} 个文件，未提交内容会被丢弃。继续？',
                    count: paths.length
                  })
                : t('git.rollbackConfirmContent', {
                    defaultValue: '将回退「{{path}}」的未提交内容。此操作不可撤销，继续？',
                    path: paths[0]
                  })}
            </div>
            <Checkbox onChange={(event) => (skipNextTime = event.target.checked)}>
              {t('git.doNotAskRollbackAgain', '不再提醒')}
            </Checkbox>
          </ConfirmContent>
        ),
        okText: t('git.rollback', '回退'),
        okButtonProps: { danger: true },
        cancelText: t('common.cancel', '取消'),
        onOk: async () => {
          if (skipNextTime) {
            localStorage.setItem(DISCARD_CONFIRM_STORAGE_KEY, '1')
          }
          await runDiscardFiles(paths)
        }
      })
    },
    [activeRepoPath, runDiscardFiles, t]
  )

  const handleCommit = useCallback(async () => {
    if (!activeRepoPath) return
    const message = commitMessage.trim()
    if (!message) {
      window.toast?.warning?.(t('git.commit_message_required', '请填写存档说明'))
      return
    }
    const filesToKeep = visibleStatusFiles.map((item) => item.path)
    if (filesToKeep.length === 0) {
      window.toast?.warning?.(t('git.no_changes', '没有变更'))
      return
    }

    await runAction(
      async () => {
        await window.api.git.stage(activeRepoPath, filesToKeep)
        return window.api.git.commit(activeRepoPath, message)
      },
      t('git.commit_success', '存档已保存')
    )
    setCommitMessage('')
  }, [activeRepoPath, commitMessage, runAction, t, visibleStatusFiles])

  const handleCheckoutBranch = useCallback(
    async (branchName: string) => {
      if (!activeRepoPath) return
      await runAction(
        () => window.api.git.checkout(activeRepoPath, branchName),
        t('git.checkout_success', 'Switched branch')
      )
    },
    [activeRepoPath, runAction, t]
  )

  const handleCreateBranch = useCallback(async () => {
    if (!activeRepoPath) return
    const nextBranchName = newBranchName.trim()
    if (!nextBranchName) {
      window.toast?.warning?.(t('git.branch_name_required', 'Branch name is required'))
      return
    }

    await runAction(
      () => window.api.git.createBranch(activeRepoPath, nextBranchName),
      t('git.branch_created', 'Branch created')
    )
    setNewBranchName('')
    setNewBranchModalOpen(false)
  }, [activeRepoPath, newBranchName, runAction, t])

  const handleFetch = useCallback(async () => {
    if (!activeRepoPath) return
    await runAction(() => window.api.git.fetch(activeRepoPath), t('git.fetch_success', 'Fetch completed'))
  }, [activeRepoPath, runAction, t])

  const handlePull = useCallback(async () => {
    if (!activeRepoPath) return
    await runAction(() => window.api.git.pull(activeRepoPath), t('git.pull_success', 'Pull completed'))
  }, [activeRepoPath, runAction, t])

  const handlePush = useCallback(async () => {
    if (!activeRepoPath) return

    if (!repoInfo?.upstream && repoInfo?.currentBranch && repoInfo.remotes.length > 0) {
      await runAction(
        () => window.api.git.push(activeRepoPath, repoInfo.remotes[0].name, repoInfo.currentBranch || '', true),
        t('git.push_success', 'Push completed and upstream configured')
      )
      return
    }

    await runAction(() => window.api.git.push(activeRepoPath), t('git.push_success', 'Push completed'))
  }, [activeRepoPath, repoInfo, runAction, t])

  const handleAddRemote = useCallback(async () => {
    if (!activeRepoPath) return

    const name = newRemoteName.trim()
    const url = newRemoteUrl.trim()

    if (!name) {
      window.toast?.warning?.(t('git.remote_name_required', 'Remote name is required'))
      return
    }
    if (!url) {
      window.toast?.warning?.(t('git.remote_url_required', 'Remote URL is required'))
      return
    }

    await runAction(() => window.api.git.addRemote(activeRepoPath, name, url), t('git.remote_added', 'Remote added'))
    setNewRemoteName('origin')
    setNewRemoteUrl('')
  }, [activeRepoPath, newRemoteName, newRemoteUrl, runAction, t])

  const handleUpdateRemote = useCallback(
    async (name: string) => {
      if (!activeRepoPath) return

      const url = (remoteDrafts[name] ?? '').trim()
      if (!url) {
        window.toast?.warning?.(t('git.remote_url_required', 'Remote URL is required'))
        return
      }

      await runAction(
        () => window.api.git.setRemoteUrl(activeRepoPath, name, url),
        t('git.remote_updated', 'Remote updated')
      )
    },
    [activeRepoPath, remoteDrafts, runAction, t]
  )

  const handleRemoveRemote = useCallback(
    (name: string) => {
      if (!activeRepoPath) return

      Modal.confirm({
        title: t('git.remove_remote_confirm_title', 'Remove this remote?'),
        content: t('git.remove_remote_confirm_content', 'You can add it back later with the same URL.'),
        okButtonProps: { danger: true },
        onOk: async () => {
          await runAction(
            () => window.api.git.removeRemote(activeRepoPath, name),
            t('git.remote_removed', 'Remote removed')
          )
        }
      })
    },
    [activeRepoPath, runAction, t]
  )

  const handleShowWorkingFileDiff = useCallback(
    (file: GitFileTreeEntry) => {
      if (!activeRepoPath || !file.path) return
      openWorkingFileDiff({
        repoRoot: activeRepoPath,
        relPath: file.path,
        absolutePath: joinRepoPath(activeRepoPath, file.path),
        untracked: Boolean(file.untracked),
        onChanged: () => void loadRepoData()
      })
    },
    [activeRepoPath, loadRepoData]
  )

  const manualCommitActions = useMemo<GitFileTreeAction[]>(
    () => [
      {
        key: 'view',
        label: t('git.fileMenu.showDiff', '显示差异'),
        tooltip: t('git.viewDiffTooltip', '查看这个文件的差异'),
        icon: <Eye size={13} />,
        onClick: (file) => {
          handleShowWorkingFileDiff(file)
        }
      },
      {
        key: 'keep',
        label: t('git.keep', '保留'),
        tooltip: t('git.keepTooltip', '保留这个文件的当前修改，提交时会写入版本'),
        icon: <CheckCircle size={13} />,
        disabled: (file) => Boolean(file.staged),
        onClick: (file) => {
          void handleKeepFile(file.path)
        }
      },
      {
        key: 'rollback',
        label: t('git.rollback', '回退'),
        tooltip: t('git.rollbackTooltip', '放弃这个文件的当前修改，恢复到上次保留的版本'),
        icon: <Trash size={13} />,
        danger: true,
        onClick: (file) => {
          confirmDiscardFiles([file.path])
        }
      }
    ],
    [confirmDiscardFiles, handleKeepFile, handleShowWorkingFileDiff, t]
  )

  if (!activeRepoPath) {
    return (
      <Container>
        <HeaderBar>
          <Space>
            <Archive size={18} />
            <span>{t('git.title', '存档')}</span>
          </Space>
        </HeaderBar>
        <CenterArea>
          <Empty description={t('git.no_repo_selected', '未选择存档位置')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </CenterArea>
      </Container>
    )
  }

  return (
    <Container>
      <HeaderBar>
        <RepoPath title={activeRepoPath}>{activeRepoPath}</RepoPath>
        <Space>
          <Button icon={<ArrowClockwise size={14} />} onClick={loadRepoData} loading={loading} disabled={busy}>
            {t('common.refresh', 'Refresh')}
          </Button>
        </Space>
      </HeaderBar>

      {loading && (
        <CenterArea>
          <Spin />
        </CenterArea>
      )}

      {!loading && repoInfo && !repoInfo.isRepo && (
        <CenterArea>
          <Empty description={t('git.not_repo', '该文件夹还没有开启存档')} image={Empty.PRESENTED_IMAGE_SIMPLE}>
            <Button type="primary" onClick={handleInitRepo} loading={busy}>
              {t('git.init_repository', '开启存档')}
            </Button>
          </Empty>
        </CenterArea>
      )}

      {!loading && repoInfo?.isRepo && (
        <>
          {/* 分支/远程等 git 专业操作只在"保存存档"里展示；版本树面向普通用户，保持追光式极简 */}
          {activeTab === 'changes' && (
            <ToolbarRow>
              <Space wrap>
                <GitBranch size={16} />
                <Select
                  value={repoInfo.currentBranch || undefined}
                  onChange={handleCheckoutBranch}
                  options={branches.map((branch) => ({
                    value: branch.name,
                    label: branch.name
                  }))}
                  style={{ minWidth: 180 }}
                  size="small"
                  placeholder={t('git.branch', 'Branch')}
                />
                <Button
                  size="small"
                  icon={<Plus size={12} />}
                  onClick={() => setNewBranchModalOpen(true)}
                  disabled={busy}>
                  {t('git.new_branch', 'New Branch')}
                </Button>
                <Tag color="processing">{repoInfo.currentBranch || t('git.detached_head', 'Detached HEAD')}</Tag>
                {repoInfo.upstream && <Tag color="default">{repoInfo.upstream}</Tag>}
                {archiveSyncLabel && <Tag color="blue">{archiveSyncLabel}</Tag>}
                {!hasRemote && <Tag color="warning">{t('git.no_remote', 'No remote configured')}</Tag>}
              </Space>
              <Space>
                <Button size="small" onClick={() => setRemoteModalOpen(true)} disabled={busy}>
                  {t('git.manage_remotes', 'Remotes')}
                </Button>
                <Tooltip title={t('git.fetch', 'Fetch')}>
                  <Button size="small" icon={<ArrowClockwise size={14} />} onClick={handleFetch} loading={busy} />
                </Tooltip>
                <Tooltip title={t('git.pull', 'Pull')}>
                  <Button size="small" icon={<DownloadSimple size={14} />} onClick={handlePull} loading={busy} />
                </Tooltip>
                <Tooltip title={t('git.push', 'Push')}>
                  <Button size="small" icon={<UploadSimple size={14} />} onClick={handlePush} loading={busy} />
                </Tooltip>
              </Space>
            </ToolbarRow>
          )}

          {!!lastCommandOutput && (
            <OutputPanel>
              <Typography.Text type="secondary">{lastCommandOutput}</Typography.Text>
            </OutputPanel>
          )}

          <Body>
            {activeTab === 'history' ? (
              <HistoryPanel data-tour="git-version-tree">
                <TabHeader data-tour="git-tab-header">
                  <TabButton $active onClick={() => setActiveTab('history')}>
                    {t('git.versionTree', '版本树')}
                  </TabButton>
                  <TabButton $active={false} onClick={showChangesTab}>
                    {t('git.changesPro', '保存存档')}
                  </TabButton>
                </TabHeader>
                <GitVersionTree
                  repoPath={repoInfo?.rootPath || activeRepoPath}
                  entries={graphEntries}
                  busy={busy}
                  currentBranch={repoInfo.currentBranch}
                  dirtyCount={visibleStatusFiles.length}
                  onReset={handleResetCommit}
                  onQuickArchive={handleOpenQuickArchive}
                  onFilesRestored={handleProjectFilesRestored}
                />
              </HistoryPanel>
            ) : (
              <LeftPanel>
                <TabHeader>
                  <TabButton $active={false} onClick={showHistoryTab}>
                    {t('git.versionTree', '版本树')}
                  </TabButton>
                  <TabButton $active={activeTab === 'changes'} onClick={showChangesTab}>
                    {t('git.changesPro', '保存存档')}
                  </TabButton>
                </TabHeader>

                {changesPreparing ? (
                  <PreparingPanel>
                    <Spin />
                    <Typography.Text type="secondary">
                      {t('git.preparingFileTree', '正在准备文件树...')}
                    </Typography.Text>
                  </PreparingPanel>
                ) : (
                  <>
                    {showCodeGraphImpactEntry ? (
                      <GraphImpactEntry>
                        <GraphImpactText>
                          <Graph size={14} />
                          <span>
                            一秒编程 codes 中有 {codeGraphScopedStatusFiles.length} 个改动，可在代码地图查看上下游影响。
                          </span>
                        </GraphImpactText>
                        <Button
                          size="small"
                          type="primary"
                          icon={<Graph size={13} />}
                          loading={codeGraphImpactLoading}
                          onClick={onOpenCodeGraphImpact}>
                          代码地图影响
                        </Button>
                      </GraphImpactEntry>
                    ) : null}

                    <ListWrap>
                      <GitFileTree
                        files={visibleStatusFiles}
                        showStats={false}
                        showStageState
                        actions={manualCommitActions}
                      />
                    </ListWrap>

                    <CommitBox>
                      <CommitActions>
                        <Tooltip title={t('git.rollbackAllTooltip', '回退当前列表里的所有更改')}>
                          <Button
                            size="small"
                            danger
                            icon={<Trash size={13} />}
                            onClick={() => confirmDiscardFiles(visibleStatusFiles.map((item) => item.path))}
                            disabled={visibleStatusFiles.length === 0 || busy}>
                            {t('git.rollbackAll', '全部回退')}
                          </Button>
                        </Tooltip>
                      </CommitActions>
                      <Input.TextArea
                        rows={3}
                        placeholder={t('git.commit_message', '存档说明')}
                        value={commitMessage}
                        onChange={(event) => setCommitMessage(event.target.value)}
                        disabled={busy}
                      />
                      <Tooltip
                        title={t('git.keepAndCommitTooltip', '保留当前列表中未回退的全部更改，并创建一个新版本')}>
                        <Button type="primary" onClick={handleCommit} loading={busy}>
                          {t('git.keepAndCommit', '保留并提交')}
                        </Button>
                      </Tooltip>
                    </CommitBox>
                  </>
                )}
              </LeftPanel>
            )}
          </Body>
        </>
      )}

      <Modal
        title={t('git.quickArchiveDialog.title', '保存这次存档')}
        open={quickArchiveModalOpen}
        okText={t('git.quickArchiveDialog.save', '保存存档')}
        cancelText={t('common.cancel', '取消')}
        confirmLoading={busy}
        onOk={handleSubmitQuickArchive}
        onCancel={() => setQuickArchiveModalOpen(false)}
        footer={(_, { OkBtn, CancelBtn }) => (
          <QuickArchiveFooter>
            <Button onClick={handleViewChangesFromQuickArchive}>
              {t('git.quickArchiveDialog.viewChanges', '查看变更')}
            </Button>
            <FooterSpacer />
            <CancelBtn />
            <OkBtn />
          </QuickArchiveFooter>
        )}>
        <QuickArchiveDialogContent>
          <Typography.Text type="secondary">
            {t('git.quickArchiveDialog.desc', {
              defaultValue: '当前有 {{count}} 项更改。可以写一句存档说明，或先查看具体变更。',
              count: visibleStatusFiles.length
            })}
          </Typography.Text>
          <Input.TextArea
            autoFocus
            rows={3}
            value={quickArchiveMessage}
            onChange={(event) => setQuickArchiveMessage(event.target.value)}
            placeholder={t('git.quickArchiveDialog.placeholder', '例如：扩充小目标 SSM 方向节点')}
            disabled={busy}
          />
        </QuickArchiveDialogContent>
      </Modal>

      <Modal
        title={t('git.manage_remotes', 'Remotes')}
        open={remoteModalOpen}
        footer={null}
        onCancel={() => {
          setRemoteModalOpen(false)
          setNewRemoteName('origin')
          setNewRemoteUrl('')
        }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Typography.Text strong>{t('git.remotes', 'Configured remotes')}</Typography.Text>
          {repoInfo?.remotes?.length ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {repoInfo.remotes.map((remote) => (
                <div key={remote.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    {remote.name}
                  </Tag>
                  <Input
                    value={remoteDrafts[remote.name] ?? ''}
                    onChange={(event) =>
                      setRemoteDrafts((prev) => ({
                        ...prev,
                        [remote.name]: event.target.value
                      }))
                    }
                    placeholder={t('git.remote_url', 'Remote URL')}
                  />
                  <Button size="small" onClick={() => handleUpdateRemote(remote.name)} disabled={busy}>
                    {t('git.update_remote', 'Update')}
                  </Button>
                  <Button size="small" danger onClick={() => handleRemoveRemote(remote.name)} disabled={busy}>
                    {t('git.remove_remote', 'Remove')}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <Empty description={t('git.no_remotes', 'No remotes')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
          )}

          <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 12 }}>
            <Typography.Text strong>{t('git.add_remote', 'Add remote')}</Typography.Text>
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Input
                value={newRemoteName}
                onChange={(event) => setNewRemoteName(event.target.value)}
                placeholder={t('git.remote_name', 'Remote name')}
              />
              <Input
                value={newRemoteUrl}
                onChange={(event) => setNewRemoteUrl(event.target.value)}
                placeholder={t('git.remote_url', 'Remote URL')}
              />
              <Space>
                <Button type="primary" onClick={handleAddRemote} loading={busy}>
                  {t('git.add_remote', 'Add remote')}
                </Button>
                <Button
                  onClick={() => {
                    setNewRemoteName('origin')
                    setNewRemoteUrl('')
                  }}
                  disabled={busy}>
                  {t('git.remote_form_reset', 'Reset')}
                </Button>
              </Space>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        title={t('git.new_branch', 'New Branch')}
        open={newBranchModalOpen}
        onOk={handleCreateBranch}
        onCancel={() => {
          setNewBranchModalOpen(false)
          setNewBranchName('')
        }}
        okButtonProps={{ loading: busy }}>
        <Input
          placeholder={t('git.new_branch_placeholder', 'feature/my-branch')}
          value={newBranchName}
          onChange={(event) => setNewBranchName(event.target.value)}
          onPressEnter={handleCreateBranch}
        />
      </Modal>
    </Container>
  )
}

const Container = styled.div`
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--color-background);
`

const HeaderBar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--color-border);
`

const RepoPath = styled.div`
  min-width: 0;
  font-family: var(--code-font-family, monospace);
  font-size: 12px;
  color: var(--color-text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--color-list-item);
`

const CenterArea = styled.div`
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
`

const ToolbarRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border);
`

const OutputPanel = styled.div`
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-background-mute);
  font-size: 12px;
`

const Body = styled.div`
  flex: 1;
  display: flex;
  min-height: 0;
`

const LeftPanel = styled.div`
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
`

const TabHeader = styled.div`
  display: flex;
  border-bottom: 1px solid var(--color-border);
`

const TabButton = styled.button<{ $active: boolean }>`
  flex: 1;
  border: none;
  border-bottom: 2px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
  background: transparent;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  padding: 10px;
  cursor: pointer;
  font-size: 13px;
  font-weight: ${({ $active }) => ($active ? 600 : 400)};
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background 0.15s ease;

  &:hover {
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 5%, transparent);
  }
`

const ListWrap = styled.div`
  flex: 1;
  min-height: 0;
  overflow: hidden;
`

const PreparingPanel = styled.div`
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: var(--color-background);
`

const GraphImpactEntry = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-primary-bg) 34%, var(--color-background));
`

const GraphImpactText = styled.div`
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-2);
  font-size: 12px;

  span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`

const CommitBox = styled.div`
  padding: 10px;
  border-top: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
`

const CommitActions = styled.div`
  display: flex;
  gap: 8px;
`

const HistoryPanel = styled.div`
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
`

const ConfirmContent = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const QuickArchiveDialogContent = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
`

const QuickArchiveFooter = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
`

const FooterSpacer = styled.span`
  flex: 1;
`

export default GitWorkbench
