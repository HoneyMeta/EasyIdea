import { ListChecks, StopCircle, Trash } from '@phosphor-icons/react'
import { useProjects } from '@renderer/hooks/useProjects'
import {
  type BackgroundTask,
  backgroundTaskCenter,
  type BackgroundTaskStatus,
  formatBackgroundTaskElapsed,
  useBackgroundTasks
} from '@renderer/services/BackgroundTaskCenter'
import { Badge, Button, Dropdown, Empty, Tooltip } from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

import { PANEL_DROPDOWN, PanelCard, PanelHeading, PanelName, PanelSummary, TopBarIconButton } from './topBarPanel'

const STATUS_COLORS: Record<BackgroundTaskStatus, string> = {
  running: 'var(--color-primary)',
  done: '#16a34a',
  failed: '#dc2626',
  cancelled: 'var(--color-text-3)'
}

const STATUS_LABEL_KEYS: Record<BackgroundTaskStatus, string> = {
  running: 'backgroundTasks.status.running',
  done: 'backgroundTasks.status.done',
  failed: 'backgroundTasks.status.failed',
  cancelled: 'backgroundTasks.status.cancelled'
}

const MODULE_LABEL_KEYS: Record<string, string> = {
  coding: 'projects.modules.coding',
  datahub: 'projects.modules.datahub',
  git: 'projects.modules.git',
  idea: 'projects.modules.idea',
  journal_submission: 'projects.modules.journals',
  journals: 'projects.modules.journals',
  references: 'projects.modules.references',
  report: 'projects.modules.report',
  research: 'projects.modules.research',
  skills: 'projects.modules.skills',
  writing: 'projects.modules.writing'
}

/** 顶栏「后台任务」：各模块 AI 对话轮次的运行状态，可跳回会话或停止 */
const BackgroundTaskCenterButton = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const tasks = useBackgroundTasks()
  const { projects } = useProjects()
  const [panelOpen, setPanelOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const runningCount = useMemo(() => tasks.filter((task) => task.status === 'running').length, [tasks])
  const hasFinished = runningCount < tasks.length
  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects])

  useEffect(() => {
    if (!panelOpen || runningCount === 0) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [panelOpen, runningCount])

  const getModuleLabel = useCallback(
    (module: string) => {
      const key = MODULE_LABEL_KEYS[module]
      return key ? t(key) : module
    },
    [t]
  )

  const openTask = useCallback(
    (task: BackgroundTask) => {
      setPanelOpen(false)
      if (task.route) {
        navigate(task.route)
      }
      backgroundTaskCenter.requestFocus(task)
    },
    [navigate]
  )

  const content = (
    <PanelCard $column onClick={(event) => event.stopPropagation()}>
      <PanelHeading>
        <div>
          <PanelName>{t('backgroundTasks.title')}</PanelName>
          <PanelSummary>
            {runningCount > 0 ? t('backgroundTasks.runningCount', { count: runningCount }) : t('backgroundTasks.idle')}
          </PanelSummary>
        </div>
        <Tooltip title={t('backgroundTasks.clearFinished')}>
          <Button
            size="small"
            icon={<Trash size={15} />}
            disabled={!hasFinished}
            onClick={() => backgroundTaskCenter.clearFinished()}
          />
        </Tooltip>
      </PanelHeading>
      {tasks.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('backgroundTasks.empty')} />
      ) : (
        <TaskList>
          {tasks.map((task) => {
            const projectName = task.projectId ? projectNames.get(task.projectId) : undefined
            const elapsed = (task.finishedAt ?? now) - task.startedAt
            return (
              <TaskItem key={task.id} onClick={() => openTask(task)}>
                <TaskMeta>
                  <ModuleTag>{getModuleLabel(task.module)}</ModuleTag>
                  {projectName && <ProjectName title={projectName}>{projectName}</ProjectName>}
                  <StatusText $color={STATUS_COLORS[task.status]}>{t(STATUS_LABEL_KEYS[task.status])}</StatusText>
                </TaskMeta>
                <TaskTitle title={task.title}>{task.title || t('backgroundTasks.untitled')}</TaskTitle>
                {task.status === 'failed' && task.error && <TaskError title={task.error}>{task.error}</TaskError>}
                <TaskFooter>
                  <span>
                    {t('backgroundTasks.startedAt', { time: new Date(task.startedAt).toLocaleTimeString() })}
                    {' · '}
                    {t('backgroundTasks.elapsed', { duration: formatBackgroundTaskElapsed(elapsed) })}
                  </span>
                  {task.status === 'running' && backgroundTaskCenter.canCancel(task.id) && (
                    <Button
                      size="small"
                      danger
                      type="text"
                      icon={<StopCircle size={14} />}
                      onClick={(event) => {
                        event.stopPropagation()
                        backgroundTaskCenter.cancel(task.id)
                      }}>
                      {t('backgroundTasks.stop')}
                    </Button>
                  )}
                </TaskFooter>
              </TaskItem>
            )
          })}
        </TaskList>
      )}
    </PanelCard>
  )

  return (
    <Dropdown {...PANEL_DROPDOWN} open={panelOpen} onOpenChange={setPanelOpen} popupRender={() => content}>
      <Tooltip title={panelOpen ? undefined : t('backgroundTasks.title')}>
        <TopBarIconButton type="button" aria-label={t('backgroundTasks.title')}>
          <Badge count={runningCount} size="small" overflowCount={99}>
            <ListChecks size={20} weight={runningCount > 0 ? 'bold' : 'regular'} />
          </Badge>
        </TopBarIconButton>
      </Tooltip>
    </Dropdown>
  )
}

const TaskList = styled.div`
  display: flex; flex-direction: column; gap: 4px; overflow-y: auto; min-height: 0;
`

const TaskItem = styled.div`
  padding: 9px 8px; border-radius: 8px; cursor: pointer;

  &:hover { background: var(--color-list-item); }
`

const TaskMeta = styled.div`
  display: flex; align-items: center; gap: 6px; font-size: 11px; min-width: 0;
`

const ModuleTag = styled.span`
  flex-shrink: 0; padding: 0 6px; border-radius: 4px;
  background: var(--color-background-mute); color: var(--color-text-2); line-height: 18px;
`

const ProjectName = styled.span`
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-3); min-width: 0;
`

const StatusText = styled.span<{ $color: string }>`
  margin-left: auto; flex-shrink: 0; color: ${({ $color }) => $color}; font-weight: 600;
`

const TaskTitle = styled.div`
  margin-top: 5px; font-size: 13px; color: var(--color-text);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const TaskError = styled.div`
  margin-top: 3px; font-size: 12px; color: #dc2626;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const TaskFooter = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin-top: 4px; min-height: 24px; font-size: 11px; color: var(--color-text-3);
`

export default BackgroundTaskCenterButton
