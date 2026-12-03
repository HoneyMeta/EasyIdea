import { Check } from '@phosphor-icons/react'
import { useMCPServers } from '@renderer/hooks/useMCPServers'
import { getBuiltInMcpServerDescriptionLabel, getMcpTypeLabel } from '@renderer/i18n/label'
import { Button, Popover, Tag } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingTitle } from '..'

const pill = { borderRadius: 20, margin: 0, fontWeight: 500 } as const

const CARD =
  'flex h-[125px] cursor-default flex-col rounded-[var(--list-item-border-radius)] border-[0.5px] border-[var(--color-border)] bg-[var(--color-background)] px-4 py-2.5 transition-all duration-200 hover:border-[var(--color-primary)]'

/** Two lines of the description; hovering shows all of it. */
const SUMMARY =
  'relative line-clamp-2 max-h-[2.8em] w-full cursor-pointer overflow-hidden break-words text-[var(--color-text-2)] text-xs hover:text-[var(--color-text-1)]'

/** The servers that ship with the app, as read-only cards. */
/** Hovering the description shows the whole text in this wide popover. */
const POPOVER_STYLE = { maxWidth: 400 }

const BuiltinMCPServerList: FC = () => {
  const { t } = useTranslation()
  const builtins = useMCPServers().builtinMcpServers
  const needsSetup = t('settings.mcp.requiresConfig')

  return (
    <>
      <SettingTitle style={{ marginBottom: 10, gap: 3 }}>{t('settings.mcp.builtinServers')}</SettingTitle>
      <div className="mb-5 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
        {builtins.map((server) => {
          const about = getBuiltInMcpServerDescriptionLabel(server.name)
          const transport = getMcpTypeLabel(server.type ?? 'stdio')
          const details = (
            <div className="max-w-[350px] whitespace-pre-wrap break-words text-[14px] text-[var(--color-text-1)] leading-normal">
              {about}
              {server.reference ? (
                <a
                  href={server.reference}
                  className="mt-2 inline-block max-w-[350px] whitespace-normal break-words text-[var(--color-primary)] leading-[1.4] no-underline hover:text-[var(--color-primary-hover)] hover:underline">
                  {server.reference}
                </a>
              ) : null}
            </div>
          )
          return (
            <div key={server.id} className={CARD}>
              <div className="mb-[5px] flex items-center">
                <div className="flex flex-1 items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap">
                  <span className="font-medium text-[15px]">{server.name}</span>
                </div>
                <div className="ml-2 flex items-center gap-2">
                  <Button
                    disabled
                    size="small"
                    type="text"
                    icon={<Check style={{ color: 'var(--color-primary)' }} />}
                  />
                </div>
              </div>
              <Popover
                content={details}
                title={server.name}
                placement="topLeft"
                trigger="hover"
                overlayStyle={POPOVER_STYLE}>
                <div className={SUMMARY}>{about}</div>
              </Popover>
              <div className="mt-2.5 flex items-center justify-start gap-1">
                <Tag color="gold" style={pill}>
                  已内置
                </Tag>
                <Tag color="processing" style={pill}>
                  {transport}
                </Tag>
                {server.shouldConfig ? (
                  <Tag color="warning" style={pill}>
                    {needsSetup}
                  </Tag>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

export default BuiltinMCPServerList
