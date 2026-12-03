import LoginModal from '@renderer/components/Auth/LoginModal'
import EnterpriseService from '@renderer/services/EnterpriseService'
import { useAppSelector } from '@renderer/store'
import type {
  EnterpriseMember,
  EnterpriseMemberInvite,
  EnterpriseMembersResult,
  EnterpriseRole,
  EnterpriseUsageSummary
} from '@renderer/types'
import { App, Button, Empty, Form, Input, Progress, Select, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { Edit3, RefreshCw, ShieldCheck, UserMinus, UserPlus, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const inviteStatusColor: Record<EnterpriseMemberInvite['status'], string> = {
  PENDING: 'processing',
  BOUND: 'success',
  REVOKED: 'default'
}

function formatFen(value?: number | null): string {
  const cny = (value ?? 0) / 100
  return `￥${Number.isInteger(cny) ? cny : cny.toFixed(2)}`
}

function formatCount(value?: number | null): string {
  return new Intl.NumberFormat('zh-CN').format(Number(value ?? 0))
}

function formatDate(value?: string | null): string {
  return value ? new Date(value).toLocaleString('zh-CN') : '-'
}

function contactOf(member: Pick<EnterpriseMember, 'phone' | 'email' | 'username'>): string {
  return member.phone || member.email || member.username
}

const EnterpriseManagementPage = () => {
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)
  const enterprise = useAppSelector((state) => state.enterprise)
  const [loading, setLoading] = useState(false)
  const [membersResult, setMembersResult] = useState<EnterpriseMembersResult | null>(null)
  const [usage, setUsage] = useState<EnterpriseUsageSummary | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [inviteForm] = Form.useForm<{
    identifier: string
    role: Exclude<EnterpriseRole, 'OWNER'>
    alias?: string
    note?: string
  }>()
  const [profileForm] = Form.useForm<{ alias?: string; note?: string }>()
  const { message, modal } = App.useApp()
  const { t } = useTranslation()

  const roleLabel: Record<EnterpriseRole, string> = {
    OWNER: t('enterprise.role_owner'),
    ADMIN: t('enterprise.role_admin'),
    MEMBER: t('enterprise.role_member')
  }

  const inviteStatusLabel: Record<EnterpriseMemberInvite['status'], string> = {
    PENDING: t('enterprise.invite_status_pending'),
    BOUND: t('enterprise.invite_status_bound'),
    REVOKED: t('enterprise.invite_status_revoked')
  }

  const organization = membersResult?.organization ?? enterprise.organizationSummary
  const currentOrganizationRole = organization?.role
  const canManageMembers = currentOrganizationRole === 'OWNER' || currentOrganizationRole === 'ADMIN'
  const isEnterpriseActive = enterprise.activationStatus === 'active' && enterprise.licenseStatus === 'active'

  const refresh = useCallback(async () => {
    if (!isLoggedIn || !isEnterpriseActive) {
      return
    }

    setLoading(true)
    try {
      const latestEnterprise = await EnterpriseService.syncEnterpriseState()
      const latestRole = latestEnterprise?.organizationSummary?.role ?? currentOrganizationRole
      const canManageLatestMembers = latestRole === 'OWNER' || latestRole === 'ADMIN'
      const [nextUsage, nextMembers] = await Promise.all([
        EnterpriseService.getUsage(),
        canManageLatestMembers ? EnterpriseService.getMembers() : Promise.resolve(null)
      ])
      setUsage(nextUsage)
      if (nextMembers) {
        setMembersResult(nextMembers)
      } else {
        setMembersResult(null)
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('enterprise.refresh_failed'))
    } finally {
      setLoading(false)
    }
  }, [currentOrganizationRole, isEnterpriseActive, isLoggedIn, message, t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const addInvite = async () => {
    const values = await inviteForm.validateFields()
    setSubmitting(true)
    try {
      const next = await EnterpriseService.addMemberInvite(values.identifier.trim(), values.role || 'MEMBER', {
        alias: values.alias?.trim() || null,
        note: values.note?.trim() || null
      })
      setMembersResult(next)
      inviteForm.resetFields()
      message.success(t('enterprise.invite_added'))
      await EnterpriseService.syncEnterpriseState()
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('enterprise.invite_add_failed'))
    } finally {
      setSubmitting(false)
    }
  }

  const revokeInvite = async (invite: EnterpriseMemberInvite) => {
    const next = await EnterpriseService.revokeInvite(invite.id)
    setMembersResult(next)
    message.success(t('enterprise.invite_revoked'))
    await EnterpriseService.syncEnterpriseState()
  }

  const removeMember = async (member: EnterpriseMember) => {
    modal.confirm({
      title: t('enterprise.remove_member_title'),
      content: t('enterprise.remove_member_content', { name: member.username }),
      okText: t('enterprise.remove'),
      okButtonProps: { danger: true },
      onOk: async () => {
        const next = await EnterpriseService.removeMember(member.id)
        setMembersResult(next)
        message.success(t('enterprise.member_removed'))
        await EnterpriseService.syncEnterpriseState()
      }
    })
  }

  const editMemberProfile = async (target: EnterpriseMember | EnterpriseMemberInvite, type: 'member' | 'invite') => {
    profileForm.setFieldsValue({
      alias: target.alias || '',
      note: target.note || ''
    })

    modal.confirm({
      title: type === 'member' ? t('enterprise.edit_member_profile') : t('enterprise.edit_invite_profile'),
      width: 460,
      icon: null,
      content: (
        <ProfileModalContent>
          <Form form={profileForm} layout="vertical">
            <Form.Item
              name="alias"
              label={t('enterprise.alias')}
              rules={[{ max: 80, message: t('enterprise.alias_max') }]}>
              <Input placeholder={t('enterprise.alias_placeholder')} />
            </Form.Item>
            <Form.Item
              name="note"
              label={t('enterprise.note')}
              rules={[{ max: 500, message: t('enterprise.note_max') }]}>
              <Input.TextArea rows={4} placeholder={t('enterprise.note_textarea_placeholder')} />
            </Form.Item>
          </Form>
        </ProfileModalContent>
      ),
      okText: t('common.save'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        const values = await profileForm.validateFields()
        const profile = {
          alias: values.alias?.trim() || null,
          note: values.note?.trim() || null
        }
        const next =
          type === 'member'
            ? await EnterpriseService.updateMemberProfile(target.id, profile)
            : await EnterpriseService.updateInviteProfile(target.id, profile)
        setMembersResult(next)
        profileForm.resetFields()
        message.success(t('enterprise.profile_updated'))
      }
    })
  }

  const memberColumns = useMemo<ColumnsType<EnterpriseMember>>(
    () => [
      {
        title: t('enterprise.col_account'),
        dataIndex: 'username',
        render: (_, item) => (
          <IdentityCell>
            <strong>{item.alias || item.username}</strong>
            {item.alias ? <span>{item.username}</span> : null}
            <span>{contactOf(item)}</span>
            {item.note ? <NoteLine>{item.note}</NoteLine> : null}
          </IdentityCell>
        )
      },
      {
        title: t('enterprise.col_role'),
        dataIndex: 'role',
        width: 110,
        render: (role: EnterpriseRole) => (
          <Tag color={role === 'OWNER' ? 'gold' : role === 'ADMIN' ? 'blue' : 'default'}>{roleLabel[role]}</Tag>
        )
      },
      {
        title: t('enterprise.col_seat'),
        dataIndex: 'activeSeatBindingId',
        width: 110,
        render: (value: string | null) =>
          value ? <Tag color="success">{t('enterprise.seat_bound')}</Tag> : <Tag>{t('enterprise.seat_unbound')}</Tag>
      },
      {
        title: t('enterprise.col_image_quota'),
        dataIndex: 'imageQuota',
        width: 230,
        render: (_, item) => (
          <QuotaCell>
            <strong>{t('enterprise.quota_remaining', { num: formatCount(item.imageQuota?.remaining) })}</strong>
            <span>
              {t('enterprise.quota_breakdown', {
                included: formatCount(item.imageQuota?.includedRemaining),
                allocated: formatCount(item.imageQuota?.allocatedRemaining),
                used: formatCount(item.imageQuota?.used)
              })}
            </span>
          </QuotaCell>
        )
      },
      {
        title: t('enterprise.col_joined_at'),
        dataIndex: 'joinedAt',
        width: 190,
        render: formatDate
      },
      {
        title: t('enterprise.col_actions'),
        width: 190,
        render: (_, item) => (
          <RowActions>
            <Button size="small" icon={<Edit3 size={14} />} onClick={() => void editMemberProfile(item, 'member')}>
              {t('enterprise.edit_profile')}
            </Button>
            {item.role === 'OWNER' ? null : (
              <Button danger size="small" icon={<UserMinus size={14} />} onClick={() => void removeMember(item)}>
                {t('enterprise.remove')}
              </Button>
            )}
          </RowActions>
        )
      }
    ],
    [membersResult?.members, modal, profileForm, roleLabel, t]
  )

  const inviteColumns = useMemo<ColumnsType<EnterpriseMemberInvite>>(
    () => [
      {
        title: t('enterprise.col_phone_or_email'),
        dataIndex: 'identifier',
        render: (value: string, item) => (
          <IdentityCell>
            <strong>{item.alias || value}</strong>
            {item.alias ? <span>{value}</span> : null}
            <span>
              {item.identifierType === 'PHONE' ? t('enterprise.identifier_phone') : t('enterprise.identifier_email')}
            </span>
            {item.note ? <NoteLine>{item.note}</NoteLine> : null}
          </IdentityCell>
        )
      },
      {
        title: t('enterprise.col_auth_role'),
        dataIndex: 'role',
        width: 110,
        render: (role: EnterpriseRole) => <Tag color={role === 'ADMIN' ? 'blue' : 'default'}>{roleLabel[role]}</Tag>
      },
      {
        title: t('enterprise.status'),
        dataIndex: 'status',
        width: 110,
        render: (status: EnterpriseMemberInvite['status']) => (
          <Tag color={inviteStatusColor[status]}>{inviteStatusLabel[status]}</Tag>
        )
      },
      {
        title: t('enterprise.col_created_at'),
        dataIndex: 'createdAt',
        width: 190,
        render: formatDate
      },
      {
        title: t('enterprise.col_actions'),
        width: 190,
        render: (_, item) =>
          item.status === 'PENDING' ? (
            <RowActions>
              <Button size="small" icon={<Edit3 size={14} />} onClick={() => void editMemberProfile(item, 'invite')}>
                {t('enterprise.edit_profile')}
              </Button>
              <Button size="small" icon={<XCircle size={14} />} onClick={() => void revokeInvite(item)}>
                {t('enterprise.revoke')}
              </Button>
            </RowActions>
          ) : (
            <Button size="small" icon={<Edit3 size={14} />} onClick={() => void editMemberProfile(item, 'invite')}>
              {t('enterprise.edit_profile')}
            </Button>
          )
      }
    ],
    [profileForm, modal, roleLabel, inviteStatusLabel, t]
  )

  if (!isLoggedIn) {
    return (
      <Page>
        <CenteredEmpty>
          <Empty description={t('enterprise.login_to_manage')}>
            <Button type="primary" onClick={() => void LoginModal.show({ initialTab: 'enterprise' })}>
              {t('enterprise.enterprise_login_register')}
            </Button>
          </Empty>
        </CenteredEmpty>
      </Page>
    )
  }

  if (!isEnterpriseActive) {
    return (
      <Page>
        <CenteredEmpty>
          <Empty description={t('enterprise.not_activated')}>
            <Button type="primary" onClick={() => void LoginModal.show({ initialTab: 'enterprise' })}>
              {t('enterprise.activate_enterprise')}
            </Button>
          </Empty>
        </CenteredEmpty>
      </Page>
    )
  }

  return (
    <Page>
      <TopBar>
        <div>
          <PageTitle>{t('enterprise.manage')}</PageTitle>
          <PageSubtitle>{t('enterprise.manage_subtitle')}</PageSubtitle>
        </div>
        <Button icon={<RefreshCw size={16} />} loading={loading} onClick={() => void refresh()}>
          {t('enterprise.refresh')}
        </Button>
      </TopBar>

      <SummaryGrid>
        <HeroPanel>
          <PanelHeader>
            <div>
              <HeroLabel>{t('enterprise.organization')}</HeroLabel>
              <OrgName>{organization?.name || '-'}</OrgName>
            </div>
            <ShieldCheck size={34} />
          </PanelHeader>
          <MetaGrid>
            <MetaItem>
              <span>{t('enterprise.current_role')}</span>
              <strong>{organization ? roleLabel[organization.role] : '-'}</strong>
            </MetaItem>
            <MetaItem>
              <span>{t('enterprise.enterprise_plan')}</span>
              <strong>{organization?.planName || '-'}</strong>
            </MetaItem>
            <MetaItem>
              <span>{t('enterprise.seat')}</span>
              <strong>{organization ? `${organization.activeSeatCount}/${organization.seatLimit}` : '-'}</strong>
            </MetaItem>
          </MetaGrid>
        </HeroPanel>

        <UsagePanel>
          <PanelHeader>
            <div>
              <HeroLabel>
                {t('enterprise.current_account_quota', { day: usage?.dayKey || t('enterprise.today') })}
              </HeroLabel>
              <UsageValue>
                {formatFen(usage?.usedFen)} <span>/ {formatFen(usage?.quotaFen ?? organization?.quotaFen)}</span>
              </UsageValue>
            </div>
          </PanelHeader>
          <Progress
            percent={Math.min(100, usage?.usagePercent ?? 0)}
            showInfo={false}
            strokeColor="#2563eb"
            trailColor="rgba(37, 99, 235, 0.12)"
          />
          <UsageHint>
            {t('enterprise.usage_hint', { remaining: formatFen(usage?.remainingFen ?? organization?.quotaFen) })}
          </UsageHint>
        </UsagePanel>

        <ImageQuotaPanel>
          <PanelHeader>
            <div>
              <HeroLabel>{t('enterprise.image_billing_title', '生图计费')}</HeroLabel>
              <UsageValue>
                ¥5 <span>{t('enterprise.image_billing_unit', '/次·从企业通用额度扣除')}</span>
              </UsageValue>
            </div>
            <Tag color="green">{t('enterprise.image_billing_tag', '按次计费')}</Tag>
          </PanelHeader>
          <MetaGrid>
            <MetaItem>
              <span>{t('enterprise.image_billing_note_label', '说明')}</span>
              <strong>{t('enterprise.image_billing_note', '成员生图无需单独分配次数，费用统一计入企业额度')}</strong>
            </MetaItem>
          </MetaGrid>
        </ImageQuotaPanel>
      </SummaryGrid>

      {canManageMembers ? (
        <ContentGrid>
          <Panel>
            <SectionHeader>
              <div>
                <SectionTitle>{t('enterprise.add_invite_title')}</SectionTitle>
                <SectionDesc>{t('enterprise.add_invite_desc')}</SectionDesc>
              </div>
            </SectionHeader>
            <Form form={inviteForm} layout="vertical" initialValues={{ role: 'MEMBER' }} onFinish={addInvite}>
              <InviteRow>
                <Form.Item name="identifier" rules={[{ required: true, message: t('enterprise.identifier_required') }]}>
                  <Input size="large" placeholder={t('enterprise.identifier_placeholder')} />
                </Form.Item>
                <Form.Item name="role">
                  <Select
                    size="large"
                    options={[
                      { value: 'MEMBER', label: t('enterprise.role_member') },
                      { value: 'ADMIN', label: t('enterprise.role_admin') }
                    ]}
                  />
                </Form.Item>
                <Button
                  type="primary"
                  size="large"
                  htmlType="submit"
                  loading={submitting}
                  icon={<UserPlus size={16} />}>
                  {t('common.add')}
                </Button>
              </InviteRow>
              <InviteProfileRow>
                <Form.Item
                  name="alias"
                  label={t('enterprise.alias')}
                  rules={[{ max: 80, message: t('enterprise.alias_max') }]}>
                  <Input placeholder={t('enterprise.invite_alias_placeholder')} />
                </Form.Item>
                <Form.Item
                  name="note"
                  label={t('enterprise.note')}
                  rules={[{ max: 500, message: t('enterprise.note_max') }]}>
                  <Input placeholder={t('enterprise.invite_note_placeholder')} />
                </Form.Item>
              </InviteProfileRow>
            </Form>
          </Panel>

          <Panel>
            <SectionHeader>
              <div>
                <SectionTitle>{t('enterprise.members')}</SectionTitle>
                <SectionDesc>{t('enterprise.members_desc')}</SectionDesc>
              </div>
            </SectionHeader>
            <Table
              rowKey="id"
              size="small"
              loading={loading}
              columns={memberColumns}
              dataSource={membersResult?.members ?? []}
              pagination={false}
            />
          </Panel>

          <Panel>
            <SectionHeader>
              <div>
                <SectionTitle>{t('enterprise.preauth')}</SectionTitle>
                <SectionDesc>{t('enterprise.preauth_desc')}</SectionDesc>
              </div>
            </SectionHeader>
            <Table
              rowKey="id"
              size="small"
              loading={loading}
              columns={inviteColumns}
              dataSource={membersResult?.invites ?? []}
              pagination={false}
            />
          </Panel>
        </ContentGrid>
      ) : (
        <Panel>
          <Empty description={t('enterprise.member_only_notice')} />
        </Panel>
      )}
    </Page>
  )
}

const Page = styled.div`
  width: 100%; min-height: 100%; padding: 28px 34px 48px; overflow: auto; background: var(--color-background);
`

const CenteredEmpty = styled.div`
  display: grid; min-height: 520px; place-items: center;
`

const TopBar = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px;
`

const PageTitle = styled.div`
  color: var(--color-text); font-size: 28px; font-weight: 800;
`

const PageSubtitle = styled.div`
  margin-top: 8px; max-width: 760px; color: var(--color-text-2); font-size: 14px; line-height: 1.7;
`

const Surface = styled.section`
  border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-background);
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.06);
`

const SummaryGrid = styled.div`
  display: grid; grid-template-columns: minmax(360px, 1.05fr) minmax(320px, 0.95fr); gap: 16px;
  margin-bottom: 16px;

  @media (max-width: 980px) { grid-template-columns: 1fr; }
`

const HeroPanel = styled(Surface)`
  padding: 24px;
  background: linear-gradient(135deg, rgba(37, 99, 235, 0.1), rgba(22, 163, 74, 0.08)), var(--color-background);
`

const UsagePanel = styled(Surface)`
  padding: 24px;
`

const ImageQuotaPanel = styled(Surface)`
  grid-column: 1 / -1; padding: 22px 24px;
`

const PanelHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; margin-bottom: 18px;
`

const HeroLabel = styled.div`
  color: var(--color-text-2); font-size: 13px; font-weight: 700;
`

const OrgName = styled.div`
  margin-top: 8px; color: var(--color-text); font-size: 32px; font-weight: 900; letter-spacing: 0;
`

const UsageValue = styled.div`
  margin-top: 8px; color: var(--color-text); font-size: 30px; font-weight: 900;

  span { color: var(--color-text-3); font-size: 16px; font-weight: 700; }
`

const UsageHint = styled.div`
  margin-top: 12px; color: var(--color-text-2); font-size: 13px;
`

const MetaGrid = styled.div`
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;
`

const MetaItem = styled.div`
  padding: 12px; border: 1px solid var(--color-border); border-radius: 8px;
  background: rgba(255, 255, 255, 0.55);

  body[theme-mode='dark'] & { background: rgba(255, 255, 255, 0.04); }

  span { display: block; color: var(--color-text-3); font-size: 12px; }

  strong { display: block; margin-top: 5px; color: var(--color-text); font-size: 15px; }
`

const ContentGrid = styled.div`
  display: grid; gap: 16px;
`

const Panel = styled(Surface)`
  padding: 22px;
`

const SectionHeader = styled.div`
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px;
`

const SectionTitle = styled.div`
  color: var(--color-text); font-size: 18px; font-weight: 800;
`

const SectionDesc = styled.div`
  margin-top: 5px; color: var(--color-text-2); font-size: 13px; line-height: 1.6;
`

const InviteRow = styled.div`
  display: grid; grid-template-columns: minmax(260px, 1fr) 150px auto; gap: 10px; align-items: flex-start;

  .ant-form-item { margin-bottom: 0; }

  @media (max-width: 760px) { grid-template-columns: 1fr; }
`

const InviteProfileRow = styled.div`
  display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr); gap: 10px; margin-top: 12px;

  .ant-form-item { margin-bottom: 0; }

  @media (max-width: 760px) { grid-template-columns: 1fr; }
`

const IdentityCell = styled.div`
  display: flex; flex-direction: column; gap: 3px;

  strong { color: var(--color-text); }

  span { color: var(--color-text-3); font-size: 12px; }
`

const NoteLine = styled.span`
  color: var(--color-text-2) !important; line-height: 1.45; white-space: normal;
`

const QuotaCell = styled.div`
  display: flex; flex-direction: column; gap: 3px;

  strong { color: var(--color-text); font-weight: 800; }

  span { color: var(--color-text-3); font-size: 12px; line-height: 1.5; }
`

const RowActions = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`

const ProfileModalContent = styled.div`
  margin-top: 6px;
`

export default EnterpriseManagementPage
