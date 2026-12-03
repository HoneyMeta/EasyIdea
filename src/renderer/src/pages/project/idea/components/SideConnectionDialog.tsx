/**
 * SideConnectionDialog - Dialog for selecting side connection type
 */
import { Input, Modal, Radio } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface SideConnectionDialogProps {
  open: boolean
  onConfirm: (connectionType: string, label?: string) => void
  onCancel: () => void
}

const CONNECTION_OPTION_COLORS: Record<string, string> = {
  comparison: '#8b5cf6',
  reference: '#3b82f6',
  dependency: '#f59e0b',
  contradiction: '#ef4444'
}

export const SideConnectionDialog: FC<SideConnectionDialogProps> = ({ open, onConfirm, onCancel }) => {
  const { t } = useTranslation()
  const [connectionType, setConnectionType] = useState('reference')
  const [label, setLabel] = useState('')

  const connectionOptions = [
    {
      value: 'comparison',
      label: t('idea.sideConnection.comparison'),
      color: CONNECTION_OPTION_COLORS.comparison,
      desc: t('idea.sideConnection.comparisonDesc')
    },
    {
      value: 'reference',
      label: t('idea.sideConnection.reference'),
      color: CONNECTION_OPTION_COLORS.reference,
      desc: t('idea.sideConnection.referenceDesc')
    },
    {
      value: 'dependency',
      label: t('idea.sideConnection.dependency'),
      color: CONNECTION_OPTION_COLORS.dependency,
      desc: t('idea.sideConnection.dependencyDesc')
    },
    {
      value: 'contradiction',
      label: t('idea.sideConnection.contradiction'),
      color: CONNECTION_OPTION_COLORS.contradiction,
      desc: t('idea.sideConnection.contradictionDesc')
    }
  ]

  const handleConfirm = () => {
    onConfirm(connectionType, label || undefined)
    setConnectionType('reference')
    setLabel('')
  }

  return (
    <Modal
      title={t('idea.sideConnection.dialogTitle')}
      open={open}
      onOk={handleConfirm}
      onCancel={onCancel}
      okText={t('idea.sideConnection.create')}
      cancelText={t('common.cancel')}
      width={400}>
      <FormGroup>
        <Label>{t('idea.sideConnection.typeLabel')}</Label>
        <Radio.Group value={connectionType} onChange={(e) => setConnectionType(e.target.value)}>
          {connectionOptions.map((opt) => (
            <RadioItem key={opt.value}>
              <Radio value={opt.value}>
                <ColorDot $color={opt.color} />
                <span>{opt.label}</span>
                <Desc>{opt.desc}</Desc>
              </Radio>
            </RadioItem>
          ))}
        </Radio.Group>
      </FormGroup>
      <FormGroup>
        <Label>{t('idea.sideConnection.labelOptional')}</Label>
        <Input
          placeholder={t('idea.sideConnection.labelPlaceholder')}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={30}
        />
      </FormGroup>
    </Modal>
  )
}

const FormGroup = styled.div`
  margin-bottom: 16px;
`

const Label = styled.div`
  font-size: 13px; font-weight: 500; margin-bottom: 8px;
`

const RadioItem = styled.div`
  margin-bottom: 8px;
  .ant-radio-wrapper { display: flex; align-items: center; gap: 6px; }
`

const ColorDot = styled.span<{ $color: string }>`
  display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  background: ${({ $color }) => $color};
`

const Desc = styled.span`
  font-size: 11px; color: var(--color-text-3); margin-left: 4px;
`

export default SideConnectionDialog
