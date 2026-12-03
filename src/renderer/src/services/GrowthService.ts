import type {
  CommissionSummary,
  DayCard,
  FriendUser,
  InAppNotification,
  NotificationCategory,
  NotificationSummary,
  ReferralSummary,
  Team,
  WithdrawalAvailability
} from '@renderer/types/growth'

import AuthService, { AuthSessionExpiredError } from './AuthService'

type ApiEnvelope<T> = {
  success: boolean
  data: T
  message?: string
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await AuthService.authFetch(url, options)
  const payload = (await response.json().catch(() => ({}))) as ApiEnvelope<T>

  if (!response.ok) {
    if (response.status === 401) {
      throw new AuthSessionExpiredError(payload.message || 'Invalid or expired token')
    }
    throw new Error(payload.message || '请求失败')
  }

  return payload.data
}

async function getReferralSummary() {
  return request<ReferralSummary>('/api/referral/summary')
}

async function applyInviteCode(inviteCode: string) {
  return request('/api/referral/invite-code/apply', {
    method: 'POST',
    body: JSON.stringify({ inviteCode })
  })
}

async function getSupporters() {
  return request('/api/referral/supporters')
}

async function getPointsLedger() {
  return request('/api/referral/points-ledger?pageSize=50')
}

async function getCards() {
  return request<DayCard[]>('/api/referral/cards')
}

async function redeemCard(durationDays: 1 | 7) {
  return request<DayCard>('/api/referral/cards/redeem', {
    method: 'POST',
    body: JSON.stringify({ durationDays })
  })
}

async function activateCard(cardId: string) {
  return request(`/api/referral/cards/${cardId}/activate`, {
    method: 'POST',
    body: JSON.stringify({})
  })
}

async function giftCard(cardId: string, recipientId: string) {
  return request(`/api/referral/cards/${cardId}/gift`, {
    method: 'POST',
    body: JSON.stringify({ recipientId })
  })
}

async function getCommissions() {
  return request<{ summary: CommissionSummary; items: unknown[] }>('/api/referral/commissions?pageSize=50')
}

async function getWithdrawals() {
  return request<{ availability: WithdrawalAvailability; items: unknown[] }>('/api/referral/withdrawals')
}

async function requestWithdrawal(amountFen: number, payoutAccount?: string, note?: string) {
  return request('/api/referral/withdrawals', {
    method: 'POST',
    body: JSON.stringify({ amountFen, payoutAccount, note })
  })
}

async function listNotifications(options: { category?: NotificationCategory; unreadOnly?: boolean } = {}) {
  const params = new URLSearchParams()
  if (options.category) params.set('category', options.category)
  if (options.unreadOnly) params.set('unreadOnly', 'true')
  params.set('pageSize', '50')
  return request<{ items: InAppNotification[]; unreadCount: number }>(`/api/notifications?${params.toString()}`)
}

async function getNotificationSummary() {
  return request<NotificationSummary>('/api/notifications/summary')
}

async function markNotificationRead(id: string) {
  return request<NotificationSummary>(`/api/notifications/${id}/read`, {
    method: 'PATCH',
    body: JSON.stringify({})
  })
}

async function markAllNotificationsRead(category?: NotificationCategory) {
  return request<NotificationSummary>('/api/notifications/read-all', {
    method: 'POST',
    body: JSON.stringify({ category })
  })
}

async function clearNotifications(category?: NotificationCategory) {
  return request<NotificationSummary>('/api/notifications', {
    method: 'DELETE',
    body: JSON.stringify({ category })
  })
}

async function listFriends() {
  return request('/api/friends')
}

async function listFriendRequests() {
  return request('/api/friends/requests')
}

async function searchFriends(q: string) {
  return request<FriendUser[]>(`/api/friends/search?q=${encodeURIComponent(q)}`)
}

async function requestFriend(targetUserId: string) {
  return request('/api/friends/requests', {
    method: 'POST',
    body: JSON.stringify({ targetUserId })
  })
}

async function respondFriendRequest(id: string, accept: boolean) {
  return request(`/api/friends/requests/${id}/respond`, {
    method: 'POST',
    body: JSON.stringify({ accept })
  })
}

async function listTeams() {
  return request<Team[]>('/api/teams')
}

async function createTeam(name: string, description?: string) {
  return request<Team>('/api/teams', {
    method: 'POST',
    body: JSON.stringify({ name, description })
  })
}

async function inviteTeamMember(teamId: string, userId: string) {
  return request(`/api/teams/${teamId}/members`, {
    method: 'POST',
    body: JSON.stringify({ userId })
  })
}

const GrowthService = {
  getReferralSummary,
  applyInviteCode,
  getSupporters,
  getPointsLedger,
  getCards,
  redeemCard,
  activateCard,
  giftCard,
  getCommissions,
  getWithdrawals,
  requestWithdrawal,
  listNotifications,
  getNotificationSummary,
  markNotificationRead,
  markAllNotificationsRead,
  clearNotifications,
  listFriends,
  listFriendRequests,
  searchFriends,
  requestFriend,
  respondFriendRequest,
  listTeams,
  createTeam,
  inviteTeamMember
}

export default GrowthService
