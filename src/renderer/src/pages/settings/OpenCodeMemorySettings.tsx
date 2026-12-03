import { ArrowsClockwise, Export, Trash } from '@phosphor-icons/react'
import { useSettings } from '@renderer/hooks/useSettings'
import { useAppDispatch } from '@renderer/store'
import { setOpenCodeMemoryConfig } from '@renderer/store/settings'
import {
  DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG,
  normalizeOpenCodeMemoryGlobalConfig,
  type OpenCodeMemoryGlobalConfig,
  type OpenCodeMemoryHealth
} from '@shared/openCodeMemory'
import { Alert, Button, Popconfirm, Space, Switch, Tag, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import OpenCodeMemoryManager from '../project/memory/OpenCodeMemoryManager'
import {
  SettingContainer as Page,
  SettingDivider,
  SettingGroup as Group,
  SettingHelpText,
  SettingHelpTextRow as HelpRow,
  SettingRow,
  SettingRowTitle,
  SettingSubtitle,
  SettingTitle
} from '.'

function stringifyMemorySettingsLog(value: unknown) {
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(
      value,
      (_key, item) => {
        if (!item || typeof item !== 'object') {
          return item
        }
        if (seen.has(item)) {
          return '[Circular]'
        }
        seen.add(item)
        if (item instanceof Error) {
          return {
            name: item.name,
            message: item.message,
            stack: item.stack,
            ...('cause' in item ? { cause: (item as Error & { cause?: unknown }).cause } : {})
          }
        }
        return item
      },
      2
    )
  } catch (error) {
    return `Unable to stringify memory settings log: ${error instanceof Error ? error.message : String(error)}`
  }
}

function logGlobalMemorySettingsError(
  operation: string,
  context: { error: unknown; payload?: unknown; result?: unknown }
) {
  // eslint-disable-next-line no-restricted-syntax -- Support diagnostics need a copyable DevTools console payload.
  console.error(`[EasyIdea Memory] settings ${operation} failed\n${stringifyMemorySettingsLog(context)}`, context)
}

const OpenCodeMemorySettings: FC = () => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const settings = useSettings()
  const config = useMemo(
    () => normalizeOpenCodeMemoryGlobalConfig(settings.openCodeMemory || DEFAULT_OPENCODE_MEMORY_GLOBAL_CONFIG),
    [settings.openCodeMemory]
  )
  const [health, setHealth] = useState<OpenCodeMemoryHealth | null>(null)
  const [memoryRefreshKey, setMemoryRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [saving, setSaving] = useState(false)
  const memoryCostTip = t(
    'opencodeMemory.common.enableCostTip',
    '记忆过多时会增加token消耗和干扰AI判断，建议仅开启必要的记忆。'
  )

  const refreshHealth = useCallback(async () => {
    const result = await window.api.openCodeMemory.health()
    if (result.success) {
      setHealth(result.data)
    }
  }, [])

  useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  const refreshAll = useCallback(async () => {
    setRefreshing(true)
    try {
      const result = await window.api.openCodeMemory.getConfig()
      if (!result.success) {
        logGlobalMemorySettingsError('getConfig', { error: result.error, result })
        window.toast.error(result.error.message)
      } else {
        dispatch(setOpenCodeMemoryConfig(result.data))
      }
      await refreshHealth()
      setMemoryRefreshKey((current) => current + 1)
    } finally {
      setRefreshing(false)
    }
  }, [dispatch, refreshHealth])

  const saveConfig = useCallback(
    async (patch: Partial<OpenCodeMemoryGlobalConfig>) => {
      const next = normalizeOpenCodeMemoryGlobalConfig({
        ...config,
        ...patch
      })
      setSaving(true)
      try {
        const result = await window.api.openCodeMemory.updateConfig(next)
        if (!result.success) {
          logGlobalMemorySettingsError('updateConfig', { error: result.error, payload: next, result })
          window.toast.error(result.error.message)
          return
        }
        dispatch(setOpenCodeMemoryConfig(result.data))
        await refreshHealth()
      } finally {
        setSaving(false)
      }
    },
    [config, dispatch, refreshHealth]
  )

  const exportAll = useCallback(async () => {
    const result = await window.api.openCodeMemory.export({ scope: 'global' })
    if (!result.success) {
      logGlobalMemorySettingsError('export', { error: result.error, payload: { scope: 'global' }, result })
      window.toast.error(result.error.message)
      return
    }
    const content = JSON.stringify(result.data, null, 2)
    const filename = `easyidea-global-memory-${new Date().toISOString().slice(0, 10)}.json`
    const saved = await window.api.file.save(filename, content)
    if (saved) {
      window.toast.success(t('opencodeMemory.settings.exported', '已导出'))
    }
  }, [t])

  const clearAll = useCallback(async () => {
    const result = await window.api.openCodeMemory.clearAll({ scope: 'global' })
    if (!result.success) {
      logGlobalMemorySettingsError('clearAll', { error: result.error, payload: { scope: 'global' }, result })
      window.toast.error(result.error.message)
      return
    }
    window.toast.success(t('opencodeMemory.settings.cleared', '已清空'))
    setMemoryRefreshKey((current) => current + 1)
  }, [t])

  return (
    <Page>
      <SettingTitle>
        <span>{t('opencodeMemory.settings.title', '全局记忆')}</span>
        <Button icon={<ArrowsClockwise size={16} />} loading={refreshing} onClick={() => void refreshAll()}>
          {t('common.refresh', '刷新')}
        </Button>
      </SettingTitle>

      <Group>
        <SettingSubtitle>{t('opencodeMemory.settings.general', '基础设置')}</SettingSubtitle>
        <SettingRow>
          <SettingRowTitle>{t('opencodeMemory.settings.enable', '开启全局记忆')}</SettingRowTitle>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch checked={config.enabled} loading={saving} onChange={(enabled) => saveConfig({ enabled })} />
            </SwitchTooltipTarget>
          </Tooltip>
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('opencodeMemory.settings.autoLearnProfile', '自动学习用户偏好')}</SettingRowTitle>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch
                checked={config.autoLearnProfile}
                disabled={!config.enabled}
                loading={saving}
                onChange={(autoLearnProfile) => saveConfig({ autoLearnProfile })}
              />
            </SwitchTooltipTarget>
          </Tooltip>
        </SettingRow>
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('opencodeMemory.settings.autoCaptureDefault', '新项目默认自动捕获')}</SettingRowTitle>
          <Tooltip title={memoryCostTip}>
            <SwitchTooltipTarget>
              <Switch
                checked={config.autoCaptureProjectMemoryDefault}
                loading={saving}
                onChange={(autoCaptureProjectMemoryDefault) => saveConfig({ autoCaptureProjectMemoryDefault })}
              />
            </SwitchTooltipTarget>
          </Tooltip>
        </SettingRow>
        <HelpRow>
          <SettingHelpText>
            {t(
              'opencodeMemory.settings.generalHelp',
              '全局记忆会在所有项目会话中使用；项目记忆仍需在项目内单独开启。记忆过多时会增加token消耗和干扰AI判断，建议仅开启必要的记忆。'
            )}
          </SettingHelpText>
        </HelpRow>
      </Group>

      <Group>
        <SettingSubtitle>{t('opencodeMemory.settings.health', '运行状态')}</SettingSubtitle>
        {health?.errors?.length ? (
          <Alert
            type="warning"
            showIcon
            message={t('opencodeMemory.health.warning', '记忆运行环境异常')}
            description={health.errors.join('\n')}
          />
        ) : (
          <SettingRow>
            <SettingRowTitle>{t('opencodeMemory.settings.status', '状态')}</SettingRowTitle>
            <Tag color={health?.available ? 'green' : 'default'}>
              {health?.available
                ? t('opencodeMemory.health.ready', '运行环境就绪')
                : t('opencodeMemory.health.unchecked', '等待检查')}
            </Tag>
          </SettingRow>
        )}
        <SettingDivider />
        <SettingRow>
          <SettingRowTitle>{t('opencodeMemory.settings.storagePath', '存储位置')}</SettingRowTitle>
          <PathText>{health?.storagePath || config.storagePath || ''}</PathText>
        </SettingRow>
      </Group>

      <Group>
        <MemoryHeader>
          <SettingSubtitle>{t('opencodeMemory.settings.manager', '全局记忆管理')}</SettingSubtitle>
          <Space>
            <Button icon={<Export size={16} />} onClick={exportAll}>
              {t('opencodeMemory.settings.export', '导出')}
            </Button>
            <Popconfirm
              title={t('opencodeMemory.settings.clearConfirm', '确定清空全部全局记忆吗？')}
              okText={t('common.clear', '清空')}
              cancelText={t('common.cancel', '取消')}
              okButtonProps={{ danger: true }}
              onConfirm={clearAll}>
              <Button danger icon={<Trash size={16} />}>
                {t('opencodeMemory.settings.clearAll', '清空')}
              </Button>
            </Popconfirm>
          </Space>
        </MemoryHeader>
        {config.enabled ? (
          <OpenCodeMemoryManager scope="global" refreshKey={memoryRefreshKey} showScopeTag={false} />
        ) : (
          <DisabledPanel>
            {t('opencodeMemory.settings.disabledManager', '开启全局记忆后即可管理跨项目长期记忆和用户偏好。')}
          </DisabledPanel>
        )}
      </Group>
    </Page>
  )
}

const PathText = styled.code`
  max-width: 520px; overflow: hidden; color: var(--color-text-2); font-size: 12px; text-overflow: ellipsis;
  white-space: nowrap;
`

const SwitchTooltipTarget = styled.span`
  display: inline-flex;
`

const MemoryHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
`

const DisabledPanel = styled.div`
  padding: 26px; border: 1px dashed var(--color-border); border-radius: 8px; color: var(--color-text-2);
  text-align: center;
`

export default OpenCodeMemorySettings
