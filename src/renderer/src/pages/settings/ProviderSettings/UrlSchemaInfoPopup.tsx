import { Eye, EyeSlash } from '@phosphor-icons/react'
import { useAllProviders } from '@renderer/hooks/useProvider'
import type { Provider, ProviderType } from '@renderer/types'
import { getFancyProviderName, maskApiKey } from '@renderer/utils'
import { Button, Descriptions, Modal } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MODAL, popupOf, useOpen } from '../popup'

/** A key handed over by an easyidea://providers/api-keys link. */
type KeyLink = { id: string; apiKey: string; baseUrl: string; type?: ProviderType; name?: string }

/** `updatedProvider` is undefined when nothing changes (cancelled, or the key and host are there already). */
type Result = { updatedProvider?: Provider; isNew: boolean; displayName: string }

const keysOf = (stored: string) => stored.split(',').flatMap((key) => (key.trim() ? [key.trim()] : []))

/** A provider the link names but the app does not have yet. */
const fresh = ({ id, name, type, baseUrl }: KeyLink): Provider => ({
  id,
  name: name || id,
  type: type ? type : 'openai',
  apiKey: '',
  apiHost: baseUrl ?? '',
  models: [],
  enabled: true,
  isSystem: false
})

/** Shows what a key link would add (or change) on which provider and asks to go ahead. */
const KeyLinkDialog: FC<{ link: KeyLink; onDone: (result: Result) => void }> = ({ link, onDone }) => {
  const { t } = useTranslation()
  const { apiKey, baseUrl } = link
  const known = useAllProviders().find((provider) => provider.id === link.id)
  const [open, close] = useOpen()
  const [revealed, setRevealed] = useState(false)

  const target = known ?? fresh(link)
  const displayName = getFancyProviderName(target)
  const named = { provider: displayName }
  const newKey = apiKey.trim()
  const storedKeys = target.apiKey?.trim() ? keysOf(target.apiKey) : []
  const keyKnown = storedKeys.includes(newKey)
  const hostChanges = Boolean(baseUrl) && baseUrl !== target.apiHost
  const finish = (updatedProvider?: Provider) => {
    close()
    onDone({ updatedProvider, isNew: !known, displayName })
  }

  const accept = () => {
    let keys = target.apiKey
    if (!keyKnown) keys = storedKeys.length > 0 ? `${target.apiKey},${newKey}` : newKey
    const host = hostChanges ? baseUrl : target.apiHost
    const unchanged = keys === target.apiKey && host === target.apiHost
    finish(unchanged ? undefined : { ...target, apiKey: keys, apiHost: host })
  }

  const Shown = revealed ? Eye : EyeSlash
  const keyRow = (
    <div className="flex w-full justify-between">
      {revealed ? apiKey : maskApiKey(apiKey)}
      <Button
        type="link"
        size="small"
        icon={<Shown size={16} color="var(--color-text-3)" />}
        onClick={() => setRevealed((now) => !now)}
      />
    </div>
  )
  const items = [
    { key: 'name', label: t('settings.models.provider_name'), children: displayName },
    { key: 'id', label: t('settings.models.provider_id'), children: target.id },
    ...(baseUrl ? [{ key: 'url', label: t('settings.models.base_url'), children: baseUrl }] : []),
    { key: 'key', label: t('settings.models.api_key'), children: keyRow }
  ]
  const buttons = {
    okText: t(keyKnown ? 'common.confirm' : 'common.add'),
    okButtonProps: { disabled: keyKnown && !hostChanges },
    cancelText: t('common.cancel')
  }
  const question = keyKnown ? 'settings.models.provider_key_already_exists' : 'settings.models.provider_key_add_confirm'

  return (
    <Modal
      {...MODAL}
      width={500}
      open={open}
      title={t('settings.models.provider_key_confirm_title', named)}
      {...buttons}
      onOk={accept}
      onCancel={() => finish()}>
      <div className="my-3">
        <Descriptions bordered column={1} size="small" items={items} />
        <div className="mt-4 text-[var(--color-text)]">{t(question, named)}</div>
      </div>
    </Modal>
  )
}

export default popupOf<KeyLink, Result>('UrlSchemaInfoPopup', (link, { finish }) => (
  <KeyLinkDialog link={link} onDone={finish} />
))
