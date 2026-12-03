import { ArrowClockwise, Bell, Check, Trash } from '@phosphor-icons/react'
import GrowthService from '@renderer/services/GrowthService'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setNotificationSummary } from '@renderer/store/notifications'
import type { InAppNotification, NotificationCategory } from '@renderer/types/growth'
import { Badge, Button, Dropdown, Empty, List, Space, Tabs, Tooltip, Typography } from 'antd'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

import { PANEL_DROPDOWN, PanelCard, PanelHeading, PanelName, PanelSummary, TopBarIconButton } from './topBarPanel'

const categories: Array<{ key: 'ALL' | NotificationCategory; labelKey: string }> = [
  { key: 'ALL', labelKey: 'notification.bell.category.all' },
  { key: 'POINTS', labelKey: 'notification.bell.category.points' },
  { key: 'INVITE', labelKey: 'notification.bell.category.invite' },
  { key: 'FRIEND', labelKey: 'notification.bell.category.friend' },
  { key: 'TEAM', labelKey: 'notification.bell.category.team' },
  { key: 'CARD', labelKey: 'notification.bell.category.card' },
  { key: 'SYSTEM', labelKey: 'notification.bell.category.system' }
]

const formatPoints = (milli: number) => {
  const value = milli / 1000
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '')
}

const getLegacyInviteBonusMilli = (item: InAppNotification): number | null => {
  const value = item.data?.pendingBonusMilli
  return typeof value === 'number' && value > 0 ? value : null
}

const getNotificationBody = (item: InAppNotification, t: TFunction): string => {
  const legacyInviteBonusMilli = getLegacyInviteBonusMilli(item)
  if (item.category === 'INVITE' && legacyInviteBonusMilli) {
    const inviteeName = item.body.split(' 已填写您的邀请码')[0] || t('notification.bell.inviteFallbackName')
    return t('notification.bell.inviteBody', {
      name: inviteeName,
      points: formatPoints(legacyInviteBonusMilli)
    })
  }

  return item.body
}

const getNotificationTarget = (item: InAppNotification): string | null => {
  const friendshipId = typeof item.data?.friendshipId === 'string' ? item.data.friendshipId : ''
  const requesterId = typeof item.data?.requesterId === 'string' ? item.data.requesterId : ''
  if (item.category === 'FRIEND' && friendshipId && requesterId) {
    return `/growth?focus=friend-requests&friendshipId=${encodeURIComponent(friendshipId)}`
  }

  return null
}

const NotificationBell = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const unreadCount = useAppSelector((state) => state.notifications.unreadCount)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const [panelOpen, setPanelOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [activeCategory, setActiveCategory] = useState<'ALL' | NotificationCategory>('ALL')
  const [items, setItems] = useState<InAppNotification[]>([])

  const currentCategory = activeCategory === 'ALL' ? undefined : activeCategory

  const refresh = useCallback(async () => {
    if (!isLoggedIn) return
    setLoading(true)
    try {
      const [list, summary] = await Promise.all([
        GrowthService.listNotifications({ category: currentCategory }),
        GrowthService.getNotificationSummary()
      ])
      setItems(list.items)
      dispatch(setNotificationSummary(summary))
    } finally {
      setLoading(false)
    }
  }, [currentCategory, dispatch, isLoggedIn])

  useEffect(() => {
    if (panelOpen) void refresh()
  }, [panelOpen, refresh])

  const markAllRead = useCallback(async () => {
    const summary = await GrowthService.markAllNotificationsRead(currentCategory)
    dispatch(setNotificationSummary(summary))
    await refresh()
  }, [currentCategory, dispatch, refresh])

  const clear = useCallback(async () => {
    const summary = await GrowthService.clearNotifications(currentCategory)
    dispatch(setNotificationSummary(summary))
    await refresh()
  }, [currentCategory, dispatch, refresh])

  const markRead = useCallback(
    async (item: InAppNotification) => {
      if (item.readAt) return
      const summary = await GrowthService.markNotificationRead(item.id)
      dispatch(setNotificationSummary(summary))
      await refresh()
    },
    [dispatch, refresh]
  )

  const openNotification = useCallback(
    async (item: InAppNotification) => {
      const target = getNotificationTarget(item)
      if (target) {
        setPanelOpen(false)
        navigate(target)
      }

      await markRead(item)
    },
    [markRead, navigate]
  )

  const content = useMemo(
    () => (
      <PanelCard onClick={(event) => event.stopPropagation()}>
        <PanelHeading>
          <div>
            <PanelName>{t('notification.bell.title')}</PanelName>
            <PanelSummary>
              {unreadCount > 0
                ? t('notification.bell.unreadCount', { num: unreadCount })
                : t('notification.bell.noUnread')}
            </PanelSummary>
          </div>
          <Space>
            <Tooltip title={t('notification.bell.refresh')}>
              <Button
                size="small"
                icon={<ArrowClockwise size={15} />}
                loading={loading}
                onClick={() => void refresh()}
              />
            </Tooltip>
            <Tooltip title={t('notification.bell.markAllRead')}>
              <Button size="small" icon={<Check size={15} />} onClick={() => void markAllRead()} />
            </Tooltip>
            <Tooltip title={t('notification.bell.clear')}>
              <Button size="small" danger icon={<Trash size={15} />} onClick={() => void clear()} />
            </Tooltip>
          </Space>
        </PanelHeading>
        <Tabs
          size="small"
          activeKey={activeCategory}
          onChange={(key) => setActiveCategory(key as 'ALL' | NotificationCategory)}
          items={categories.map((category) => ({ key: category.key, label: t(category.labelKey) }))}
        />
        {items.length > 0 ? (
          <List
            dataSource={items}
            renderItem={(item: InAppNotification) => (
              <NotificationItem $unread={!item.readAt} onClick={() => void openNotification(item)}>
                <Typography.Text strong>{item.title}</Typography.Text>
                <Body>{getNotificationBody(item, t)}</Body>
                <Time>{new Date(item.createdAt).toLocaleString('zh-CN')}</Time>
              </NotificationItem>
            )}
          />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('notification.bell.empty')} />
        )}
      </PanelCard>
    ),
    [activeCategory, clear, items, loading, markAllRead, openNotification, refresh, t, unreadCount]
  )

  if (!isLoggedIn) {
    return null
  }

  return (
    <Dropdown {...PANEL_DROPDOWN} open={panelOpen} onOpenChange={setPanelOpen} popupRender={() => content}>
      <TopBarIconButton type="button" aria-label={t('notification.bell.title')}>
        <Badge count={unreadCount} size="small" overflowCount={99}>
          <Bell size={20} weight={unreadCount > 0 ? 'fill' : 'regular'} />
        </Badge>
      </TopBarIconButton>
    </Dropdown>
  )
}

const NotificationItem = styled(List.Item)<{ $unread: boolean }>`
  display: block !important; padding: 10px 8px !important; border-radius: 8px; cursor: pointer;
  background: ${({ $unread }) => ($unread ? 'rgba(37, 99, 235, 0.08)' : 'transparent')};

  &:hover { background: var(--color-list-item); }
`

const Body = styled.div`
  margin-top: 4px; color: var(--color-text-2); font-size: 12px; line-height: 1.6;
`

const Time = styled.div`
  margin-top: 6px; color: var(--color-text-3); font-size: 11px;
`

export default NotificationBell
