import LoginModal from '@renderer/components/Auth/LoginModal'
import GrowthService from '@renderer/services/GrowthService'
import { useAppSelector } from '@renderer/store'
import type { DayCard, FriendUser, ReferralSummary } from '@renderer/types/growth'
import { App, Button, Empty, Form, Input, List, Modal, Progress, Select, Space, Tag } from 'antd'
import {
  ArrowLeft,
  CheckCircle,
  Clock,
  Coins,
  Copy,
  Gift,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Ticket,
  UserPlus,
  Users
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import styled from 'styled-components'

const DAY_CARD_OPTIONS: Array<{ durationDays: 1 | 7; costMilli: number }> = [
  {
    durationDays: 1,
    costMilli: 1_000_000
  },
  {
    durationDays: 7,
    costMilli: 6_800_000
  }
]

const formatPoints = (milli?: number) => {
  const value = (milli ?? 0) / 1000
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '')
}

const date = (value?: string | null) => (value ? new Date(value).toLocaleString('zh-CN') : '-')

function forceGrowthSurfaceRefresh(target: HTMLElement | null) {
  const refreshTarget = target ?? (document.getElementById('root') as HTMLElement | null) ?? document.body
  const previousDisplay = refreshTarget.style.display

  refreshTarget.style.display = 'none'
  void refreshTarget.offsetHeight
  refreshTarget.style.display = previousDisplay

  document.body.getBoundingClientRect()
  window.dispatchEvent(new Event('resize'))
}

type SupporterItem = {
  id: string
  createdAt: string
  rewardStatus?: 'PENDING' | 'AWARDED' | 'REJECTED'
  inviterBonusMilli?: number
  invitee?: FriendUser & {
    createdAt?: string
    activityDays?: Array<{
      dayKey?: string
      lastSeenAt?: string
    }>
  }
}

type FriendshipItem = {
  id?: string
  requester?: FriendUser | null
  addressee?: FriendUser | null
  userA?: FriendUser | null
  userB?: FriendUser | null
}

type FriendRequestItem = FriendshipItem & {
  requesterId?: string
  addresseeId?: string
}

const getFriendUser = (item: unknown, currentUserId: string): FriendUser | null => {
  const directUser = item as FriendUser
  if (directUser?.id && directUser.username) {
    return directUser.id === currentUserId ? null : directUser
  }

  const friendship = item as FriendshipItem
  const candidates = [friendship.userA, friendship.userB, friendship.requester, friendship.addressee].filter(
    Boolean
  ) as FriendUser[]

  if (!currentUserId) {
    return candidates[0] ?? null
  }

  return candidates.find((user) => user.id !== currentUserId) ?? null
}

const isIncomingFriendRequest = (item: unknown, currentUserId: string): boolean => {
  const request = item as FriendRequestItem
  return Boolean(
    request?.id && currentUserId && request.addresseeId === currentUserId && request.requesterId !== currentUserId
  )
}

const getFriendIdentityText = (user: FriendUser): string => {
  return user.email || user.phone || user.username
}

const CARD_STATUS_KEY: Record<DayCard['status'], string> = {
  AVAILABLE: 'growth.card_status_available',
  ACTIVATED: 'growth.card_status_activated',
  EXPIRED: 'growth.card_status_expired',
  REVOKED: 'growth.card_status_revoked'
}

const CARD_SOURCE_KEY: Record<DayCard['source'], string> = {
  POINT_REDEMPTION: 'growth.card_source_point_redemption',
  GIFT: 'growth.card_source_gift',
  ADMIN: 'growth.card_source_admin'
}

const GrowthCenterPage = () => {
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const authUser = useAppSelector((state) => state.auth.user)
  const location = useLocation()
  const [view, setView] = useState<'overview' | 'redeem'>('overview')
  const [loading, setLoading] = useState(false)
  const [friendSearchLoading, setFriendSearchLoading] = useState(false)
  const [requestingFriendId, setRequestingFriendId] = useState<string | null>(null)
  const [redeemingDuration, setRedeemingDuration] = useState<1 | 7 | null>(null)
  const [summary, setSummary] = useState<ReferralSummary | null>(null)
  const [cards, setCards] = useState<DayCard[]>([])
  const [friends, setFriends] = useState<unknown[]>([])
  const [friendRequests, setFriendRequests] = useState<unknown[]>([])
  const [friendSearch, setFriendSearch] = useState<FriendUser[]>([])
  const [supporters, setSupporters] = useState<SupporterItem[]>([])
  const [inviteForm] = Form.useForm()
  const [friendForm] = Form.useForm()
  const { message, modal } = App.useApp()
  const { t } = useTranslation()
  const pageRef = useRef<HTMLDivElement | null>(null)
  const friendRequestsRef = useRef<HTMLDivElement | null>(null)
  const lastFriendRequestFocusRef = useRef('')
  const refreshTimersRef = useRef<number[]>([])

  const queueGrowthSurfaceRefresh = useCallback((delay: number) => {
    const timer = window.setTimeout(() => {
      refreshTimersRef.current = refreshTimersRef.current.filter((item) => item !== timer)
      forceGrowthSurfaceRefresh(pageRef.current)
    }, delay)
    refreshTimersRef.current.push(timer)
  }, [])

  const refresh = useCallback(async () => {
    if (!isLoggedIn) return
    setLoading(true)
    try {
      const [nextSummary, nextCards, nextFriends, nextRequests, nextSupporters] = await Promise.all([
        GrowthService.getReferralSummary(),
        GrowthService.getCards(),
        GrowthService.listFriends(),
        GrowthService.listFriendRequests(),
        GrowthService.getSupporters()
      ])
      setSummary(nextSummary)
      setCards(nextCards)
      setFriends(Array.isArray(nextFriends) ? nextFriends : [])
      setFriendRequests(Array.isArray(nextRequests) ? nextRequests : [])
      setSupporters(Array.isArray(nextSupporters) ? (nextSupporters as SupporterItem[]) : [])
    } finally {
      setLoading(false)
    }
  }, [isLoggedIn])

  useEffect(() => {
    if (isLoggedIn) {
      void refresh()
    }
  }, [isLoggedIn, refresh])

  useEffect(
    () => () => {
      refreshTimersRef.current.forEach((timer) => window.clearTimeout(timer))
      refreshTimersRef.current = []
    },
    []
  )

  useLayoutEffect(() => {
    if (view !== 'redeem') {
      return
    }

    forceGrowthSurfaceRefresh(pageRef.current)
    queueGrowthSurfaceRefresh(32)
    queueGrowthSurfaceRefresh(96)
  }, [queueGrowthSurfaceRefresh, view])

  const inviteCode = summary?.profile.inviteCode || ''
  const pointsBalanceMilli = summary?.profile.pointsBalanceMilli ?? 0
  const nextCardNeedMilli = Math.max(0, DAY_CARD_OPTIONS[0].costMilli - pointsBalanceMilli)
  const nextCardProgress = Math.min(100, Math.round((pointsBalanceMilli / DAY_CARD_OPTIONS[0].costMilli) * 100))
  const availableCards = cards.filter((card) => card.status === 'AVAILABLE')
  const inviteRewardPointsMilli = supporters
    .filter((item) => item.rewardStatus !== 'REJECTED')
    .reduce((sum, item) => sum + (item.inviterBonusMilli ?? 0), 0)

  const partnerPreview = useMemo(() => supporters.slice(0, 6), [supporters])
  const friendList = useMemo(
    () =>
      friends
        .map((item) => getFriendUser(item, authUser?.id || ''))
        .filter((user): user is FriendUser => Boolean(user)),
    [authUser?.id, friends]
  )
  const incomingFriendRequests = useMemo(
    () => friendRequests.filter((item) => isIncomingFriendRequest(item, authUser?.id || '')),
    [authUser?.id, friendRequests]
  )
  const friendRequestFocus = useMemo(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('focus') !== 'friend-requests') {
      return null
    }

    return {
      key: `${location.key}:${location.search}`,
      friendshipId: params.get('friendshipId') || ''
    }
  }, [location.key, location.search])

  useEffect(() => {
    if (!friendRequestFocus || loading || lastFriendRequestFocusRef.current === friendRequestFocus.key) {
      return
    }

    lastFriendRequestFocusRef.current = friendRequestFocus.key
    window.setTimeout(() => {
      friendRequestsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 80)
  }, [friendRequestFocus, incomingFriendRequests.length, loading])

  if (!isLoggedIn) {
    return (
      <Page>
        <CenteredEmpty>
          <Empty description={t('growth.login_to_view')}>
            <Button type="primary" onClick={() => void LoginModal.show()}>
              {t('growth.login_register')}
            </Button>
          </Empty>
        </CenteredEmpty>
      </Page>
    )
  }

  const copyInviteCode = async () => {
    await navigator.clipboard.writeText(inviteCode)
    message.success(t('growth.invite_code_copied'))
  }

  const copyInviteMessage = async () => {
    await navigator.clipboard.writeText(
      [
        t('growth.invite_message_line1', { code: inviteCode }),
        '',
        t('growth.invite_message_line2'),
        '',
        t('growth.invite_message_line3'),
        '',
        t('growth.invite_message_line4')
      ].join('\n')
    )
    message.success(t('growth.invite_message_copied'))
  }

  const applyInviteCode = async () => {
    const values = await inviteForm.validateFields()
    try {
      await GrowthService.applyInviteCode(values.inviteCode)
      message.success(t('growth.invite_apply_success'))
      inviteForm.resetFields()
      await refresh()
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : t('growth.invite_apply_failed')
      if (errorMessage.includes('当前账号不能填写邀请码')) {
        modal.warning({
          title: t('growth.invite_apply_unable_title'),
          content: errorMessage
        })
        return
      }

      message.error(errorMessage)
    }
  }

  const openRedeemView = () => {
    if (view === 'redeem') {
      return
    }

    setView('redeem')
    queueGrowthSurfaceRefresh(0)
    queueGrowthSurfaceRefresh(64)
  }

  const redeemCard = async (durationDays: 1 | 7) => {
    setRedeemingDuration(durationDays)
    try {
      await GrowthService.redeemCard(durationDays)
      message.success(t('growth.redeem_success'))
      await refresh()
    } finally {
      setRedeemingDuration(null)
    }
  }

  const activateCard = async (cardId: string) => {
    await GrowthService.activateCard(cardId)
    message.success(t('growth.activate_success'))
    await refresh()
  }

  const searchFriends = async () => {
    const values = await friendForm.validateFields()
    setFriendSearchLoading(true)
    try {
      setFriendSearch(await GrowthService.searchFriends(values.query))
    } finally {
      setFriendSearchLoading(false)
    }
  }

  const focusFriendRequests = async () => {
    await refresh()
    window.setTimeout(() => {
      friendRequestsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 60)
  }

  const requestSearchedFriend = async (user: FriendUser) => {
    setRequestingFriendId(user.id)
    try {
      await GrowthService.requestFriend(user.id)
      message.success(t('growth.friend_request_sent'))
      setFriendSearch((items) =>
        items.map((item) => (item.id === user.id ? { ...item, friendshipStatus: 'PENDING_SENT' as const } : item))
      )
      await refresh()
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('growth.friend_request_failed'))
      await refresh()
    } finally {
      setRequestingFriendId(null)
    }
  }

  if (view === 'redeem') {
    return (
      <Page ref={pageRef}>
        <TopBar>
          <div>
            <BackButton type="button" onClick={() => setView('overview')}>
              <ArrowLeft size={16} />
              {t('growth.my_invite_code')}
            </BackButton>
            <PageTitle>{t('growth.points_redeem')}</PageTitle>
            <PageSubtitle>{t('growth.points_redeem_subtitle')}</PageSubtitle>
          </div>
          <Button icon={<RefreshCw size={16} />} loading={loading} onClick={() => void refresh()}>
            {t('growth.refresh')}
          </Button>
        </TopBar>

        <RedeemLayout>
          <ExchangePanel>
            <PanelHeader>
              <div>
                <PanelEyebrow>{t('growth.current_points')}</PanelEyebrow>
                <BalanceLine>{formatPoints(pointsBalanceMilli)}</BalanceLine>
              </div>
              <Coins size={34} />
            </PanelHeader>
            <Progress
              percent={nextCardProgress}
              showInfo={false}
              strokeColor="#2563eb"
              trailColor="rgba(37, 99, 235, 0.12)"
            />
            <HintText>
              {nextCardNeedMilli > 0
                ? t('growth.points_need_for_1day', { points: formatPoints(nextCardNeedMilli) })
                : t('growth.can_redeem_1day')}
            </HintText>
          </ExchangePanel>

          <ExchangeOptions>
            {DAY_CARD_OPTIONS.map((option) => {
              const canRedeem = pointsBalanceMilli >= option.costMilli
              return (
                <ExchangeOption key={option.durationDays}>
                  <ExchangeIcon>
                    <Ticket size={22} />
                  </ExchangeIcon>
                  <div>
                    <ExchangeTitle>{t(`growth.card_${option.durationDays}_title`)}</ExchangeTitle>
                    <ExchangeDesc>{t(`growth.card_${option.durationDays}_desc`)}</ExchangeDesc>
                    <ExchangeCost>{t('growth.points_unit', { points: formatPoints(option.costMilli) })}</ExchangeCost>
                  </div>
                  <Button
                    type={canRedeem ? 'primary' : 'default'}
                    disabled={!canRedeem || redeemingDuration !== null}
                    loading={redeemingDuration === option.durationDays}
                    onClick={() => void redeemCard(option.durationDays)}>
                    {t('growth.redeem_now')}
                  </Button>
                </ExchangeOption>
              )
            })}
          </ExchangeOptions>
        </RedeemLayout>

        <ContentGrid>
          <SectionPanel>
            <SectionTitle>{t('growth.my_cards')}</SectionTitle>
            <CardList
              cards={cards}
              friends={friendList}
              currentUserId={authUser?.id || ''}
              onActivate={activateCard}
              onGift={openGiftModal}
            />
          </SectionPanel>
          <SectionPanel>
            <SectionTitle>{t('growth.rules_title')}</SectionTitle>
            <RuleSteps>
              <RuleItem>
                <CheckCircle size={18} />
                <span>{t('growth.rule_apply_code')}</span>
              </RuleItem>
              <RuleItem>
                <Users size={18} />
                <span>{t('growth.rule_invite_tiers')}</span>
              </RuleItem>
              <RuleItem>
                <Sparkles size={18} />
                <span>{t('growth.rule_invite_tail')}</span>
              </RuleItem>
              <RuleItem>
                <Clock size={18} />
                <span>{t('growth.rule_reward_timing')}</span>
              </RuleItem>
              <RuleItem>
                <Shield size={18} />
                <span>{t('growth.rule_activation')}</span>
              </RuleItem>
            </RuleSteps>
          </SectionPanel>
        </ContentGrid>
      </Page>
    )
  }

  return (
    <Page ref={pageRef}>
      <TopBar>
        <div>
          <PageTitle>{t('growth.my_invite_code')}</PageTitle>
          <PageSubtitle>{t('growth.overview_subtitle')}</PageSubtitle>
        </div>
        <Button icon={<RefreshCw size={16} />} loading={loading} onClick={() => void refresh()}>
          {t('growth.refresh')}
        </Button>
      </TopBar>

      <HeroGrid>
        <InvitePanel>
          <HeroLabel>{t('growth.my_invite_code')}</HeroLabel>
          <InviteCodeText>{inviteCode}</InviteCodeText>
          <InviteActions>
            <Button type="primary" icon={<Copy size={16} />} onClick={() => void copyInviteCode()}>
              {t('growth.copy_invite_code')}
            </Button>
            <Button icon={<UserPlus size={16} />} onClick={() => void copyInviteMessage()}>
              {t('growth.copy_invite_message')}
            </Button>
          </InviteActions>
          <InviteExplain>{t('growth.invite_explain')}</InviteExplain>
        </InvitePanel>

        <PointsPanel>
          <PanelHeader>
            <div>
              <HeroLabel>{t('growth.points_balance')}</HeroLabel>
              <PointBalance>{formatPoints(pointsBalanceMilli)}</PointBalance>
            </div>
            <Button type="primary" icon={<Ticket size={16} />} onClick={openRedeemView}>
              {t('growth.redeem')}
            </Button>
          </PanelHeader>
          <Progress
            percent={nextCardProgress}
            showInfo={false}
            strokeColor="#2563eb"
            trailColor="rgba(37, 99, 235, 0.12)"
          />
          <HintText>
            {nextCardNeedMilli > 0
              ? t('growth.points_need_short', { points: formatPoints(nextCardNeedMilli) })
              : t('growth.can_redeem_1day')}
          </HintText>
          <MiniRules>
            <span>{t('growth.mini_rule_1day')}</span>
            <span>{t('growth.mini_rule_7day')}</span>
          </MiniRules>
        </PointsPanel>
      </HeroGrid>

      <MetricRow>
        <MetricCard>
          <MetricValue>{supporters.length}</MetricValue>
          <MetricLabel>{t('growth.metric_partners')}</MetricLabel>
        </MetricCard>
        <MetricCard>
          <MetricValue>{formatPoints(inviteRewardPointsMilli)}</MetricValue>
          <MetricLabel>{t('growth.metric_reward_points')}</MetricLabel>
        </MetricCard>
        <MetricCard>
          <MetricValue>{summary?.stats.friendsCount ?? 0}</MetricValue>
          <MetricLabel>{t('growth.metric_friends')}</MetricLabel>
        </MetricCard>
        <MetricCard>
          <MetricValue>{availableCards.length}</MetricValue>
          <MetricLabel>{t('growth.metric_available_cards')}</MetricLabel>
        </MetricCard>
      </MetricRow>

      <ContentGrid>
        <SectionPanel>
          <SectionHeader>
            <div>
              <SectionTitle>{t('growth.apply_code_title')}</SectionTitle>
              <SectionDesc>{t('growth.apply_code_desc')}</SectionDesc>
            </div>
          </SectionHeader>
          {summary?.invitedBy ? (
            <DoneBox>
              {t('growth.apply_code_done', { name: summary.invitedBy.nickname || summary.invitedBy.username })}
            </DoneBox>
          ) : (
            <Form form={inviteForm} layout="vertical" onFinish={applyInviteCode}>
              <InviteInputRow>
                <Form.Item name="inviteCode" rules={[{ required: true, message: t('growth.invite_code_required') }]}>
                  <Input size="large" placeholder={t('growth.invite_code_placeholder')} />
                </Form.Item>
                <Button size="large" type="primary" htmlType="submit" icon={<Sparkles size={16} />}>
                  {t('growth.claim_150_points')}
                </Button>
              </InviteInputRow>
            </Form>
          )}
        </SectionPanel>

        <SectionPanel>
          <SectionHeader>
            <div>
              <SectionTitle>{t('growth.partners_title')}</SectionTitle>
              <SectionDesc>{t('growth.partners_desc')}</SectionDesc>
            </div>
          </SectionHeader>
          {partnerPreview.length === 0 ? (
            <SoftEmpty>{t('growth.partners_empty')}</SoftEmpty>
          ) : (
            <PartnerList>
              {partnerPreview.map((item) => (
                <PartnerRow key={item.id}>
                  <PartnerAvatar>
                    {(item.invitee?.nickname || item.invitee?.username || '?').slice(0, 1).toUpperCase()}
                  </PartnerAvatar>
                  <div>
                    <PartnerName>
                      {item.invitee?.nickname || item.invitee?.username || t('growth.partner_default_name')}
                    </PartnerName>
                    <PartnerMeta>
                      {t('growth.partner_meta', {
                        joined: date(item.createdAt),
                        lastSeen: date(item.invitee?.activityDays?.[0]?.lastSeenAt)
                      })}
                    </PartnerMeta>
                  </div>
                  <Tag
                    color={
                      item.rewardStatus === 'REJECTED'
                        ? 'default'
                        : item.rewardStatus === 'PENDING'
                          ? 'processing'
                          : 'success'
                    }>
                    {item.rewardStatus === 'REJECTED'
                      ? t('growth.reward_not_awarded')
                      : item.rewardStatus === 'PENDING'
                        ? t('growth.reward_pending')
                        : t('growth.reward_awarded')}
                  </Tag>
                </PartnerRow>
              ))}
            </PartnerList>
          )}
        </SectionPanel>
      </ContentGrid>

      <LowerGrid>
        <SectionPanel>
          <SectionHeader>
            <div>
              <SectionTitle>{t('growth.friends_title')}</SectionTitle>
              <SectionDesc>{t('growth.friends_desc')}</SectionDesc>
            </div>
          </SectionHeader>
          <FriendList friends={friendList} />
          <SectionMiniTitle>{t('growth.search_add_friend')}</SectionMiniTitle>
          <Form form={friendForm} layout="inline" onFinish={searchFriends}>
            <Form.Item name="query" rules={[{ required: true, message: t('growth.search_keyword_required') }]}>
              <Input placeholder={t('growth.search_placeholder')} />
            </Form.Item>
            <Button htmlType="submit" icon={<Search size={16} />} loading={friendSearchLoading}>
              {t('common.search')}
            </Button>
          </Form>
          <CompactList
            dataSource={friendSearch}
            locale={{ emptyText: t('growth.search_results_hint') }}
            renderItem={(user) => (
              <List.Item
                actions={[
                  <FriendSearchAction
                    key="action"
                    user={user}
                    loading={requestingFriendId === user.id}
                    onRequest={requestSearchedFriend}
                    onFocusRequests={focusFriendRequests}
                  />
                ]}>
                <List.Item.Meta
                  avatar={
                    <PartnerAvatar>{(user.nickname || user.username || '?').slice(0, 1).toUpperCase()}</PartnerAvatar>
                  }
                  title={
                    <FriendSearchTitle>
                      <span>{user.nickname || user.username}</span>
                      <FriendSearchStatusTag status={user.friendshipStatus} />
                    </FriendSearchTitle>
                  }
                  description={
                    <FriendSearchMeta>
                      <span>{getFriendIdentityText(user)}</span>
                      {user.email && user.email !== user.username && (
                        <span>{t('growth.username_label', { username: user.username })}</span>
                      )}
                    </FriendSearchMeta>
                  }
                />
              </List.Item>
            )}
          />
          <FriendRequestsAnchor ref={friendRequestsRef} id="friend-requests">
            <RequestList
              requests={incomingFriendRequests}
              highlightedRequestId={friendRequestFocus?.friendshipId || ''}
              onRespond={async (id, accept) => {
                await GrowthService.respondFriendRequest(id, accept)
                message.success(accept ? t('growth.friend_request_accepted') : t('growth.friend_request_rejected'))
                await refresh()
              }}
            />
          </FriendRequestsAnchor>
        </SectionPanel>
      </LowerGrid>
    </Page>
  )

  function openGiftModal(cardId: string) {
    let recipientId = ''
    Modal.confirm({
      title: t('growth.gift_card_title'),
      content: (
        <Select
          showSearch
          style={{ width: '100%' }}
          placeholder={t('growth.select_friend_placeholder')}
          onChange={(value) => {
            recipientId = value
          }}
          options={friendList.map((user) => {
            return {
              value: user?.id,
              label: user?.nickname || user?.username
            }
          })}
        />
      ),
      onOk: async () => {
        if (!recipientId) {
          message.warning(t('growth.select_friend_required'))
          return Promise.reject()
        }
        await GrowthService.giftCard(cardId, recipientId)
        message.success(t('growth.gift_success'))
        await refresh()
      }
    })
  }
}

const CardList = ({
  cards,
  friends,
  currentUserId,
  onActivate,
  onGift
}: {
  cards: DayCard[]
  friends: FriendUser[]
  currentUserId: string
  onActivate: (cardId: string) => Promise<void>
  onGift: (cardId: string) => void
}) => {
  const { t } = useTranslation()

  if (cards.length === 0) {
    return <SoftEmpty>{t('growth.cards_empty')}</SoftEmpty>
  }

  return (
    <CardStack>
      {cards.map((card) => (
        <DayCardItem key={card.id}>
          <DayCardMain>
            <Ticket size={18} />
            <div>
              <DayCardTitle>{t('growth.day_card_title', { days: card.durationDays })}</DayCardTitle>
              <DayCardMeta>
                {t('growth.day_card_meta', {
                  source: t(CARD_SOURCE_KEY[card.source]),
                  status: t(CARD_STATUS_KEY[card.status]),
                  created: date(card.createdAt)
                })}
              </DayCardMeta>
              {card.accessEndsAt && (
                <DayCardMeta>{t('growth.day_card_access_until', { time: date(card.accessEndsAt) })}</DayCardMeta>
              )}
            </div>
          </DayCardMain>
          {card.status === 'AVAILABLE' && (
            <Space>
              <Button type="primary" onClick={() => void onActivate(card.id)}>
                {t('growth.activate')}
              </Button>
              <Button
                disabled={friends.length === 0 || !currentUserId}
                icon={<Gift size={15} />}
                onClick={() => onGift(card.id)}>
                {t('growth.gift')}
              </Button>
            </Space>
          )}
        </DayCardItem>
      ))}
    </CardStack>
  )
}

const FriendSearchStatusTag = ({ status }: { status?: FriendUser['friendshipStatus'] }) => {
  const { t } = useTranslation()

  if (status === 'FRIENDS') {
    return <Tag color="blue">{t('growth.status_friends')}</Tag>
  }

  if (status === 'PENDING_SENT') {
    return <Tag color="processing">{t('growth.status_pending_sent')}</Tag>
  }

  if (status === 'PENDING_RECEIVED') {
    return <Tag color="warning">{t('growth.status_pending_received')}</Tag>
  }

  return null
}

const FriendSearchAction = ({
  user,
  loading,
  onRequest,
  onFocusRequests
}: {
  user: FriendUser
  loading?: boolean
  onRequest: (user: FriendUser) => Promise<void>
  onFocusRequests: () => Promise<void>
}) => {
  const { t } = useTranslation()

  if (user.friendshipStatus === 'FRIENDS') {
    return <Button disabled>{t('growth.status_friends')}</Button>
  }

  if (user.friendshipStatus === 'PENDING_SENT') {
    return <Button disabled>{t('growth.status_pending_sent')}</Button>
  }

  if (user.friendshipStatus === 'PENDING_RECEIVED') {
    return <Button onClick={() => void onFocusRequests()}>{t('growth.status_pending_handle')}</Button>
  }

  return (
    <Button loading={loading} onClick={() => void onRequest(user)}>
      {t('growth.request_friend')}
    </Button>
  )
}

const RequestList = ({
  requests,
  highlightedRequestId,
  onRespond
}: {
  requests: unknown[]
  highlightedRequestId?: string
  onRespond: (id: string, accept: boolean) => Promise<void>
}) => {
  const { t } = useTranslation()

  if (requests.length === 0) {
    return null
  }

  return (
    <RequestPanel>
      <SectionMiniTitle>{t('growth.friend_requests')}</SectionMiniTitle>
      <List
        dataSource={requests}
        renderItem={(item) => {
          const request = item as {
            id: string
            requesterId: string
            requester?: FriendUser
          }
          return (
            <List.Item
              className={request.id === highlightedRequestId ? 'is-highlighted' : undefined}
              actions={[
                <Button key="accept" type="primary" onClick={() => void onRespond(request.id, true)}>
                  {t('growth.accept')}
                </Button>,
                <Button key="reject" onClick={() => void onRespond(request.id, false)}>
                  {t('growth.reject')}
                </Button>
              ]}>
              <List.Item.Meta
                title={
                  request.requester?.nickname || request.requester?.username || t('growth.friend_request_fallback')
                }
                description={request.requester ? getFriendIdentityText(request.requester) : t('growth.unknown_user')}
              />
            </List.Item>
          )
        }}
      />
    </RequestPanel>
  )
}

const FriendList = ({ friends }: { friends: FriendUser[] }) => {
  const { t } = useTranslation()

  return (
    <FriendPanel>
      <SectionMiniTitle>{t('growth.friend_list')}</SectionMiniTitle>
      {friends.length === 0 ? (
        <SoftEmpty>{t('growth.friends_empty')}</SoftEmpty>
      ) : (
        <PartnerList>
          {friends.map((user) => (
            <PartnerRow key={user.id}>
              <PartnerAvatar>{(user.nickname || user.username || '?').slice(0, 1).toUpperCase()}</PartnerAvatar>
              <div>
                <PartnerName>{user.nickname || user.username}</PartnerName>
                <PartnerMeta>{user.email || user.phone || user.username}</PartnerMeta>
              </div>
              <Tag color="blue">{t('growth.friend_tag')}</Tag>
            </PartnerRow>
          ))}
        </PartnerList>
      )}
    </FriendPanel>
  )
}

const Page = styled.div`
  width: 100%; min-height: 100%; padding: 28px 34px 48px; overflow: auto; background: var(--color-background);
`

const CenteredEmpty = styled.div`
  display: grid; min-height: 520px; place-items: center;
`

const TopBar = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 22px;
`

const PageTitle = styled.div`
  font-size: 28px; font-weight: 800; color: var(--color-text);
`

const PageSubtitle = styled.div`
  margin-top: 8px; max-width: 720px; color: var(--color-text-2); font-size: 14px; line-height: 1.7;
`

const BackButton = styled.button`
  display: inline-flex; align-items: center; gap: 6px; margin: 0 0 10px; padding: 0; border: none;
  background: transparent; color: var(--color-text-2); cursor: pointer;

  &:hover { color: var(--color-primary); }
`

const HeroGrid = styled.div`
  display: grid; grid-template-columns: minmax(360px, 1.05fr) minmax(320px, 0.95fr); gap: 18px;
  margin-bottom: 16px;

  @media (max-width: 980px) { grid-template-columns: 1fr; }
`

const Surface = styled.section`
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background);
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.06);
`

const InvitePanel = styled(Surface)`
  padding: 28px;
  background: linear-gradient(135deg, rgba(34, 197, 94, 0.12), rgba(37, 99, 235, 0.08)), var(--color-background);
`

const PointsPanel = styled(Surface)`
  padding: 28px;
`

const HeroLabel = styled.div`
  color: var(--color-text-2); font-size: 13px; font-weight: 700;
`

const InviteCodeText = styled.div`
  margin-top: 12px; font-size: clamp(34px, 5vw, 54px); font-weight: 900; letter-spacing: 0; color: #166534;
  word-break: break-all;
`

const InviteActions = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px;
`

const InviteExplain = styled.div`
  margin-top: 18px; max-width: 620px; color: var(--color-text-2); font-size: 14px; line-height: 1.8;
`

const PanelHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 18px;
`

const PointBalance = styled.div`
  margin-top: 8px; font-size: 50px; font-weight: 900; color: var(--color-text);
`

const HintText = styled.div`
  margin-top: 12px; color: var(--color-text-2); font-size: 13px;
`

const MiniRules = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px; margin-top: 18px;

  span {
    padding: 6px 10px; border-radius: 999px; background: var(--color-list-item); color: var(--color-text-2);
    font-size: 12px; font-weight: 600;
  }
`

const MetricRow = styled.div`
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px;

  @media (max-width: 980px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
`

const MetricCard = styled(Surface)`
  padding: 16px 18px;
`

const MetricValue = styled.div`
  font-size: 24px; font-weight: 800; color: var(--color-text);
`

const MetricLabel = styled.div`
  margin-top: 6px; color: var(--color-text-2); font-size: 13px;
`

const ContentGrid = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; margin-bottom: 18px;

  @media (max-width: 1100px) { grid-template-columns: 1fr; }
`

const LowerGrid = styled(ContentGrid)`
  grid-template-columns: 1fr; margin-bottom: 0;
`

const SectionPanel = styled(Surface)`
  padding: 22px;
`

const SectionHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px;
`

const SectionTitle = styled.div`
  font-size: 18px; font-weight: 800; color: var(--color-text);
`

const SectionMiniTitle = styled.div`
  margin: 18px 0 8px; font-size: 14px; font-weight: 800; color: var(--color-text);
`

const SectionDesc = styled.div`
  margin-top: 5px; color: var(--color-text-2); font-size: 13px; line-height: 1.6;
`

const InviteInputRow = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: flex-start;

  .ant-form-item { margin-bottom: 0; }
`

const DoneBox = styled.div`
  padding: 14px 16px; border-radius: 8px; background: rgba(22, 163, 74, 0.1); color: #15803d;
  font-weight: 700;
`

const SoftEmpty = styled.div`
  padding: 24px; border-radius: 8px; background: var(--color-list-item); color: var(--color-text-2);
  text-align: center; line-height: 1.7;
`

const PartnerList = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const PartnerRow = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 12px;
  padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
`

const PartnerAvatar = styled.div`
  display: grid; width: 34px; height: 34px; place-items: center; border-radius: 50%;
  background: rgba(37, 99, 235, 0.1); color: #2563eb; font-weight: 800;
`

const PartnerName = styled.div`
  font-weight: 800; color: var(--color-text);
`

const PartnerMeta = styled.div`
  margin-top: 3px; color: var(--color-text-3); font-size: 12px;
`

const CompactList = styled(List<any>)`
  margin-top: 14px;
`

const FriendSearchTitle = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--color-text); font-weight: 800;
`

const FriendSearchMeta = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px; color: var(--color-text-3); font-size: 12px;
`

const FriendRequestsAnchor = styled.div`
  scroll-margin-top: 96px;
`

const RequestPanel = styled.div`
  margin-top: 12px;

  .ant-list-item.is-highlighted {
    padding-inline: 10px !important; border-radius: 8px; background: rgba(37, 99, 235, 0.08);
  }
`

const FriendPanel = styled.div`
  margin-bottom: 18px;
`

const RedeemLayout = styled.div`
  display: grid; grid-template-columns: minmax(280px, 0.75fr) minmax(0, 1.25fr); gap: 18px;
  margin-bottom: 18px;

  @media (max-width: 980px) { grid-template-columns: 1fr; }
`

const ExchangePanel = styled(Surface)`
  padding: 24px;
`

const PanelEyebrow = styled.div`
  color: var(--color-text-2); font-size: 13px; font-weight: 700;
`

const BalanceLine = styled.div`
  margin-top: 8px; font-size: 42px; font-weight: 900; color: var(--color-text);
`

const ExchangeOptions = styled.div`
  display: grid; gap: 12px;
`

const ExchangeOption = styled(Surface)`
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 16px;
  padding: 18px;
`

const ExchangeIcon = styled.div`
  display: grid; width: 48px; height: 48px; place-items: center; border-radius: 8px;
  background: rgba(37, 99, 235, 0.1); color: #2563eb;
`

const ExchangeTitle = styled.div`
  font-size: 17px; font-weight: 800; color: var(--color-text);
`

const ExchangeDesc = styled.div`
  margin-top: 4px; color: var(--color-text-2); font-size: 13px; line-height: 1.6;
`

const ExchangeCost = styled.div`
  margin-top: 7px; color: #166534; font-weight: 800;
`

const RuleSteps = styled.div`
  display: flex; flex-direction: column; gap: 14px;
`

const RuleItem = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; color: var(--color-text-2);
  line-height: 1.7;

  svg { margin-top: 3px; color: var(--color-primary); }
`

const CardStack = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

const DayCardItem = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 13px;
  border: 1px solid var(--color-border); border-radius: 8px;
`

const DayCardMain = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; align-items: start;

  svg { margin-top: 2px; color: var(--color-primary); }
`

const DayCardTitle = styled.div`
  font-weight: 800; color: var(--color-text);
`

const DayCardMeta = styled.div`
  margin-top: 3px; color: var(--color-text-3); font-size: 12px;
`

export default GrowthCenterPage
