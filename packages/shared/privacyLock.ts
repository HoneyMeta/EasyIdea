export type PrivacyLockOwner = {
  id: string
  email?: string | null
  phone?: string | null
  username?: string | null
}

export type PrivacyLockStatus = {
  enabled: boolean
  hasPassword: boolean
  locked: boolean
  lockedUntil?: number
  attemptsRemaining: number
  ownerUserId?: string
  ownerIdentifier?: string
  ownerIdentifierMasked?: string
}

export type PrivacyLockVerifyFailureReason = 'disabled' | 'invalid-password' | 'locked' | 'not-configured'

export type PrivacyLockVerifyResult =
  | {
      ok: true
      status: PrivacyLockStatus
    }
  | {
      ok: false
      attemptsRemaining?: number
      lockedUntil?: number
      reason: PrivacyLockVerifyFailureReason
      status: PrivacyLockStatus
    }

export type PrivacyLockSetPasswordPayload = {
  ownerIdentifier: string
  ownerUserId: string
  password: string
}

export type PrivacyLockStateChangedPayload = PrivacyLockStatus
