export type EasyIdeaMode = 'personal' | 'enterprise'

export type EnterpriseActivationStatus = 'inactive' | 'active' | 'unbound'

export type EnterpriseLicenseStatus = 'none' | 'active' | 'expired' | 'disabled' | 'revoked' | 'seat_released'

export type EnterpriseRole = 'OWNER' | 'ADMIN' | 'MEMBER'
export type EnterpriseInviteIdentifierType = 'PHONE' | 'EMAIL'
export type EnterpriseInviteStatus = 'PENDING' | 'BOUND' | 'REVOKED'

export interface EnterpriseManagedModel {
  id: string
  name: string
  provider: string
  group: string
  description?: string | null
  ownedBy: string
  endpoint_type?: string
  supported_endpoint_types?: string[]
  capabilities?: Array<{ type: string; isUserSelected?: boolean }>
  maxContextTokens?: number
  contextWindow?: number
  context_window?: number
  max_context_tokens?: number
  supported_text_delta?: boolean
}

export interface EnterpriseOrganizationSummary {
  id: string
  name: string
  slug: string | null
  role: EnterpriseRole
  seatLimit: number
  activeSeatCount: number
  planCode: string
  planName: string
  quotaFen: number
  imageQuotaPoolTotal: number
  imageQuotaPoolAllocated: number
  imageQuotaPoolRemaining: number
  monthlyIncludedImageQuotaPerSeat: number
}

export interface EnterpriseSeatBinding {
  bindingId: string
  memberId: string | null
  licenseId: string
  licenseMasked: string
  status: string
  boundAt: string
  releasedAt: string | null
}

export interface EnterpriseState {
  easyideaMode: EasyIdeaMode
  activationStatus: EnterpriseActivationStatus
  licenseStatus: EnterpriseLicenseStatus
  organizationSummary: EnterpriseOrganizationSummary | null
  seatBinding: EnterpriseSeatBinding | null
  managedModels: EnterpriseManagedModel[]
  expiresAt: string | null
  activatedAt: string | null
  loading: boolean
  lastSyncedAt: string | null
}

export interface EnterpriseUsageSummary {
  dayKey: string
  usedFen: number
  quotaFen: number
  remainingFen: number
  usagePercent: number
}

export interface EnterpriseMember {
  id: string
  userId: string
  username: string
  phone: string | null
  email: string | null
  role: EnterpriseRole
  alias: string | null
  note: string | null
  joinedAt: string
  lastBoundAt: string | null
  activeSeatBindingId: string | null
  boundAt: string | null
  imageQuota?: EnterpriseMemberImageQuotaSummary
}

export interface EnterpriseMemberImageQuotaSummary {
  remaining: number
  totalGranted: number
  used: number
  includedRemaining: number
  allocatedRemaining: number
  monthlyIncluded: number
}

export interface EnterpriseMemberInvite {
  id: string
  identifier: string
  identifierType: EnterpriseInviteIdentifierType
  role: EnterpriseRole
  alias: string | null
  note: string | null
  status: EnterpriseInviteStatus
  userId: string | null
  boundAt: string | null
  revokedAt: string | null
  createdAt: string
}

export interface EnterpriseMembersResult {
  organization: EnterpriseOrganizationSummary
  members: EnterpriseMember[]
  invites: EnterpriseMemberInvite[]
  imageQuotaPool: EnterpriseOrganizationImageQuotaPoolSummary
}

export interface EnterpriseOrganizationImageQuotaPoolSummary {
  total: number
  allocated: number
  remaining: number
  monthlyIncludedPerSeat: number
  monthKey: string
}
