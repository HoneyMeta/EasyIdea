import DmxapiLogo from '@renderer/assets/images/providers/dmxapi-logo.webp'
import DmxapiLogoDark from '@renderer/assets/images/providers/dmxapi-logo-dark.webp'
import { useTheme } from '@renderer/context/ThemeProvider'
import { useProvider } from '@renderer/hooks/useProvider'
import { Radio, Space } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingSubtitle as Subtitle } from '..'

/** The three DMXAPI sites; the chosen one becomes the provider's API host. */
const SITES = [
  {
    host: 'https://www.DMXAPI.cn',
    label: 'settings.provider.dmxapi.platform_official',
    signUp: 'https://www.dmxapi.cn/register'
  },
  {
    host: 'https://www.DMXAPI.com',
    label: 'settings.provider.dmxapi.platform_international',
    signUp: 'https://www.dmxapi.com/register'
  },
  {
    host: 'https://ssvip.DMXAPI.com',
    label: 'settings.provider.dmxapi.platform_enterprise',
    signUp: 'https://ssvip.dmxapi.com/register'
  }
]

const FULL = { width: '100%' }
const COLUMN = { display: 'flex', flexDirection: 'column' as const, gap: 8 }

/** Which site a stored host belongs to; anything not on DMXAPI.com counts as the official site. */
function siteOf(host?: string) {
  if (!host?.includes('DMXAPI.com')) return SITES[0].host
  return host.includes('ssvip') ? SITES[2].host : SITES[1].host
}

/** DMXAPI: its logo and a choice between its three sites, each with a sign-up link. */
const DmxPanel: FC<{ providerId: string }> = ({ providerId }) => {
  const { t } = useTranslation()
  const dark = useTheme().theme === 'dark'
  const { provider: stored, updateProvider: store } = useProvider(providerId)
  const [site, setSite] = useState(() => siteOf(stored.apiHost))
  const keyWord = t('settings.provider.get_api_key')

  const choices = SITES.map(({ host, label, signUp }) => ({
    value: host,
    label: (
      <span>
        {t(label)}{' '}
        <a href={signUp} target="_blank" rel="noopener noreferrer">
          ({keyWord})
        </a>
      </span>
    )
  }))

  return (
    <div className="mt-4 mb-[30px]">
      <Space direction="vertical" style={FULL}>
        <div className="mb-[30px] flex flex-col items-center justify-center">
          <img className="block h-[70px] w-auto" src={dark ? DmxapiLogoDark : DmxapiLogo} />
        </div>
        <Subtitle style={{ marginTop: 5 }}>{t('settings.provider.dmxapi.select_platform')}</Subtitle>
        <Radio.Group
          value={site}
          options={choices}
          style={COLUMN}
          onChange={({ target }) => {
            setSite(target.value)
            store({ ...stored, apiHost: target.value })
          }}
        />
      </Space>
    </div>
  )
}

export default DmxPanel
