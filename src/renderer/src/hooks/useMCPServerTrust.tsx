import ProtocolInstallWarningContent from '@renderer/pages/settings/MCPSettings/ProtocolInstallWarning'
import { ensureServerTrusted as trustOrAsk, getCommandPreview } from '@renderer/pages/settings/MCPSettings/utils'
import type { MCPServer } from '@renderer/types'
import { modalConfirm } from '@renderer/utils'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { useMCPServers } from './useMCPServers'

/** The texts of the "run this command?" confirmation. */
const WARNING = {
  title: 'settings.mcp.protocolInstallWarning.title',
  message: 'settings.mcp.protocolInstallWarning.message',
  command: 'settings.mcp.protocolInstallWarning.command',
  run: 'settings.mcp.protocolInstallWarning.run'
} as const
const DANGER = { danger: true } as const

/**
 * `ensureServerTrusted(server)`: a server that is not trusted yet (one added from an install
 * link, say) runs only after the user has seen the command it starts and confirmed it. Resolves
 * to the server as saved, or null when the user declines.
 */
export function useMCPServerTrust() {
  const { t } = useTranslation()
  const { updateMCPServer } = useMCPServers()

  const askUser = useCallback(
    (server: MCPServer): Promise<boolean> => {
      const text = (key: keyof typeof WARNING) => t(WARNING[key])
      const content = (
        <ProtocolInstallWarningContent
          {...{ message: text('message'), commandLabel: text('command'), commandPreview: getCommandPreview(server) }}
        />
      )
      return modalConfirm({
        title: text('title'),
        content,
        okText: text('run'),
        okButtonProps: DANGER,
        cancelText: t('common.cancel')
      })
    },
    [t]
  )

  return {
    ensureServerTrusted: useCallback(
      (server: MCPServer): Promise<MCPServer | null> => trustOrAsk(server, askUser, updateMCPServer),
      [askUser, updateMCPServer]
    )
  }
}
