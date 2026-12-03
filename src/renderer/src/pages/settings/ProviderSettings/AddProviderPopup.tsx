import { loggerService } from '@logger'
import { ProviderAvatarPrimitive } from '@renderer/components/ProviderAvatar'
import ImageStorage from '@renderer/services/ImageStorage'
import type { Provider, ProviderType } from '@renderer/types'
import { generateColorFromChar, getForegroundColor } from '@renderer/utils'
import { Form, Input, Modal, Select } from 'antd'
import type { FC } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MODAL, popupOf, useOpen } from '../popup'

const log = loggerService.withContext('AddProviderPopup')

type Result = { name: string; type: ProviderType; logo?: string; logoFile?: File }

/** What a cancelled dialog answers: no name, so the caller adds or changes nothing. */
const NOTHING: Result = { name: '', type: 'openai' }
const SPACING = { body: { paddingTop: 12, paddingBottom: 8 }, footer: { marginTop: 12 } }

/** The API types a custom provider can speak; the names of a few are translated. */
const TYPES: { value: ProviderType; label?: string; key?: string }[] = [
  { value: 'openai', key: 'settings.provider.add.type_option.openai' },
  { value: 'openai-response', label: 'OpenAI Responses' },
  { value: 'gemini', key: 'settings.provider.add.type_option.gemini' },
  { value: 'anthropic', key: 'settings.provider.add.type_option.anthropic' },
  { value: 'azure-openai', label: 'Azure OpenAI' },
  { value: 'new-api', key: 'settings.provider.add.type_option.new_api' },
  { value: 'ollama', key: 'settings.provider.add.type_option.ollama' }
]

/** The round preview at the top: the stored logo, or the initial on a colour taken from the name. */
const Preview: FC<{ logo: string | null; seed: string; providerId?: string; hint: string }> = (props) => {
  const { logo, seed, providerId, hint } = props
  const background = generateColorFromChar(seed)
  const ring = 'flex h-[76px] w-[76px] items-center justify-center rounded-full'
  return (
    <div className="mb-[18px] rounded-2xl border border-[var(--color-border)] bg-[linear-gradient(180deg,var(--color-background-soft)_0%,var(--color-background)_100%)] px-5 py-[18px]">
      <div className="my-1 flex items-center justify-center">
        <div className="flex flex-col items-center gap-2.5">
          {logo ? (
            <div className={`${ring} overflow-hidden`}>
              <ProviderAvatarPrimitive providerId={providerId || logo} providerName={seed} logoSrc={logo} size={76} />
            </div>
          ) : (
            <div
              className={`${ring} border border-[var(--color-border)] font-semibold text-[34px]`}
              style={{ backgroundColor: background, color: getForegroundColor(background) }}>
              {seed.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="text-center text-[12px] text-[var(--color-text-2)] leading-[1.6]">{hint}</div>
        </div>
      </div>
    </div>
  )
}

/** Names a new provider (or renames one) and picks its API type; the stored logo is shown and kept. */
const ProviderDialog: FC<{ provider?: Provider; onDone: (result: Result) => void }> = ({ provider, onDone }) => {
  const { t } = useTranslation()
  const [open, close] = useOpen()
  const [typed, setTyped] = useState(provider?.name ?? '')
  const [kind, setKind] = useState<ProviderType>(provider?.type ?? 'openai')
  const [stored, setStored] = useState<string | null>(null)
  const answered = useRef(false)

  useEffect(() => {
    if (!provider?.id) {
      setStored(null)
      return
    }
    ImageStorage.get(`provider-${provider.id}`)
      .then((found) => setStored(found || null))
      .catch((failure) => log.error('Failed to load logo', failure as Error))
  }, [provider])

  /** The dialog answers once, whichever way it closes. */
  const answer = (result: Result) => {
    if (answered.current) return
    answered.current = true
    onDone(result)
  }

  const blank = typed.trim().length === 0
  const accept = () => {
    close()
    answer({ name: typed.trim(), type: kind, logo: stored || undefined })
  }
  const options = TYPES.map(({ value, label, key }) => ({ value, label: key ? t(key) : label }))
  const field = (spacing: number) => ({ style: { marginBottom: spacing } })
  const naming = {
    label: t('settings.provider.add.name.label'),
    extra: t('settings.provider.add.name_description'),
    placeholder: t('settings.provider.add.name.placeholder')
  }

  return (
    <Modal
      {...MODAL}
      width={560}
      closable={false}
      open={open}
      title={t(provider ? 'settings.provider.add.edit_title' : 'settings.provider.add.title')}
      okButtonProps={{ disabled: blank }}
      onOk={accept}
      onCancel={() => {
        close()
        answer(NOTHING)
      }}
      afterClose={() => answer(NOTHING)}
      styles={SPACING}>
      <Preview
        logo={stored}
        seed={typed.trim() || provider?.name || 'P'}
        providerId={provider?.id}
        hint={t('settings.provider.add.preview_hint')}
      />
      <Form layout="vertical">
        <Form.Item {...field(14)} label={naming.label} extra={naming.extra}>
          <Input
            maxLength={32}
            value={typed}
            placeholder={naming.placeholder}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !blank) accept()
            }}
          />
        </Form.Item>
        <Form.Item
          {...field(0)}
          label={t('settings.provider.add.type')}
          extra={t('settings.provider.add.type_description')}>
          <Select value={kind} options={options} onChange={(value: ProviderType) => setKind(value)} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

const popup = popupOf<Provider | undefined, Result>('AddProviderPopup', (provider, { finish }) => (
  <ProviderDialog provider={provider} onDone={finish} />
))

export default {
  hide: popup.hide,
  /** Resolves to the name (empty when cancelled), type and stored logo. */
  show: (provider?: Provider) => popup.show(provider)
}
