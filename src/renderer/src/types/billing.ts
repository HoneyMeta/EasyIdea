export type BillingCycleValue = 'MONTHLY' | 'YEARLY'
export type BillingPlanCodeValue = 'MINIMAL' | 'EXPERIENCE' | 'STARTER' | 'ADVANCED' | 'ULTIMATE'
export type BillingPlanAction = 'purchase' | 'upgrade' | 'renew' | 'current' | 'day_card'

export interface BillingPlanPrice {
  cycle: BillingCycleValue
  listPriceCny: number
  priceCny: number
  firstDiscountPriceCny: number
  firstDiscountCny?: number
  trialCreditCny?: number
  subscriptionCreditCny?: number
  creditCny?: number
  discountRate: number
  includedImageQuota?: number
  remainingDays?: number
  currentMonthlyPriceCny?: number
  targetMonthlyPriceCny?: number
  currentRemainingValueCny?: number
  targetRemainingValueCny?: number
  resetTodayUsage?: boolean
  currentEndsAt?: string
  renewalEndsAt?: string
  action: BillingPlanAction
}

export interface BillingPlan {
  code: BillingPlanCodeValue
  name: string
  rank: number
  quotaCny: number
  monthly: BillingPlanPrice
  yearly: BillingPlanPrice
}

export interface BillingPlansData {
  defaultCycle: BillingCycleValue
  firstDiscountEligible: boolean
  purchaseEnabled: boolean
  purchaseMessage: string
  dayCards: BillingDayCardProduct[]
  plans: BillingPlan[]
}

export interface BillingDayCardProduct {
  planCode: BillingPlanCodeValue
  planName: string
  priceCny: number
  quotaCny: number
  durationHours: number
}

export interface BillingSummaryPlan {
  code: BillingPlanCodeValue
  name: string
  cycle: BillingCycleValue
  priceCny: number
  startedAt: string
  endsAt: string
  scheduledChange: {
    planCode: BillingPlanCodeValue
    planName: string
    cycle: BillingCycleValue
    priceCny: number | null
    quotaCny: number | null
  } | null
}

export interface BillingSummaryTrial {
  status: 'active' | 'blocked' | 'expired' | 'inactive'
  dailyQuotaCny: number
  endsAt: string | null
}

/** 生图按次计费单价（元/次）：托管生图模型不再有独立额度，每次生成从通用额度扣除该金额 */
export const IMAGE_GENERATION_PRICE_CNY = 5

export interface BillingDailyQuotaResetState {
  canResetToday: boolean
  hasResetToday: boolean
  reason: string | null
  costDays: number
  nextAvailableAt: string
  lastResetAt: string | null
  remainingDaysAfterReset?: number
}

export interface BillingDayCardQuotaGrant {
  id: string
  planCode: BillingPlanCodeValue
  planName: string
  quotaCny: number
  usedCny: number
  remainingCny: number
  expiresAt: string
}

export interface BillingDayCardQuotaSummary {
  active: boolean
  totalQuotaCny: number
  usedCny: number
  remainingCny: number
  expiresAt: string | null
  grants: BillingDayCardQuotaGrant[]
}

export interface BillingSummary {
  accessStatus: 'trial' | 'subscription' | 'day_card' | 'inactive' | 'risk_blocked'
  riskBlocked: boolean
  riskMessage: string | null
  canUseEasyIdea: boolean
  todayUsedCny: number
  todayLimitCny: number
  displayUsedCny: number
  displayLimitCny: number
  usagePercent: number
  cycleUsedCny: number
  cycleLimitCny: number
  trialRemainingDays: number
  trialEndsAt: string | null
  accessEndsAt?: string | null
  accessRemainingDays?: number
  expiryWarning?: boolean
  dailyQuotaReset?: BillingDailyQuotaResetState
  dayCardQuota?: BillingDayCardQuotaSummary
  plan: BillingSummaryPlan | null
  trial: BillingSummaryTrial | null
  imageQuota?: {
    remaining: number
    totalGranted: number
    used: number
    includedRemaining: number
    purchasedRemaining: number
    unitPriceFen: number
    purchaseEnabled: boolean
  }
}

export interface BillingDayCardOrderInfo {
  planCode: BillingPlanCodeValue
  planName: string
  quotaCny: number
  durationHours: number
  expiresAt: string | null
}

export interface BillingOrderPayment {
  provider: 'MOCK' | 'WECHAT_NATIVE'
  sessionId: string
  qrCodeText: string
  displayTitle: string
  displayDescription: string
  expiresAt: string
}

export interface BillingOrder {
  id: string
  status: string
  type: string
  planCode: BillingPlanCodeValue
  cycle: BillingCycleValue
  imageQuotaQuantity?: number | null
  action?: BillingPlanAction
  payableCny: number
  listPriceCny: number
  discountCny: number
  creditCny: number
  payment?: BillingOrderPayment
  dayCard?: BillingDayCardOrderInfo
}

export interface BillingUpgradePreview {
  mode: 'immediate' | 'scheduled'
  action?: BillingPlanAction
  currentPlanName: string
  targetPlanName: string
  currentCycle: BillingCycleValue
  targetCycle: BillingCycleValue
  remainingValueCny: number
  creditCny: number
  payableCny: number
  firstDiscountCny?: number
  trialCreditCny?: number
  subscriptionCreditCny?: number
  remainingDays?: number
  currentMonthlyPriceCny?: number
  targetMonthlyPriceCny?: number
  currentRemainingValueCny?: number
  targetRemainingValueCny?: number
  currentEndsAt?: string
  renewalEndsAt?: string
  resetTodayUsage?: boolean
  effectiveAt: string
}
