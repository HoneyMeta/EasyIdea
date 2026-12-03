import { Sparkle } from '@phosphor-icons/react'
import { useDefaultModel } from '@renderer/hooks/useAssistant'
import { EasyIdeaAiService } from '@renderer/services/EasyIdeaAiService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setReportImagePptModeEnabled } from '@renderer/store/datahubAi'
import { Tooltip } from 'antd'
import type { FC } from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface ReportImagePptModeToggleProps {
  disabled?: boolean
}

const ReportImagePptModeToggle: FC<ReportImagePptModeToggleProps> = ({ disabled = false }) => {
  const dispatch = useAppDispatch()
  const { t } = useTranslation()
  const enabled = useAppSelector((state) => state.datahubAi.reportImagePptModeEnabled)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const { imageModel } = useDefaultModel()
  const isImageModelReady = EasyIdeaAiService.isImageGenerationReady(imageModel)
  const isManagedImageModel = EasyIdeaAiService.isManagedImageModel(imageModel)
  const canUseImagePptMode = isImageModelReady && (!isManagedImageModel || isLoggedIn)
  const isActive = enabled && canUseImagePptMode

  useEffect(() => {
    if (!canUseImagePptMode && enabled) {
      dispatch(setReportImagePptModeEnabled(false))
    }
  }, [canUseImagePptMode, dispatch, enabled])

  const tooltipTitle = !isImageModelReady
    ? t('report.imagePptMode.unavailableTooltip', '请先在设置中配置可用的默认生图模型。')
    : isManagedImageModel && !isLoggedIn
      ? t('report.imagePptMode.loginTooltip', '登录后可使用 AI 生图 PPT')
      : isActive
        ? t('report.imagePptMode.enabledTooltip', '已开启：助手会优先考虑逐页生图、统一主视觉和图片化 PPT。')
        : t('report.imagePptMode.disabledTooltip', '开启后，报告助手会鼓励 AI 直接生成图片形式的 PPT 页面。')

  return (
    <Tooltip title={tooltipTitle}>
      <span>
        <ToggleButton
          type="button"
          $active={isActive}
          disabled={disabled || !canUseImagePptMode}
          onClick={() => dispatch(setReportImagePptModeEnabled(!enabled))}>
          <Sparkle size={16} weight={isActive ? 'fill' : 'regular'} />
          <Label>{t('report.imagePptMode.shortLabel', '生图 PPT')}</Label>
          <StatusBadge $active={isActive}>
            {t(isActive ? 'report.imagePptMode.on' : 'report.imagePptMode.off', isActive ? '开' : '关')}
          </StatusBadge>
        </ToggleButton>
      </span>
    </Tooltip>
  )
}

const ToggleButton = styled.button<{ $active?: boolean }>`
  display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px; border-radius: 999px;
  border: 1px solid
    ${(props) =>
      props.$active
        ? 'color-mix(in srgb, var(--color-primary) 42%, #f59e0b 58%)'
        : 'color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%)'};
  background: ${(props) =>
    props.$active
      ? 'linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 18%, transparent), rgba(245, 158, 11, 0.16))'
      : 'transparent'};
  color: ${(props) => (props.$active ? 'var(--color-text)' : 'var(--color-text-2)')};
  cursor: pointer; font-size: 12px; font-weight: 600;
  transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease, transform 0.15s ease;

  &:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--color-primary) 54%, #f59e0b 46%);
    background: ${(props) =>
      props.$active
        ? 'linear-gradient(135deg, color-mix(in srgb, var(--color-primary) 22%, transparent), rgba(245, 158, 11, 0.22))'
        : 'color-mix(in srgb, var(--color-background-soft) 72%, var(--color-primary) 28%)'};
    color: var(--color-text); transform: translateY(-1px);
  }

  &:disabled { cursor: default; opacity: 0.5; transform: none; }
`

const Label = styled.span`
  white-space: nowrap;
`

const StatusBadge = styled.span<{ $active?: boolean }>`
  min-width: 28px; height: 18px; padding: 0 7px; border-radius: 999px; display: inline-flex;
  align-items: center; justify-content: center;
  background: ${(props) =>
    props.$active
      ? 'color-mix(in srgb, var(--color-background) 42%, white 58%)'
      : 'color-mix(in srgb, var(--color-background-soft) 84%, var(--color-border) 16%)'};
  color: ${(props) => (props.$active ? 'var(--color-primary)' : 'var(--color-text-3)')};
  font-size: 11px; font-weight: 700;
`

export default ReportImagePptModeToggle
