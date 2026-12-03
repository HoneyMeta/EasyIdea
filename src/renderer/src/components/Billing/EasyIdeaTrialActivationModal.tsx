import BillingService from '@renderer/services/BillingService'
import { Button, message, Modal, Space, Typography } from 'antd'
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { topViewPopup, usePopupOpen } from '../Popups/topViewPopup'

type TrialResult = { activated?: boolean; blocked?: boolean }

interface Props {
  onClosed: (result: TrialResult) => void
}

const ID = 'EasyIdeaTrialActivationModal'

const EASYIDEA_QQ_GROUP_MESSAGE =
  'QQ群 1074069203：应届硕士创业，EasyIdea凝聚了三年苦与得，欢迎大家进群提出好的想法与建议，我们一起让科研更Easy，群内会不定时为大家更新免费额度，额度不够用了也可@群主为你增加临时额度~'

const TrialDialog: React.FC<Props> = ({ onClosed }) => {
  const { t } = useTranslation()
  const [open, closeModal] = usePopupOpen(ID)
  const [loading, setLoading] = useState(false)
  const resultRef = useRef<TrialResult>({})

  const close = (result: TrialResult = {}) => {
    resultRef.current = result
    closeModal()
  }

  const handleActivate = async () => {
    try {
      setLoading(true)
      const summary = await BillingService.activateTrial()

      if (summary.accessStatus === 'trial') {
        message.success(t('billing.trial.activated_success'))
        close({ activated: true })
        return
      }

      if (summary.accessStatus === 'risk_blocked') {
        message.warning(summary.riskMessage || t('billing.trial.risk_blocked'))
        close({ activated: false, blocked: true })
        return
      }

      message.info(t('billing.trial.unavailable'))
      close({ activated: false })
    } catch (error) {
      if (error instanceof Error) {
        message.error(error.message)
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal
      open={open}
      width={560}
      footer={null}
      centered
      maskClosable={false}
      onCancel={() => close({})}
      afterClose={() => onClosed(resultRef.current)}>
      <HeroCard>
        <HeroBadge>{t('billing.trial.hero_badge')}</HeroBadge>
        <HeroTitle>{t('billing.trial.hero_title')}</HeroTitle>
        <HeroDescription>{t('billing.trial.hero_description')}</HeroDescription>
        <PillRow>
          <HeroPill>{t('billing.trial.pill_free')}</HeroPill>
          <HeroPill>{t('billing.trial.pill_instant')}</HeroPill>
          <HeroPill>{t('billing.trial.pill_default_agent')}</HeroPill>
        </PillRow>
        <HighlightPanel>
          <HighlightTitle>{t('billing.trial.highlight_title')}</HighlightTitle>
          <HighlightText>{t('billing.trial.highlight_text')}</HighlightText>
        </HighlightPanel>
        <Space size={12} style={{ width: '100%' }}>
          <PrimaryAction type="primary" size="large" loading={loading} onClick={handleActivate}>
            {t('billing.trial.activate_button')}
          </PrimaryAction>
          <SecondaryAction size="large" onClick={() => close({})}>
            {t('billing.trial.later_button')}
          </SecondaryAction>
        </Space>
        <FooterNote>
          <Typography.Text type="secondary">
            {t('billing.trial.footer_note')}
            {EASYIDEA_QQ_GROUP_MESSAGE}
          </Typography.Text>
        </FooterNote>
      </HeroCard>
    </Modal>
  )
}

const HeroCard = styled.div`
  display: flex; flex-direction: column; gap: 16px; padding-top: 10px;
`

const HeroBadge = styled.div`
  display: inline-flex; align-items: center; align-self: flex-start;
  padding: 6px 12px; border-radius: 999px; background: rgba(37, 99, 235, 0.10);
  color: #2563eb; font-size: 12px; font-weight: 700;
`

const HeroTitle = styled.div`
  font-size: 28px; line-height: 1.35; font-weight: 700; color: var(--color-text);
`

const HeroDescription = styled.div`
  color: var(--color-text-2); font-size: 14px; line-height: 1.85;
`

const PillRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px;
`

const HeroPill = styled.div`
  padding: 8px 12px; border-radius: 999px;
  background: linear-gradient(135deg, rgba(22, 163, 74, 0.14) 0%, rgba(37, 99, 235, 0.10) 100%);
  color: var(--color-text); font-size: 13px; font-weight: 600;
`

const HighlightPanel = styled.div`
  padding: 16px 18px; border-radius: 18px; border: 1px solid rgba(37, 99, 235, 0.14);
  background: radial-gradient(circle at top right, rgba(37, 99, 235, 0.12), transparent 42%), linear-gradient(135deg, rgba(16, 185, 129, 0.10) 0%, rgba(255, 255, 255, 0.90) 100%);
`

const HighlightTitle = styled.div`
  font-size: 14px; font-weight: 700; color: var(--color-text); margin-bottom: 6px;
`

const HighlightText = styled.div`
  color: var(--color-text-2); font-size: 13px; line-height: 1.8;
`

const PrimaryAction = styled(Button)`
  flex: 1; height: 46px; border: none; border-radius: 14px;
  background: linear-gradient(135deg, #16a34a 0%, #2563eb 100%) !important;
  box-shadow: 0 18px 30px rgba(37, 99, 235, 0.18);
`

const SecondaryAction = styled(Button)`
  flex: 1; height: 46px; border-radius: 14px;
`

const FooterNote = styled.div`
  padding-top: 6px;
`

/** The free trial offer; resolves with whether the trial was activated (or blocked) once closed. */
const EasyIdeaTrialActivationModal = topViewPopup(ID, (closed: (result?: TrialResult) => void) => (
  <TrialDialog onClosed={closed} />
))

export default EasyIdeaTrialActivationModal
