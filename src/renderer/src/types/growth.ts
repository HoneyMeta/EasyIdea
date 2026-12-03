export type NotificationCategory = 'POINTS' | 'INVITE' | 'FRIEND' | 'TEAM' | 'CARD' | 'COMMISSION' | 'SYSTEM'

export interface InAppNotification {
  id: string
  userId: string
  category: NotificationCategory
  title: string
  body: string
  data?: Record<string, unknown> | null
  readAt?: string | null
  clearedAt?: string | null
  createdAt: string
}

export interface NotificationSummary {
  unreadCount: number
  latest: InAppNotification[]
  serverTime: string
}

export interface ReferralSummary {
  profile: {
    inviteCode: string
    pointsBalanceMilli: number
  }
  invitedBy?: {
    id: string
    username: string
    nickname?: string | null
    avatar?: string | null
  } | null
  stats: {
    supportersCount: number
    friendsCount: number
    teamsCount: number
    availableCardsCount: number
    pendingCommissionFen: number
    availableCommissionFen: number
  }
}

export interface DayCard {
  id: string
  durationDays: number
  status: 'AVAILABLE' | 'ACTIVATED' | 'EXPIRED' | 'REVOKED'
  source: 'POINT_REDEMPTION' | 'GIFT' | 'ADMIN'
  accessStartsAt?: string | null
  accessEndsAt?: string | null
  createdAt: string
}

export interface FriendUser {
  id: string
  username: string
  nickname?: string | null
  avatar?: string | null
  email?: string | null
  phone?: string | null
  friendshipStatus?: 'NONE' | 'FRIENDS' | 'PENDING_SENT' | 'PENDING_RECEIVED'
  friendshipId?: string | null
}

export interface TeamMember {
  id: string
  userId: string
  role: 'OWNER' | 'MEMBER'
  user: FriendUser
}

export interface Team {
  id: string
  name: string
  description?: string | null
  maxMembers: number
  ownerId: string
  members: TeamMember[]
}

export interface CommissionSummary {
  pendingFen: number
  availableFen: number
  reservedFen: number
  withdrawnFen: number
  reversedFen: number
}

export interface WithdrawalAvailability {
  availableFen: number
  stepFen: number
}
