import EnterpriseActivationModal from '@renderer/components/Auth/EnterpriseActivationModal'
import { useProvider } from '@renderer/hooks/useProvider'
import EnterpriseService from '@renderer/services/EnterpriseService'
import { useAppSelector } from '@renderer/store'
import type { EnterpriseManagedModel, EnterpriseRole } from '@renderer/types'
import { Button, Empty, Switch, Tag } from 'antd'
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  Image as ImageIcon,
  KeyRound,
  Layers3,
  RefreshCw,
  UsersRound
} from 'lucide-react'
import type { FC, ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingContainer } from '..'

const roleLabel: Record<EnterpriseRole, string> = {
  OWNER: '主账号',
  ADMIN: '管理员',
  MEMBER: '成员'
}

const DATE_PARTS = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' } as const
const formatDate = (value?: string | null) => (value ? new Date(value).toLocaleString('zh-CN', DATE_PARTS) : '--')

const isImageModel = ({ endpoint_type, supported_endpoint_types }: EnterpriseManagedModel) =>
  endpoint_type === 'image-generation' || supported_endpoint_types?.includes('image-generation') === true

const PAGE = {
  gap: 16,
  padding: '22px 26px',
  background:
    'linear-gradient(180deg, rgba(16, 185, 129, 0.06), rgba(59, 130, 246, 0.04) 42%, transparent), var(--color-background-soft)'
}
const BADGE = { flex: '0 0 auto', marginRight: 0, borderRadius: 8, fontWeight: 700 }

/** The framed white boxes of the page. */
const BOX = 'rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background)]'
const CLIP = 'overflow-hidden text-ellipsis whitespace-nowrap'
const MONO = "[font-family:ui-monospace,SFMono-Regular,Consolas,'Liberation_Mono',monospace]"
const SQUARE_ICON = 'grid place-items-center rounded-[8px]'
const LABEL = 'font-bold text-[12px] text-[var(--color-text-3)]'
const HINT = 'text-[13px] text-[var(--color-text-2)] leading-[1.7]'

/** One of the three facts at the top: an icon, what it is and its value. */
const Fact = ({ icon, label, value }: { icon: ReactNode; label: string; value: string }) => (
  <div className={`flex min-w-0 gap-[12px] p-[15px] ${BOX}`}>
    <div className={`h-[34px] w-[34px] flex-[0_0_34px] bg-[rgba(16,185,129,0.12)] text-[#047857] ${SQUARE_ICON}`}>
      {icon}
    </div>
    <div className="min-w-0">
      <span className="block text-[12px] text-[var(--color-text-3)]">{label}</span>
      <strong className={`mt-[5px] block font-extrabold text-[15px] text-[var(--color-text)] ${CLIP}`}>{value}</strong>
    </div>
  </div>
)

const Line = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-[12px]">
    <div className={LABEL}>{label}</div>
    {children}
  </div>
)

/** A model the organisation hands out: chat models in green, image models in blue. */
const ManagedModel = ({ model }: { model: EnterpriseManagedModel }) => {
  const image = isImageModel(model)
  const tint = image ? 'bg-[rgba(14,165,233,0.12)] text-[#0369a1]' : 'bg-[rgba(16,185,129,0.12)] text-[#047857]'
  return (
    <div
      className={`flex min-w-0 items-center gap-[12px] p-[14px] ${BOX} transition-[border-color,transform,box-shadow] duration-[180ms] ease-[ease] hover:border-[rgba(16,185,129,0.45)] hover:shadow-[0_10px_22px_rgba(15,23,42,0.06)] hover:[transform:translateY(-1px)]`}>
      <div className={`h-[36px] w-[36px] flex-[0_0_36px] ${SQUARE_ICON} ${tint}`}>
        {image ? <ImageIcon size={18} /> : <Layers3 size={18} />}
      </div>
      <div className="min-w-0 flex-1">
        <div className={`font-extrabold text-[14px] text-[var(--color-text)] ${CLIP}`}>{model.name}</div>
        <div className={`mt-[4px] text-[12px] text-[var(--color-text-3)] ${MONO} ${CLIP}`}>{model.id}</div>
      </div>
      <Tag color={image ? 'cyan' : 'blue'} style={BADGE}>
        {image ? '生图' : '文本'}
      </Tag>
    </div>
  )
}

/** The EasyIdea Enterprise provider: activation state, organisation, seat and the models it manages. */
const EnterprisePanel: FC<{ providerId: string }> = ({ providerId }) => {
  const { t } = useTranslation()
  const { provider: stored, updateProvider: store } = useProvider(providerId)
  const enterprise = useAppSelector((state) => state.enterprise)
  const user = useAppSelector((state) => state.auth.user)
  const [syncing, setSyncing] = useState(false)
  const { activationStatus, organizationSummary: organization } = enterprise
  const active = activationStatus === 'active' && enterprise.licenseStatus === 'active'
  const statusKey = activationStatus === 'active' || activationStatus === 'unbound' ? activationStatus : 'inactive'
  const role = organization?.role ? roleLabel[organization.role] : '--'
  const seats = organization ? `${organization.activeSeatCount}/${organization.seatLimit}` : '--'

  const refresh = async () => {
    try {
      setSyncing(true)
      if (!(await EnterpriseService.syncEnterpriseState())) throw new Error(t('enterprise.activate_failed'))
      window.toast.success(t('enterprise.sync_success'))
    } catch (failure) {
      window.toast.error((failure as Error).message)
    } finally {
      setSyncing(false)
    }
  }

  const manage = () => EnterpriseActivationModal.show(activationStatus === 'active' ? 'status' : 'activate')
  const status = active
    ? 'border-[rgba(34,197,94,0.36)] bg-[rgba(34,197,94,0.1)] text-[#15803d]'
    : 'border-[var(--color-border)] bg-[var(--color-background-soft)] text-[var(--color-text-2)]'

  return (
    <SettingContainer style={PAGE}>
      <section
        className={`flex items-start justify-between gap-[18px] p-[20px] shadow-[0_12px_28px_rgba(15,23,42,0.06)] ${BOX}`}>
        <div className="min-w-0">
          <div className={`${LABEL} tracking-[0]`}>EasyIdea Enterprise</div>
          <div className="mt-[7px] flex flex-wrap items-center gap-[10px]">
            <div className="font-extrabold text-[22px] text-[var(--color-text)] leading-[1.25]">{stored.name}</div>
            <span
              className={`inline-flex min-h-[24px] items-center gap-[5px] rounded-[8px] border px-[8px] py-[2px] font-bold text-[12px] ${status}`}>
              <CheckCircle2 size={13} />
              {t(`enterprise.activation_status.${statusKey}`)}
            </span>
          </div>
          <div className={`mt-[10px] max-w-[760px] ${HINT}`}>{t('enterprise.provider_hint')}</div>
        </div>
        <Switch checked={stored.enabled} disabled={!active} onChange={(enabled) => store({ enabled })} />
      </section>

      <div className="grid grid-cols-3 gap-[12px] max-[900px]:grid-cols-[1fr]">
        <Fact icon={<Building2 size={18} />} label={t('enterprise.organization')} value={organization?.name || '--'} />
        <Fact icon={<UsersRound size={18} />} label={t('enterprise.seat_info')} value={seats} />
        <Fact
          icon={<CalendarClock size={18} />}
          label={t('enterprise.expires_at')}
          value={formatDate(enterprise.expiresAt)}
        />
      </div>

      <section className={`grid gap-[10px] px-[18px] py-[16px] ${BOX}`}>
        <Line label={t('enterprise.binding_account')}>
          <div className={`text-[14px] text-[var(--color-text)] ${CLIP}`}>
            {user?.username ? `${user.username} / ${role}` : '--'}
          </div>
        </Line>
        <Line label={t('enterprise.license')}>
          <div className={`flex items-center gap-[7px] text-[14px] text-[var(--color-text)] ${MONO} ${CLIP}`}>
            <KeyRound size={16} className="shrink-0" />
            <span className={CLIP}>{enterprise.seatBinding?.licenseMasked || '--'}</span>
          </div>
        </Line>
      </section>

      <div className="mx-0 mt-[2px] mb-[4px] flex justify-between gap-[12px]">
        <Button icon={<RefreshCw size={15} />} onClick={refresh} loading={syncing}>
          {t('enterprise.refresh')}
        </Button>
        <Button type={active ? 'default' : 'primary'} onClick={manage}>
          {t(active ? 'enterprise.manage' : 'enterprise.activate_now')}
        </Button>
      </div>

      <div className="mt-[4px]">
        <div className="font-extrabold text-[16px] text-[var(--color-text)]">{t('enterprise.managed_models')}</div>
        <div className={`mt-[6px] ${HINT}`}>{t('enterprise.managed_models_hint')}</div>
      </div>
      {enterprise.managedModels.length > 0 ? (
        <div className="grid gap-[10px]">
          {enterprise.managedModels.map((model) => (
            <ManagedModel key={model.id} model={model} />
          ))}
        </div>
      ) : (
        <div className={`p-[18px] ${BOX}`}>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('enterprise.no_managed_models')} />
        </div>
      )}
    </SettingContainer>
  )
}

export default EnterprisePanel
