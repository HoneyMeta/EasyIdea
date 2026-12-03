/**
 * Node Edit Dialog - 节点编辑对话框
 */
import { Input, Modal } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface NodeEditDialogProps {
  open: boolean
  nodeId: string | null
  initialLabel: string
  initialDescription: string
  onSave: (nodeId: string, label: string, description: string) => void
  onCancel: () => void
}

export const NodeEditDialog: FC<NodeEditDialogProps> = ({
  open,
  nodeId,
  initialLabel,
  initialDescription,
  onSave,
  onCancel
}) => {
  const { t } = useTranslation()
  const [label, setLabel] = useState('')
  const [description, setDescription] = useState('')

  useEffect(() => {
    if (open) {
      setLabel(initialLabel)
      setDescription(initialDescription)
    }
  }, [open, initialLabel, initialDescription])

  const handleSave = () => {
    if (!nodeId || !label.trim()) return
    onSave(nodeId, label.trim(), description.trim())
  }

  return (
    <Modal
      title={t('idea.editNode', '编辑节点')}
      open={open}
      onOk={handleSave}
      onCancel={onCancel}
      focusTriggerAfterClose={false}
      destroyOnHidden
      okText={t('common.save', '保存')}
      cancelText={t('common.cancel', '取消')}
      width={480}>
      <FormContainer>
        <FormItem>
          <Label>{t('idea.nodeLabel', '节点标题')}</Label>
          <Input
            placeholder={t('idea.nodeLabelPlaceholder', '输入节点标题...')}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={50}
          />
        </FormItem>
        <FormItem>
          <Label>{t('idea.nodeDescription', '节点描述')}</Label>
          <Input.TextArea
            placeholder={t('idea.nodeDescriptionPlaceholder', '输入详细描述（支持Markdown）...')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={6}
            showCount
            maxLength={1000}
          />
        </FormItem>
      </FormContainer>
    </Modal>
  )
}

const FormContainer = styled.div`
  display: flex; flex-direction: column; gap: 16px; padding-top: 8px;
`

const FormItem = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const Label = styled.label`
  font-size: 13px; font-weight: 500; color: var(--color-text-2);
`

export default NodeEditDialog
