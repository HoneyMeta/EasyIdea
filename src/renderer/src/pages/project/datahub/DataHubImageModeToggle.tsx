import { GearSix, Sparkle } from '@phosphor-icons/react'
import { useDefaultModel } from '@renderer/hooks/useAssistant'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import {
  DATAHUB_IMAGE_MODE_AUTO_VALUE,
  type DatahubImageModeSettingKey,
  DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS,
  setImageModeEnabled,
  setImageModeSetting
} from '@renderer/store/datahubAi'
import { Input, Modal, Select, Tooltip } from 'antd'
import type { FC } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface DataHubImageModeToggleProps {
  disabled?: boolean
}

const SETTING_FIELDS: Array<{
  key: DatahubImageModeSettingKey
  labelKey: string
  helperKey: string
  options: Array<{ labelKey: string; value: string }>
}> = [
  {
    key: 'style',
    labelKey: 'datahub.imageMode.field.style.label',
    helperKey: 'datahub.imageMode.field.style.helper',
    options: [
      { labelKey: 'datahub.imageMode.option.auto', value: DATAHUB_IMAGE_MODE_AUTO_VALUE },
      { labelKey: 'datahub.imageMode.option.style.cvpr', value: 'cvpr' },
      { labelKey: 'datahub.imageMode.option.style.nature', value: 'nature' },
      { labelKey: 'datahub.imageMode.option.style.ieee', value: 'ieee' },
      { labelKey: 'datahub.imageMode.option.style.medical', value: 'medical' },
      { labelKey: 'datahub.imageMode.option.custom', value: 'custom' }
    ]
  },
  {
    key: 'tone',
    labelKey: 'datahub.imageMode.field.tone.label',
    helperKey: 'datahub.imageMode.field.tone.helper',
    options: [
      { labelKey: 'datahub.imageMode.option.auto', value: DATAHUB_IMAGE_MODE_AUTO_VALUE },
      { labelKey: 'datahub.imageMode.option.tone.blue_green', value: 'blue_green' },
      { labelKey: 'datahub.imageMode.option.tone.restrained', value: 'restrained' },
      { labelKey: 'datahub.imageMode.option.tone.grayscale_accent', value: 'grayscale_accent' },
      { labelKey: 'datahub.imageMode.option.tone.warm_academic', value: 'warm_academic' },
      { labelKey: 'datahub.imageMode.option.custom', value: 'custom' }
    ]
  },
  {
    key: 'complexity',
    labelKey: 'datahub.imageMode.field.complexity.label',
    helperKey: 'datahub.imageMode.field.complexity.helper',
    options: [
      { labelKey: 'datahub.imageMode.option.auto', value: DATAHUB_IMAGE_MODE_AUTO_VALUE },
      { labelKey: 'datahub.imageMode.option.complexity.concise', value: 'concise' },
      { labelKey: 'datahub.imageMode.option.complexity.balanced', value: 'balanced' },
      { labelKey: 'datahub.imageMode.option.complexity.complex_clear', value: 'complex_clear' },
      { labelKey: 'datahub.imageMode.option.custom', value: 'custom' }
    ]
  },
  {
    key: 'illustrationRichness',
    labelKey: 'datahub.imageMode.field.illustrationRichness.label',
    helperKey: 'datahub.imageMode.field.illustrationRichness.helper',
    options: [
      { labelKey: 'datahub.imageMode.option.auto', value: DATAHUB_IMAGE_MODE_AUTO_VALUE },
      { labelKey: 'datahub.imageMode.option.illustrationRichness.sparse', value: 'sparse' },
      {
        labelKey: 'datahub.imageMode.option.illustrationRichness.moderate_illustration',
        value: 'moderate_illustration'
      },
      { labelKey: 'datahub.imageMode.option.illustrationRichness.rich', value: 'rich' },
      { labelKey: 'datahub.imageMode.option.custom', value: 'custom' }
    ]
  }
]

const DataHubImageModeToggle: FC<DataHubImageModeToggleProps> = ({ disabled = false }) => {
  const dispatch = useAppDispatch()
  const { t } = useTranslation()
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const imageModeSettings = useAppSelector((state) => state.datahubAi.imageModeSettings)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const { imageModel } = useDefaultModel()
  const isImageModelReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const isManagedImageModel = EasyIdeaAiService.isManagedImageModel(imageModel)
  const canUseImageMode = isImageModelReady && (!isManagedImageModel || isLoggedIn)
  const isActive = imageModeEnabled && canUseImageMode
  const [settingsOpen, setSettingsOpen] = useState(false)

  const normalizedSettings = useMemo(
    () => ({
      ...DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS,
      ...imageModeSettings
    }),
    [imageModeSettings]
  )

  useEffect(() => {
    if (!canUseImageMode && imageModeEnabled) {
      dispatch(setImageModeEnabled(false))
    }
  }, [canUseImageMode, dispatch, imageModeEnabled])

  const tooltipTitle = !isImageModelReady
    ? t('datahub.imageMode.unavailableTooltip', '请先在设置中配置可用的默认生图模型。')
    : isManagedImageModel && !isLoggedIn
      ? t('datahub.imageMode.loginTooltip', '登录后可使用 AI 生图模式')
      : isActive
        ? t('datahub.imageMode.enabledTooltip', 'AI 生图已开启，可使用生图 MCP 工具和相关 Skills')
        : t('datahub.imageMode.disabledTooltip', '允许 AI 使用生图 MCP 工具和相关 Skills')

  return (
    <>
      <ToggleGroup $active={isActive}>
        <Tooltip title={tooltipTitle}>
          <span>
            <ToggleButton
              type="button"
              $active={isActive}
              disabled={disabled || !canUseImageMode}
              onClick={() => dispatch(setImageModeEnabled(!imageModeEnabled))}>
              <Sparkle size={16} weight={isActive ? 'fill' : 'regular'} />
              <Label>{t('datahub.imageMode.shortLabel', 'AI 生图')}</Label>
              <StatusBadge $active={isActive}>
                {t(isActive ? 'datahub.imageMode.on' : 'datahub.imageMode.off', isActive ? '开' : '关')}
              </StatusBadge>
            </ToggleButton>
          </span>
        </Tooltip>
        <Tooltip title={t('datahub.imageMode.settingsTooltip')}>
          <span>
            <SettingsButton
              type="button"
              $active={isActive}
              disabled={disabled || !canUseImageMode}
              onClick={() => setSettingsOpen(true)}>
              <GearSix size={16} weight={isActive ? 'fill' : 'regular'} />
            </SettingsButton>
          </span>
        </Tooltip>
      </ToggleGroup>
      <Modal
        title={t('datahub.imageMode.settingsTitle')}
        open={settingsOpen}
        onCancel={() => setSettingsOpen(false)}
        footer={null}
        width={560}
        centered>
        <SettingsBody>
          {SETTING_FIELDS.map((field) => {
            const setting = normalizedSettings[field.key] || DEFAULT_DATAHUB_IMAGE_MODE_SETTINGS[field.key]
            return (
              <SettingRow key={field.key}>
                <SettingMeta>
                  <SettingLabel>{t(field.labelKey)}</SettingLabel>
                  <SettingHelper>{t(field.helperKey)}</SettingHelper>
                </SettingMeta>
                <SettingControls>
                  <Select
                    value={setting.preset}
                    options={field.options.map((option) => ({ label: t(option.labelKey), value: option.value }))}
                    onChange={(value) =>
                      dispatch(
                        setImageModeSetting({
                          key: field.key,
                          value: { preset: value, custom: setting.custom }
                        })
                      )
                    }
                  />
                  {setting.preset === 'custom' ? (
                    <Input
                      value={setting.custom}
                      placeholder={t('datahub.imageMode.customPlaceholder', { label: t(field.labelKey) })}
                      onChange={(event) =>
                        dispatch(
                          setImageModeSetting({
                            key: field.key,
                            value: { preset: 'custom', custom: event.target.value }
                          })
                        )
                      }
                    />
                  ) : null}
                </SettingControls>
              </SettingRow>
            )
          })}
        </SettingsBody>
      </Modal>
    </>
  )
}

const ToggleGroup = styled.span<{ $active?: boolean }>`
  display: inline-flex; align-items: center; gap: 4px; height: 32px;
`

const ToggleButton = styled.button<{ $active?: boolean }>`
  display: inline-flex; flex-shrink: 0; align-items: center; gap: 6px; white-space: nowrap; height: 32px;
  padding: 0 10px; border-radius: 999px;
  border: 1px solid
    ${(props) => (props.$active ? 'rgba(168, 85, 247, 0.42)' : 'rgba(255, 255, 255, 0.1)')};
  background: ${(props) =>
    props.$active
      ? 'linear-gradient(135deg, rgba(168, 85, 247, 0.18), rgba(59, 130, 246, 0.18))'
      : 'rgba(255, 255, 255, 0.04)'};
  color: ${(props) => (props.$active ? 'var(--color-text)' : 'var(--color-text-2)')};
  box-shadow: none; cursor: pointer; font-size: 12px; font-weight: 600; transition: all 0.15s ease;

  &:hover:not(:disabled) {
    border-color: ${(props) => (props.$active ? 'rgba(168, 85, 247, 0.55)' : 'rgba(255, 255, 255, 0.22)')};
    background: ${(props) =>
      props.$active
        ? 'linear-gradient(135deg, rgba(168, 85, 247, 0.22), rgba(59, 130, 246, 0.22))'
        : 'rgba(255, 255, 255, 0.08)'};
    color: var(--color-text); transform: translateY(-1px);
  }

  &:disabled { opacity: 0.5; cursor: default; box-shadow: none; transform: none; }
`

const SettingsButton = styled.button<{ $active?: boolean }>`
  width: 32px; height: 32px; border-radius: 999px;
  border: 1px solid
    ${(props) => (props.$active ? 'rgba(168, 85, 247, 0.42)' : 'rgba(255, 255, 255, 0.1)')};
  background: ${(props) =>
    props.$active
      ? 'linear-gradient(135deg, rgba(168, 85, 247, 0.16), rgba(59, 130, 246, 0.12))'
      : 'rgba(255, 255, 255, 0.04)'};
  color: ${(props) => (props.$active ? 'var(--color-text)' : 'var(--color-text-3)')};
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  transition: all 0.15s ease;

  &:hover:not(:disabled) {
    color: var(--color-text);
    background: ${(props) => (props.$active ? 'rgba(168, 85, 247, 0.2)' : 'rgba(255, 255, 255, 0.08)')};
  }

  &:disabled { opacity: 0.5; cursor: default; }
`

const Label = styled.span`
  white-space: nowrap;
`

// 输入框工具栏变窄时「已关」原先会被挤成上下两行
const StatusBadge = styled.span<{ $active?: boolean }>`
  flex-shrink: 0; white-space: nowrap; min-width: 30px; height: 20px; padding: 0 7px; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center;
  background: ${(props) => (props.$active ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.08)')};
  color: ${(props) => (props.$active ? 'var(--color-text)' : 'var(--color-text-3)')};
  font-size: 11px; font-weight: 700; letter-spacing: 0.03em;
`

const SettingsBody = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const SettingRow = styled.div`
  display: grid; grid-template-columns: minmax(150px, 0.9fr) minmax(220px, 1.1fr); gap: 14px;
  align-items: start;
`

const SettingMeta = styled.div`
  min-width: 0;
`

const SettingLabel = styled.div`
  color: var(--color-text); font-size: 13px; font-weight: 700;
`

const SettingHelper = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 12px; line-height: 1.5;
`

const SettingControls = styled.div`
  display: grid; gap: 8px; min-width: 0;

  .ant-select { width: 100%; }
`

export default DataHubImageModeToggle
