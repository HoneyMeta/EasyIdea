import { Input, Modal, Select } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { IdeaNodeBlock } from '../types/ideaBlocks'
import { IDEA_BLOCK_COLORS } from '../utils/ideaBlocks'

export interface BlockEditDialogProps {
  open: boolean
  title: string
  initialBlock?: IdeaNodeBlock | null
  onSave: (block: IdeaNodeBlock) => void
  onCancel: () => void
}

export const BlockEditDialog: FC<BlockEditDialogProps> = ({ open, title, initialBlock, onSave, onCancel }) => {
  const { t } = useTranslation()
  const [blockTitle, setBlockTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [detail, setDetail] = useState('')
  const [color, setColor] = useState(IDEA_BLOCK_COLORS[0])

  useEffect(() => {
    if (!open) return
    setBlockTitle(initialBlock?.title || '')
    setSummary(initialBlock?.summary || '')
    setDetail(initialBlock?.detail || '')
    setColor(initialBlock?.color || IDEA_BLOCK_COLORS[0])
  }, [initialBlock, open])

  const handleSave = () => {
    const normalizedTitle = blockTitle.trim() || t('idea.blockEdit.defaultTitle')
    onSave({
      ...(initialBlock || { id: '' }),
      title: normalizedTitle,
      summary: summary.trim(),
      detail: detail.trim(),
      color
    })
  }

  return (
    <Modal
      open={open}
      title={title}
      onOk={handleSave}
      onCancel={onCancel}
      okText={t('common.save')}
      cancelText={t('common.cancel')}
      destroyOnHidden
      width={560}>
      <FormContainer>
        <FormItem>
          <Label>{t('idea.blockEdit.titleLabel')}</Label>
          <Input
            value={blockTitle}
            onChange={(event) => setBlockTitle(event.target.value)}
            maxLength={80}
            placeholder={t('idea.blockEdit.defaultTitle')}
          />
        </FormItem>
        <FormItem>
          <Label>{t('idea.blockEdit.summaryLabel')}</Label>
          <Input.TextArea
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            rows={3}
            showCount
            maxLength={260}
          />
        </FormItem>
        <FormItem>
          <Label>{t('idea.blockEdit.detailLabel')}</Label>
          <Input.TextArea value={detail} onChange={(event) => setDetail(event.target.value)} rows={7} />
        </FormItem>
        <FormItem>
          <Label>{t('idea.blockEdit.colorLabel')}</Label>
          <Select
            value={color}
            onChange={setColor}
            options={IDEA_BLOCK_COLORS.map((item) => ({
              value: item,
              label: (
                <ColorOption>
                  <ColorDot $color={item} />
                  <span>{item}</span>
                </ColorOption>
              )
            }))}
          />
        </FormItem>
      </FormContainer>
    </Modal>
  )
}

const FormContainer = styled.div`
  display: flex; flex-direction: column; gap: 14px; padding-top: 6px;
`

const FormItem = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const Label = styled.label`
  color: var(--color-text-2); font-size: 13px; font-weight: 600;
`

const ColorOption = styled.div`
  display: flex; align-items: center; gap: 8px;
`

const ColorDot = styled.span<{ $color: string }>`
  width: 12px; height: 12px; border-radius: 999px;
  background: ${({ $color }) => $color};
`

export default BlockEditDialog
