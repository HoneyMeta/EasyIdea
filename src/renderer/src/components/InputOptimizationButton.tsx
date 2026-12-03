import { ArrowCounterClockwise, Sparkle, SpinnerGap } from '@phosphor-icons/react'
import type { InputOptimizationStatus } from '@renderer/hooks/useInputOptimization'
import { Button, Tooltip } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  disabled?: boolean
  onOptimize: () => void
  onRevert: () => void
  size?: number
  status: InputOptimizationStatus
  variant?: 'inputbar' | 'research-claw'
}

const InputOptimizationButton: FC<Props> = ({
  disabled = false,
  onOptimize,
  onRevert,
  size = 30,
  status,
  variant = 'inputbar'
}) => {
  const { t } = useTranslation()
  const isLoading = status === 'loading'
  const isOptimized = status === 'optimized'
  const title = isLoading
    ? t('chat.input.optimize.loading')
    : isOptimized
      ? t('chat.input.optimize.undo')
      : t('chat.input.optimize.title')
  const icon = isLoading ? (
    <SpinnerGap className="input-optimization-spin" size={18} />
  ) : isOptimized ? (
    <ArrowCounterClockwise size={18} />
  ) : (
    <Sparkle size={18} weight="fill" />
  )

  return (
    <Tooltip placement="top" title={title} mouseLeaveDelay={0} arrow>
      <OptimizeButton
        aria-label={title}
        disabled={disabled || isLoading}
        $size={size}
        $variant={variant}
        onClick={isOptimized ? onRevert : onOptimize}
        type="text">
        {icon}
      </OptimizeButton>
    </Tooltip>
  )
}

const OptimizeButton = styled(Button)<{ $size: number; $variant: 'inputbar' | 'research-claw' }>`
  display: inline-flex; align-items: center; justify-content: center; width: ${({ $size }) => $size}px;
  min-width: ${({ $size }) => $size}px; height: ${({ $size }) => $size}px; padding: 0;
  border-radius: ${({ $variant }) => ($variant === 'research-claw' ? '10px' : '50%')};
  border: ${({ $variant }) =>
    $variant === 'research-claw'
      ? '1px solid var(--researchclaw-mini-control-border)'
      : '1px solid color-mix(in srgb, var(--color-primary) 24%, transparent)'};
  background: ${({ $variant }) =>
    $variant === 'research-claw'
      ? 'var(--researchclaw-mini-control-bg)'
      : 'color-mix(in srgb, var(--color-primary) 12%, transparent)'};
  color: ${({ $variant }) =>
    $variant === 'research-claw' ? 'var(--researchclaw-mini-control-icon-muted)' : 'var(--color-primary)'};
  box-shadow: ${({ $variant }) =>
    $variant === 'research-claw' ? 'none' : '0 4px 12px color-mix(in srgb, var(--color-primary) 10%, transparent)'};
  transition: all 0.18s ease;

  &:hover:not(:disabled),
  &:focus-visible:not(:disabled) {
    color: ${({ $variant }) =>
      $variant === 'research-claw' ? 'var(--researchclaw-mini-control-icon-strong)' : 'var(--color-primary)'};
    background: ${({ $variant }) =>
      $variant === 'research-claw'
        ? 'var(--researchclaw-mini-control-bg-hover)'
        : 'color-mix(in srgb, var(--color-primary) 18%, transparent)'};
    border-color: ${({ $variant }) =>
      $variant === 'research-claw'
        ? 'rgba(74, 222, 128, 0.18)'
        : 'color-mix(in srgb, var(--color-primary) 34%, transparent)'};
  }

  &:disabled {
    color: ${({ $variant }) =>
      $variant === 'research-claw'
        ? 'var(--color-text-3)'
        : 'color-mix(in srgb, var(--color-primary) 48%, var(--color-text-3))'};
    cursor: not-allowed; opacity: 0.58;
  }

  .input-optimization-spin { animation: input-optimization-spin 0.9s linear infinite; }

  @keyframes input-optimization-spin {
    from { transform: rotate(0deg); }

    to { transform: rotate(360deg); }
  }
`

export default InputOptimizationButton
