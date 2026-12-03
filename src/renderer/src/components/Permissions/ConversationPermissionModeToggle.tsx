import { Shield, ShieldCheck } from '@phosphor-icons/react'
import type { ConversationPermissionChoice } from '@renderer/utils/conversationPermissionMode'
import { Segmented } from 'antd'
import type { FC } from 'react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  value: ConversationPermissionChoice
  onChange: (value: ConversationPermissionChoice) => void
  disabled?: boolean
  compact?: boolean
  showLabel?: boolean
  label?: string
  className?: string
}

const ConversationPermissionModeToggle: FC<Props> = ({
  value,
  onChange,
  disabled = false,
  compact = false,
  showLabel = true,
  label,
  className
}) => {
  const { t } = useTranslation()

  const options = useMemo(
    () => [
      {
        label: (
          <OptionLabel>
            <Shield size={compact ? 12 : 13} />
            <span>{t('agent.conversationPermission.defaultPermission', 'Default Permission')}</span>
          </OptionLabel>
        ),
        value: 'default'
      },
      {
        label: (
          <OptionLabel>
            <ShieldCheck size={compact ? 12 : 13} />
            <span>{t('agent.conversationPermission.fullAccess', 'Full Access')}</span>
          </OptionLabel>
        ),
        value: 'fullAccess'
      }
    ],
    [compact, t]
  )

  return (
    <Container className={className} $compact={compact}>
      {showLabel ? (
        <ToggleLabel>{label ?? t('agent.conversationPermission.label', 'Conversation Permission')}</ToggleLabel>
      ) : null}
      <StyledSegmented
        size={compact ? 'small' : 'middle'}
        disabled={disabled}
        value={value}
        options={options}
        onChange={(nextValue) => onChange(nextValue as ConversationPermissionChoice)}
      />
    </Container>
  )
}

const Container = styled.div<{ $compact: boolean }>`
  display: inline-flex; align-items: center;
  gap: ${(props) => (props.$compact ? '8px' : '10px')}; min-width: 0; flex-wrap: wrap;
`

const ToggleLabel = styled.span`
  color: var(--color-text-2); font-size: 12px; line-height: 1; white-space: nowrap;
`

const OptionLabel = styled.span`
  display: inline-flex; align-items: center; gap: 6px; line-height: 1; white-space: nowrap;
`

const StyledSegmented = styled(Segmented)`
  .ant-segmented-item-label { padding: 0 2px; }
`

export default ConversationPermissionModeToggle
