import LoginModal from '@renderer/components/Auth/LoginModal'
import i18n from '@renderer/i18n'
import BillingService from '@renderer/services/BillingService'
import { useAppSelector } from '@renderer/store'
import type {
  BillingCycleValue,
  BillingDayCardProduct,
  BillingOrder,
  BillingPlan,
  BillingPlanAction,
  BillingPlanPrice,
  BillingUpgradePreview
} from '@renderer/types/billing'
import { Alert, App, Button, Card, Modal, QRCode, Segmented, Space, Tag, Typography } from 'antd'
import type { FC } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface Props {
  open: boolean
  onClose: () => void
  initialMode?: 'plans' | 'day-card'
}

const EASYIDEA_QQ_GROUP_MESSAGE =
  'QQ群 1074069203：应届硕士创业，EasyIdea凝聚了三年苦与得，欢迎大家进群提出好的想法与建议，我们一起让科研更Easy，群内会不定时为大家更新免费额度，额度不够用了也可@群主为你增加临时额度~'
const EASYIDEA_AFTER_SALES_GROUP = '1074069203'

function formatMoney(value: number): string {
  return `￥${Number.isInteger(value) ? value : value.toFixed(2)}`
}

function formatCycleName(cycle: BillingCycleValue): string {
  return cycle === 'MONTHLY' ? i18n.t('billing.cycle_monthly') : i18n.t('billing.cycle_yearly')
}

function formatCycleDuration(cycle: BillingCycleValue): string {
  return cycle === 'MONTHLY' ? i18n.t('billing.duration_one_month') : i18n.t('billing.duration_one_year')
}

function getPlanPrice(plan: BillingPlan, cycle: BillingCycleValue) {
  return cycle === 'MONTHLY' ? plan.monthly : plan.yearly
}

function getActionLabel(action: BillingPlanAction, purchaseEnabled: boolean): string {
  if (!purchaseEnabled) {
    return i18n.t('billing.payment_unavailable')
  }

  if (action === 'current') {
    return i18n.t('billing.action_current')
  }

  if (action === 'upgrade') {
    return i18n.t('billing.action_upgrade')
  }

  if (action === 'renew') {
    return i18n.t('billing.action_renew')
  }

  if (action === 'day_card') {
    return i18n.t('billing.buy_day_card')
  }

  return i18n.t('billing.action_wechat_pay')
}

function getEffectivePlanAction(
  action: BillingPlanAction,
  isSamePlan: boolean,
  accessStatus: string | undefined
): BillingPlanAction {
  if (isSamePlan && accessStatus === 'subscription') {
    return 'renew'
  }

  return action
}

function formatDateLabel(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(value))
}

function formatDateTimeLabel(value: string | null | undefined): string | null {
  if (!value) {
    return null
  }

  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value))
}

const BillingPlanModal: FC<Props> = ({ open, onClose, initialMode = 'plans' }) => {
  const { modal } = App.useApp()
  const { t } = useTranslation()
  const plansData = useAppSelector((state) => state.billing.plans)
  const summary = useAppSelector((state) => state.billing.summary)
  const auth = useAppSelector((state) => state.auth)
  const billingLoading = useAppSelector((state) => state.billing.loading)
  const [cycle, setCycle] = useState<BillingCycleValue>('MONTHLY')
  const [purchaseMode, setPurchaseMode] = useState<'plans' | 'day-card'>(initialMode)
  const [currentOrder, setCurrentOrder] = useState<BillingOrder | null>(null)
  const [orderError, setOrderError] = useState<string | null>(null)
  const [processingPlanKey, setProcessingPlanKey] = useState<string | null>(null)
  const [paymentRuleLines, setPaymentRuleLines] = useState<string[]>([])

  useEffect(() => {
    if (!open) {
      return
    }

    setPurchaseMode(initialMode)
    void BillingService.syncBillingState()
  }, [initialMode, open])

  useEffect(() => {
    if (!open) {
      setCurrentOrder(null)
      setOrderError(null)
      setProcessingPlanKey(null)
      setPaymentRuleLines([])
    }
  }, [open])

  useEffect(() => {
    if (plansData?.defaultCycle) {
      setCycle(plansData.defaultCycle)
    }
  }, [plansData?.defaultCycle])

  useEffect(() => {
    if (!currentOrder?.id || currentOrder.status === 'FULFILLED') {
      return
    }

    const timer = window.setInterval(() => {
      void (async () => {
        const latestOrder = await BillingService.getOrderStatus(currentOrder.id)
        const mergedOrder = {
          ...latestOrder,
          payment: latestOrder.payment ?? currentOrder.payment
        }
        setCurrentOrder((previousOrder) =>
          previousOrder?.id === latestOrder.id
            ? {
                ...mergedOrder,
                payment: latestOrder.payment ?? previousOrder.payment
              }
            : latestOrder
        )
        if (latestOrder.status === 'FULFILLED') {
          await handleOrderFulfilled(mergedOrder)
        }
      })().catch(() => undefined)
    }, 3000)

    return () => window.clearInterval(timer)
  }, [currentOrder?.id, currentOrder?.status])

  const purchaseEnabled = plansData?.purchaseEnabled ?? false
  const comingSoonMessage = plansData?.purchaseMessage || EASYIDEA_QQ_GROUP_MESSAGE
  const plansLoading = open && !plansData && billingLoading
  const dayCardProducts = plansData?.dayCards ?? []

  const cycleHint = useMemo(() => {
    if (cycle === 'MONTHLY') {
      return t('billing.plan.cycle_hint_monthly')
    }

    return t('billing.plan.cycle_hint_yearly')
  }, [cycle, t])

  const currentStatusText = useMemo(() => {
    if (summary?.accessStatus === 'trial') {
      const trialEndsAt = formatDateLabel(summary.trialEndsAt)
      return t('billing.plan.status_trial', {
        endsAt: trialEndsAt ? t('billing.plan.status_trial_ends', { date: trialEndsAt }) : ''
      })
    }

    if (summary?.accessStatus === 'subscription' && summary.plan) {
      const planEndsAt = formatDateLabel(summary.plan.endsAt)
      return t('billing.plan.status_subscription', {
        plan: summary.plan.name,
        cycle: summary.plan.cycle === 'MONTHLY' ? t('billing.cycle_monthly') : t('billing.cycle_yearly'),
        endsAt: planEndsAt ? t('billing.plan.status_subscription_ends', { date: planEndsAt }) : ''
      })
    }

    if (summary?.accessStatus === 'day_card' && summary.dayCardQuota?.expiresAt) {
      const dayCardExpiresAt = formatDateTimeLabel(summary.dayCardQuota.expiresAt)
      return t('billing.plan.status_day_card', {
        endsAt: dayCardExpiresAt ? t('billing.plan.status_day_card_ends', { date: dayCardExpiresAt }) : ''
      })
    }

    return null
  }, [summary, t])

  const currentPlanRank =
    summary?.accessStatus === 'subscription' && summary.plan
      ? plansData?.plans.find((plan) => plan.code === summary.plan?.code)?.rank
      : undefined
  const visiblePlans = (plansData?.plans || []).filter(
    (plan) => currentPlanRank === undefined || plan.rank >= currentPlanRank
  )

  function getOrderDisplayName(order: BillingOrder): string {
    if (order.type === 'DAY_CARD_PURCHASE' || order.action === 'day_card') {
      const dayCardName =
        order.dayCard?.planName ||
        plansData?.dayCards.find((dayCard) => dayCard.planCode === order.planCode)?.planName ||
        t('billing.plan.quota_fallback')
      return t('billing.plan.order_day_card', { name: dayCardName })
    }

    const planName =
      plansData?.plans.find((plan) => plan.code === order.planCode)?.name || t('billing.plan.subscription_fallback')
    const cycleName = order.cycle === 'MONTHLY' ? t('billing.cycle_monthly') : t('billing.cycle_yearly')
    if (order.action === 'upgrade') {
      return t('billing.plan.order_upgrade', { plan: planName })
    }
    if (order.action === 'renew') {
      return t('billing.plan.order_renew', { plan: planName, cycle: cycleName })
    }

    return t('billing.plan.order_plain', { plan: planName, cycle: cycleName })
  }

  async function handleOrderFulfilled(order: BillingOrder): Promise<void> {
    const displayName = getOrderDisplayName(order)
    const isDayCardOrder = order.type === 'DAY_CARD_PURCHASE' || order.action === 'day_card'
    await BillingService.syncBillingState({
      preserveUserSelection: order.type === 'IMAGE_QUOTA_PURCHASE' || isDayCardOrder
    })
    setCurrentOrder(null)
    onClose()
    modal.success({
      title: t('billing.plan.purchase_success_title'),
      content: isDayCardOrder
        ? t('billing.plan.purchase_success_day_card', { name: displayName })
        : t('billing.plan.purchase_success_plan', { name: displayName, group: EASYIDEA_AFTER_SALES_GROUP }),
      okText: t('billing.plan.got_it')
    })
  }

  function handleBackToPlans(): void {
    setCurrentOrder(null)
    setOrderError(null)
    setPaymentRuleLines([])
  }

  function buildPurchaseRuleLines(plan: BillingPlan, price: BillingPlanPrice): string[] {
    if ((price.trialCreditCny ?? 0) <= 0) {
      return []
    }

    return [
      t('billing.plan.rule_purchase_credit', {
        credit: formatMoney(price.trialCreditCny ?? 0),
        plan: plan.name,
        cycle: formatCycleName(price.cycle)
      }),
      t('billing.plan.rule_purchase_duration', {
        cycle: formatCycleName(price.cycle),
        duration: formatCycleDuration(price.cycle)
      })
    ]
  }

  function buildDayCardRuleLines(dayCard: BillingDayCardProduct): string[] {
    return [
      t('billing.plan.rule_day_card_quota', { quota: formatMoney(dayCard.quotaCny) }),
      t('billing.plan.rule_day_card_stack')
    ]
  }

  function buildRenewRuleLines(preview: BillingUpgradePreview): string[] {
    const currentEndsAt =
      formatDateLabel(preview.currentEndsAt ?? summary?.plan?.endsAt) ?? t('billing.plan.current_ends_fallback')
    const renewalEndsAt = formatDateLabel(preview.renewalEndsAt) ?? t('billing.plan.new_ends_fallback')

    return [
      t('billing.plan.rule_renew_pay', {
        amount: formatMoney(preview.payableCny),
        plan: preview.currentPlanName,
        duration: formatCycleDuration(preview.targetCycle)
      }),
      t('billing.plan.rule_renew_ends', { renewalEndsAt, currentEndsAt })
    ]
  }

  function buildUpgradeRuleLines(preview: BillingUpgradePreview): string[] {
    const currentMonthlyPrice = formatMoney(preview.currentMonthlyPriceCny ?? 0)
    const targetMonthlyPrice = formatMoney(preview.targetMonthlyPriceCny ?? 0)
    const currentEndsAt =
      formatDateLabel(preview.currentEndsAt ?? summary?.plan?.endsAt) ?? t('billing.plan.current_ends_fallback')
    const remainingDays = preview.remainingDays ?? 0

    const lines = [
      t('billing.plan.rule_upgrade_summary', {
        currentPlan: preview.currentPlanName,
        targetPlan: preview.targetPlanName,
        cycle: formatCycleName(preview.targetCycle),
        days: remainingDays
      }),
      t('billing.plan.rule_upgrade_pay', {
        amount: formatMoney(preview.payableCny),
        targetMonthlyPrice,
        currentMonthlyPrice
      }),
      t('billing.plan.rule_upgrade_ends', { currentEndsAt })
    ]

    if (preview.resetTodayUsage) {
      lines.push(t('billing.plan.rule_upgrade_reset'))
    }

    return lines
  }

  function confirmUpgrade(preview: BillingUpgradePreview, lines: string[]): Promise<boolean> {
    return new Promise((resolve) => {
      modal.confirm({
        title: t('billing.plan.upgrade_confirm_title', { plan: preview.targetPlanName }),
        okText: t('billing.plan.upgrade_confirm_ok'),
        cancelText: t('billing.plan.back_to_select'),
        content: (
          <UpgradeConfirmContent>
            {lines.map((line) => (
              <Typography.Paragraph key={line}>{line}</Typography.Paragraph>
            ))}
          </UpgradeConfirmContent>
        ),
        onOk: () => resolve(true),
        onCancel: () => resolve(false)
      })
    })
  }

  async function handlePlanAction(plan: BillingPlan, actionOverride?: BillingPlanAction): Promise<void> {
    const price = getPlanPrice(plan, cycle)
    const action = actionOverride ?? price.action
    if (!purchaseEnabled || action === 'current') {
      return
    }

    if (!auth.isLoggedIn) {
      void LoginModal.show({ initialTab: 'login' })
      return
    }

    const planKey = `${plan.code}-${cycle}`
    setProcessingPlanKey(planKey)
    setOrderError(null)

    try {
      if (action === 'purchase') {
        const order = await BillingService.createOrder(plan.code, cycle)
        setPaymentRuleLines(buildPurchaseRuleLines(plan, price))
        setCurrentOrder(order)
        return
      }

      const preview = await BillingService.getUpgradePreview(plan.code, cycle)
      const ruleLines = action === 'upgrade' ? buildUpgradeRuleLines(preview) : buildRenewRuleLines(preview)
      if (action === 'upgrade') {
        const confirmed = await confirmUpgrade(preview, ruleLines)
        if (!confirmed) {
          return
        }
      }

      const result = await BillingService.upgrade(plan.code, cycle)
      if (result.order) {
        setPaymentRuleLines(ruleLines)
        setCurrentOrder(result.order)
        return
      }

      await BillingService.syncBillingState()
      setCurrentOrder(null)
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : t('billing.plan.create_order_failed'))
    } finally {
      setProcessingPlanKey(null)
    }
  }

  async function handleDayCardPurchase(dayCard: BillingDayCardProduct): Promise<void> {
    if (!purchaseEnabled) {
      return
    }

    if (!auth.isLoggedIn) {
      void LoginModal.show({ initialTab: 'login' })
      return
    }

    const planKey = `day-card-${dayCard.planCode}`
    setProcessingPlanKey(planKey)
    setOrderError(null)

    try {
      const order = await BillingService.createDayCardOrder(dayCard.planCode)
      setPaymentRuleLines(buildDayCardRuleLines(dayCard))
      setCurrentOrder(order)
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : t('billing.plan.create_day_card_failed'))
    } finally {
      setProcessingPlanKey(null)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={t('billing.plan.modal_title')}
      width={860}
      destroyOnHidden>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        {currentOrder?.payment ? (
          <PaymentOnlyView>
            <Button onClick={handleBackToPlans}>{t('billing.plan.back_to_select')}</Button>
            <PaymentPanel>
              <QRCode value={currentOrder.payment.qrCodeText} size={196} bordered={false} />
              <PaymentInfo>
                <PaymentTitleRow>
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    {currentOrder.payment.displayTitle}
                  </Typography.Title>
                  <Tag color="blue">{t('billing.plan.pending_payment')}</Tag>
                </PaymentTitleRow>
                <Typography.Text>{currentOrder.payment.displayDescription}</Typography.Text>
                <Typography.Text type="secondary">
                  {t('billing.plan.payment_help', { group: EASYIDEA_AFTER_SALES_GROUP })}
                </Typography.Text>
                <Typography.Text type="secondary">
                  {t('billing.plan.order_number', { id: currentOrder.id })}
                </Typography.Text>
              </PaymentInfo>
            </PaymentPanel>
            {paymentRuleLines.length > 0 && (
              <PaymentNotePanel>
                <PaymentNoteTitle>{t('billing.plan.payment_note_title')}</PaymentNoteTitle>
                <PaymentNoteList>
                  {paymentRuleLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </PaymentNoteList>
              </PaymentNotePanel>
            )}
            {orderError && <Alert showIcon type="error" message={orderError} />}
          </PaymentOnlyView>
        ) : (
          <>
            <HeaderRow>
              <Space size={8} wrap>
                <Segmented
                  value={purchaseMode}
                  options={[
                    { label: t('billing.plan.tab_plans'), value: 'plans' },
                    { label: t('billing.plan.tab_day_card'), value: 'day-card' }
                  ]}
                  onChange={(value) => setPurchaseMode(value as 'plans' | 'day-card')}
                />
                {purchaseMode === 'plans' && (
                  <Segmented
                    value={cycle}
                    options={[
                      { label: t('billing.plan.cycle_option_monthly'), value: 'MONTHLY' },
                      { label: t('billing.plan.cycle_option_yearly'), value: 'YEARLY' }
                    ]}
                    onChange={(value) => setCycle(value as BillingCycleValue)}
                  />
                )}
                {purchaseMode === 'plans' ? (
                  <Tag color="gold">{cycleHint}</Tag>
                ) : (
                  <Tag color="green">{t('billing.plan.tag_24h_valid')}</Tag>
                )}
              </Space>
              {purchaseMode === 'plans' && (
                <Typography.Text type="secondary">
                  {t('billing.plan.image_per_use_hint', '生图按次计费：每次生成从通用额度扣除 ¥5，无需单独购买次数')}
                </Typography.Text>
              )}
            </HeaderRow>

            {(plansLoading || !purchaseEnabled) && (
              <Alert
                showIcon
                type="info"
                message={plansLoading ? t('billing.plan.loading_config') : t('billing.payment_unavailable')}
                description={plansLoading ? t('billing.plan.loading_config_desc') : comingSoonMessage}
              />
            )}

            {currentStatusText && <Typography.Text type="secondary">{currentStatusText}</Typography.Text>}
            <Typography.Text type="secondary">
              {purchaseMode === 'day-card' ? t('billing.plan.day_card_hint') : t('billing.plan.plans_hint')}
            </Typography.Text>

            {orderError && <Alert showIcon type="error" message={orderError} />}

            {purchaseMode === 'day-card' ? (
              <DayCardGrid>
                {dayCardProducts.map((dayCard) => {
                  const planKey = `day-card-${dayCard.planCode}`

                  return (
                    <PlanCard
                      key={dayCard.planCode}
                      title={dayCard.planName}
                      extra={<Tag color={purchaseEnabled ? 'green' : undefined}>{t('billing.plan.tag_day_card')}</Tag>}>
                      <PlanCardContent>
                        <PlanFeatureStack>
                          <Typography.Title level={3} style={{ margin: 0 }}>
                            {formatMoney(dayCard.priceCny)}
                          </Typography.Title>
                          <Typography.Text>
                            {t('billing.plan.quota_label', { amount: formatMoney(dayCard.quotaCny) })}
                          </Typography.Text>
                          <Typography.Text type="secondary">
                            {t('billing.plan.expires_after_hours', { hours: dayCard.durationHours })}
                          </Typography.Text>
                          <Typography.Text type="secondary">{t('billing.plan.stack_with_plan')}</Typography.Text>
                        </PlanFeatureStack>
                        <PlanActionButton
                          type="primary"
                          block
                          disabled={!purchaseEnabled}
                          loading={processingPlanKey === planKey}
                          onClick={() => void handleDayCardPurchase(dayCard)}>
                          {getActionLabel('day_card', purchaseEnabled)}
                        </PlanActionButton>
                      </PlanCardContent>
                    </PlanCard>
                  )
                })}
              </DayCardGrid>
            ) : (
              <PlanGrid>
                {visiblePlans.map((plan) => {
                  const price = getPlanPrice(plan, cycle)
                  const isCurrent = summary?.plan?.code === plan.code && summary?.plan?.cycle === cycle
                  const isSamePlan = summary?.plan?.code === plan.code
                  const action = getEffectivePlanAction(price.action, isSamePlan, summary?.accessStatus)
                  const planKey = `${plan.code}-${cycle}`
                  const isUpgrade = action === 'upgrade'
                  const showListPrice = !isUpgrade && price.listPriceCny > price.priceCny

                  return (
                    <PlanCard
                      key={`${plan.code}-${cycle}`}
                      title={plan.name}
                      extra={
                        isCurrent ? (
                          <Tag color="blue">{t('billing.plan.tag_current')}</Tag>
                        ) : (
                          <Tag color={purchaseEnabled ? 'green' : undefined}>
                            {purchaseEnabled ? t('billing.plan.tag_purchasable') : t('billing.plan.tag_unavailable')}
                          </Tag>
                        )
                      }>
                      <PlanCardContent>
                        <PlanFeatureStack>
                          {isUpgrade && (
                            <Typography.Text type="danger">{t('billing.plan.upgrade_diff_note')}</Typography.Text>
                          )}
                          <Typography.Title level={3} style={{ margin: 0 }}>
                            {formatMoney(price.priceCny)}
                          </Typography.Title>
                          {showListPrice && (
                            <Typography.Text delete type="secondary">
                              {formatMoney(price.listPriceCny)}
                            </Typography.Text>
                          )}
                          <Typography.Text>
                            {t('billing.plan.daily_quota', { amount: formatMoney(plan.quotaCny) })}
                          </Typography.Text>
                          {isUpgrade ? (
                            <Typography.Text type="secondary">{t('billing.plan.upgrade_no_image')}</Typography.Text>
                          ) : (
                            <Typography.Text>
                              {t('billing.plan.included_image', {
                                n: price.includedImageQuota ?? 0,
                                period:
                                  cycle === 'MONTHLY' ? t('billing.plan.period_month') : t('billing.plan.period_year')
                              })}
                            </Typography.Text>
                          )}
                          {(price.firstDiscountCny ?? 0) > 0 && (
                            <Typography.Text type="secondary">
                              {cycle === 'MONTHLY'
                                ? t('billing.plan.first_month_discount')
                                : t('billing.plan.first_year_discount')}{' '}
                              -{formatMoney(price.firstDiscountCny ?? 0)}
                            </Typography.Text>
                          )}
                          {(price.trialCreditCny ?? 0) > 0 && (
                            <Typography.Text type="secondary">
                              {t('billing.plan.trial_credit')} -{formatMoney(price.trialCreditCny ?? 0)}
                            </Typography.Text>
                          )}
                          {(price.subscriptionCreditCny ?? 0) > 0 && (
                            <Typography.Text type="secondary">
                              {t('billing.plan.subscription_credit')} -{formatMoney(price.subscriptionCreditCny ?? 0)}
                            </Typography.Text>
                          )}
                        </PlanFeatureStack>
                        <PlanActionButton
                          type="primary"
                          block
                          disabled={!purchaseEnabled || action === 'current'}
                          loading={processingPlanKey === planKey}
                          onClick={() => void handlePlanAction(plan, action)}>
                          {getActionLabel(action, purchaseEnabled)}
                        </PlanActionButton>
                      </PlanCardContent>
                    </PlanCard>
                  )
                })}
              </PlanGrid>
            )}
          </>
        )}
      </Space>
    </Modal>
  )
}

const HeaderRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
`

const PlanGrid = styled.div`
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch;
`

const DayCardGrid = styled(PlanGrid)`
  grid-template-columns: repeat(3, minmax(0, 1fr));
`

const PlanCard = styled(Card)`
  height: 100%; display: flex; flex-direction: column;

  .ant-card-head { flex: 0 0 auto; }

  .ant-card-body { flex: 1; display: flex; min-height: 0; }
`

const PlanCardContent = styled.div`
  display: flex; flex-direction: column; width: 100%; min-height: 0;
`

const PlanFeatureStack = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const PlanActionButton = styled(Button)`
  margin-top: auto;
`

const PaymentOnlyView = styled.div`
  display: flex; flex-direction: column; gap: 16px;
`

const PaymentPanel = styled.div`
  display: grid; grid-template-columns: 216px minmax(0, 1fr); gap: 18px; align-items: center; padding: 16px;
  border: 1px solid rgba(22, 163, 74, 0.18); border-radius: 8px; background: rgba(22, 163, 74, 0.06);
`

const PaymentInfo = styled.div`
  display: flex; flex-direction: column; gap: 8px; min-width: 0;
`

const PaymentTitleRow = styled.div`
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
`

const PaymentNotePanel = styled.div`
  padding: 14px 16px; border: 1px solid rgba(15, 23, 42, 0.1);
  border-radius: 8px; background: rgba(15, 23, 42, 0.03);
`

const PaymentNoteTitle = styled.div`
  margin-bottom: 8px; font-size: 15px; font-weight: 600; color: var(--color-text);
`

const PaymentNoteList = styled.ul`
  margin: 0; padding-left: 18px;

  li { color: var(--color-text-2); line-height: 1.7; }
`

const UpgradeConfirmContent = styled.div`
  margin-top: 10px;

  .ant-typography { margin-bottom: 10px; color: var(--color-text-2); line-height: 1.7; }

  .ant-typography:last-child { margin-bottom: 0; }
`

export default BillingPlanModal
