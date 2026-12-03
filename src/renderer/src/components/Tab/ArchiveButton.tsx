/**
 * The "存档" (archive) button of an open project: its colour says whether the project folder has
 * changes that are not archived yet (checked every 5 s and when the window regains focus); it
 * toggles the Git panel drawer.
 */
import { loggerService } from '@logger'
import { Archive, CheckCircle } from '@phosphor-icons/react'
import { getMeaningfulGitStatusFiles } from '@renderer/services/ProjectGitArchiveService'
import { Tooltip } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ArchiveEntry, ArchiveState, type ArchiveStatus } from './styles'

const log = loggerService.withContext('TabContainer')
const POLL_MS = 5000

type ArchiveInfo = { status: ArchiveStatus; changes: number }
const UNKNOWN: ArchiveInfo = { status: 'unknown', changes: 0 }

/** Whether the project folder is a repository with unarchived changes; `refresh` re-reads it. */
export function useArchiveState(projectId: string | undefined, folder: string | undefined) {
  const [state, setState] = useState<ArchiveInfo>(UNKNOWN)

  const refresh = useCallback(async () => {
    const path = folder?.trim()
    if (!path) return setState(UNKNOWN)
    try {
      const repo = await window.api.git.getRepoInfo(path)
      if (!repo?.isRepo) return setState(UNKNOWN)
      const changes = (await getMeaningfulGitStatusFiles(repo.rootPath || path)).length
      setState({ status: changes > 0 ? 'dirty' : 'clean', changes })
    } catch (error) {
      log.warn('Failed to refresh archive entry status', error as Error, { projectId, projectDataPath: path })
      setState(UNKNOWN)
    }
  }, [folder, projectId])

  useEffect(() => {
    if (!folder) return setState(UNKNOWN)
    let live = true
    const poll = () => {
      if (live) void refresh()
    }
    poll()
    const timer = window.setInterval(poll, POLL_MS)
    window.addEventListener('focus', poll)
    return () => {
      live = false
      window.clearInterval(timer)
      window.removeEventListener('focus', poll)
    }
  }, [folder, refresh])

  return { ...state, refresh }
}

interface Props extends ArchiveInfo {
  drawerOpen: boolean
  onToggle: () => void
}

export default function ArchiveButton({ status, changes, drawerOpen, onToggle }: Props) {
  const { t } = useTranslation()
  const hint = {
    dirty: t('git.openPanelDirtyTooltip', {
      defaultValue: '{{count}} 项更改未存档，点击保存为一个可回滚版本',
      count: changes
    }),
    clean: t('git.allArchived', '所有更改已存档'),
    unknown: t('git.openPanelTooltip', '保存当前项目为新版本，查看历史，并可随时回滚')
  }[status]

  return (
    <Tooltip title={hint}>
      <ArchiveEntry
        data-tour="project-archive-btn"
        $open={drawerOpen}
        $status={status}
        aria-label={t('git.openPanel', '存档历史 / 分支 / 保存')}
        onClick={onToggle}>
        <Archive size={15} weight="bold" />
        <span>{t('git.title', '存档')}</span>
        <ArchiveState $status={status}>{status === 'clean' && <CheckCircle size={13} weight="fill" />}</ArchiveState>
      </ArchiveEntry>
    </Tooltip>
  )
}
