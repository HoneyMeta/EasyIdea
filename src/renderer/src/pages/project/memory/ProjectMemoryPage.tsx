import { ArrowsClockwise, ArrowSquareOut, Brain } from '@phosphor-icons/react'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import { db } from '@renderer/databases'
import { useProject } from '@renderer/hooks/useProjects'
import { ProjectService } from '@renderer/services/ProjectService'
import {
  DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG,
  normalizeOpenCodeMemoryProjectConfig,
  type OpenCodeMemoryHealth,
  type OpenCodeMemoryProjectConfig
} from '@shared/openCodeMemory'
import { Alert, Button, Space, Switch, Tag, Tooltip } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import OpenCodeMemoryManager from './OpenCodeMemoryManager'

const ProjectMemoryPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { project } = useProject(id)
  const liveProject = useLiveQuery(() => (id ? db.projects.get(id) : undefined), [id])
  const [health, setHealth] = useState<OpenCodeMemoryHealth | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0)

  const memoryConfig = useMemo(
    () => normalizeOpenCodeMemoryProjectConfig(liveProject?.memoryConfig || project?.memoryConfig),
    [liveProject?.memoryConfig, project?.memoryConfig]
  )

  const saveConfig = useCallback(
    async (patch: Partial<OpenCodeMemoryProjectConfig>) => {
      if (!id) {
        return
      }
      const enablingMemory = patch.memoryEnabled === true && !memoryConfig.memoryEnabled
      const next = normalizeOpenCodeMemoryProjectConfig({
        ...memoryConfig,
        ...patch,
        ...(enablingMemory ? { injectProjectMemoryEnabled: true, injectProjectMemoryUserDisabled: false } : {}),
        ...(patch.injectProjectMemoryEnabled === true ? { injectProjectMemoryUserDisabled: false } : {}),
        ...(patch.injectProjectMemoryEnabled === false ? { injectProjectMemoryUserDisabled: true } : {})
      })
      await ProjectService.update(id, { memoryConfig: next })
      await window.api.openCodeMemory.updateProjectConfig(next).catch(() => undefined)
    },
    [id, memoryConfig]
  )

  const refreshHealth = useCallback(async () => {
    const result = await window.api.openCodeMemory.health({
      cwd: project?.dataPath,
      projectConfig: memoryConfig
    })
    if (result.success) {
      setHealth(result.data)
    }
  }, [memoryConfig, project?.dataPath])

  useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    try {
      await refreshHealth()
      setMemoryRefreshKey((current) => current + 1)
    } finally {
      setRefreshing(false)
    }
  }, [refreshHealth])

  const enabled = memoryConfig.memoryEnabled
  const memoryCostTip = t(
    'opencodeMemory.common.enableCostTip',
    '记忆过多时会增加token消耗和干扰AI判断，建议仅开启必要的记忆。'
  )

  return (
    <PageShell>
      <Header>
        <TitleBlock>
          <TitleIcon>
            <Brain size={22} weight="fill" />
          </TitleIcon>
          <div>
            <Kicker>{t('opencodeMemory.project.kicker', 'EasyIdea 记忆')}</Kicker>
            <Title>{t('opencodeMemory.project.title', '项目记忆')}</Title>
            <Subtitle>{project?.name || t('opencodeMemory.project.unknownProject', '当前项目')}</Subtitle>
          </div>
        </TitleBlock>
        <Space>
          <Button icon={<ArrowsClockwise size={16} />} loading={refreshing} onClick={() => void refreshAll()}>
            {t('common.refresh', '刷新')}
          </Button>
          <Button icon={<ArrowSquareOut size={16} />} onClick={() => navigate('/settings/memory')}>
            {t('opencodeMemory.project.globalEntry', '全局记忆')}
          </Button>
        </Space>
      </Header>

      <ControlPanel>
        <ControlRow>
          <ControlText>
            <ControlTitle>{t('opencodeMemory.project.enable', '开启项目记忆')}</ControlTitle>
            <ControlDescription>
              {t(
                'opencodeMemory.project.enableDescription',
                '仅控制当前项目的项目级记忆读写。记忆过多时会增加token消耗和干扰AI判断，建议仅开启必要的记忆。'
              )}
            </ControlDescription>
          </ControlText>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch checked={enabled} onChange={(checked) => saveConfig({ memoryEnabled: checked })} />
            </SwitchTooltipTarget>
          </Tooltip>
        </ControlRow>
        <ControlDivider />
        <ControlRow>
          <ControlText>
            <ControlTitle>{t('opencodeMemory.project.autoCapture', '自动捕获项目记忆')}</ControlTitle>
            <ControlDescription>
              {t('opencodeMemory.project.autoCaptureDescription', '会话空闲后自动提炼可复用的项目知识。')}
            </ControlDescription>
          </ControlText>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch
                checked={memoryConfig.autoCaptureEnabled}
                disabled={!enabled}
                onChange={(checked) => saveConfig({ autoCaptureEnabled: checked })}
              />
            </SwitchTooltipTarget>
          </Tooltip>
        </ControlRow>
        <ControlDivider />
        <ControlRow>
          <ControlText>
            <ControlTitle>{t('opencodeMemory.project.inject', '注入项目记忆')}</ControlTitle>
            <ControlDescription>
              {t('opencodeMemory.project.injectDescription', '新会话开始时检索并注入当前项目相关记忆。')}
            </ControlDescription>
          </ControlText>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch
                checked={memoryConfig.injectProjectMemoryEnabled}
                disabled={!enabled}
                onChange={(checked) => saveConfig({ injectProjectMemoryEnabled: checked })}
              />
            </SwitchTooltipTarget>
          </Tooltip>
        </ControlRow>
      </ControlPanel>

      {health?.errors?.length ? (
        <Alert
          type="warning"
          showIcon
          message={t('opencodeMemory.health.warning', '记忆运行环境异常')}
          description={health.errors.join('\n')}
        />
      ) : (
        <StatusLine>
          <Tag color={health?.available ? 'green' : 'default'}>
            {health?.available
              ? t('opencodeMemory.health.ready', '运行环境就绪')
              : t('opencodeMemory.health.unchecked', '等待检查')}
          </Tag>
          <PathText>{health?.storagePath || ''}</PathText>
        </StatusLine>
      )}

      {enabled ? (
        <OpenCodeMemoryManager
          scope="project"
          projectPath={project?.dataPath}
          projectName={project?.name}
          refreshKey={memoryRefreshKey}
          showScopeTag={false}
        />
      ) : (
        <EmptyState>
          <EmptyStateIllustration name="memory" height={120} />
          <EmptyTitle>{t('opencodeMemory.project.disabledTitle', '项目记忆未开启')}</EmptyTitle>
          <EmptyDescription>
            {t('opencodeMemory.project.disabledDescription', '开启后，EasyIdea 会为当前项目保存并调用可复用的记忆。')}
          </EmptyDescription>
          <Button
            type="primary"
            onClick={() =>
              saveConfig({
                ...DEFAULT_OPENCODE_MEMORY_PROJECT_CONFIG,
                injectProjectMemoryEnabled: true,
                memoryEnabled: true
              })
            }>
            {t('opencodeMemory.project.enableNow', '开启项目记忆')}
          </Button>
        </EmptyState>
      )}
    </PageShell>
  )
}

const PageShell = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 18px; min-width: 0; min-height: 100%; padding: 22px;
  overflow: auto; background: var(--color-background);
`

const Header = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 16px;
`

const TitleBlock = styled.div`
  display: flex; align-items: center; gap: 12px; min-width: 0;
`

const TitleIcon = styled.div`
  display: grid; width: 42px; height: 42px; place-items: center;
  border: 1px solid color-mix(in srgb, var(--color-primary) 26%, var(--color-border)); border-radius: 8px;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 9%, var(--color-background));
`

const Kicker = styled.div`
  color: var(--color-text-3); font-size: 11px; font-weight: 700; letter-spacing: 0; text-transform: uppercase;
`

const Title = styled.h1`
  margin: 2px 0 0;
  font-size: 24px;
  line-height: 1.2;
`

const Subtitle = styled.div`
  margin-top: 4px; color: var(--color-text-2); font-size: 13px;
`

const ControlPanel = styled.div`
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background-soft);
`

const ControlRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 16px;
`

const ControlText = styled.div`
  min-width: 0;
`

const ControlTitle = styled.div`
  font-weight: 600;
`

const ControlDescription = styled.div`
  margin-top: 4px; color: var(--color-text-2); font-size: 12px;
`

const ControlDivider = styled.div`
  height: 1px; background: var(--color-border);
`

const SwitchTooltipTarget = styled.span`
  display: inline-flex;
`

const StatusLine = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const PathText = styled.code`
  overflow: hidden; color: var(--color-text-2); font-size: 12px; text-overflow: ellipsis; white-space: nowrap;
`

const EmptyState = styled.div`
  display: flex; align-items: center; flex-direction: column; gap: 10px; padding: 48px 20px;
  border: 1px dashed var(--color-border); border-radius: 8px; background: var(--color-background-soft);
  text-align: center;
`

const EmptyTitle = styled.div`
  font-size: 18px; font-weight: 700;
`

const EmptyDescription = styled.div`
  max-width: 420px; color: var(--color-text-2); font-size: 13px;
`

export default ProjectMemoryPage
