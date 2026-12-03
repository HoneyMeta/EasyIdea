import i18n from '@renderer/i18n'
import { isBuiltinMCPServer, type MCPServer } from '@renderer/types'

import { notice } from '../notify'

export { failureDialog, messageOf, notice } from '../notify'

export const isWorkspaceServer = (server: MCPServer) => server.origin === 'workspace-mcp'

/** Servers read from a workspace .mcp.json cannot be changed from the app. */
export const refuseWorkspace = () => notice.hint('settings.mcp.workspaceReadonly', '工作区导入 MCP 为只读')

/**
 * Deleting a server: workspace and built-in servers are refused with a hint; any other is removed
 * after the user confirms, first in the main process, then from the store.
 */
export function askToRemove(server: MCPServer, forget: (id: string) => void, afterwards?: () => void) {
  if (isWorkspaceServer(server)) {
    refuseWorkspace()
    return
  }
  if (isBuiltinMCPServer(server)) {
    notice.hint('settings.mcp.builtinUninstallHint')
    return
  }
  window.modal.confirm({
    centered: true,
    title: i18n.t('settings.mcp.deleteServer'),
    content: i18n.t('settings.mcp.deleteServerConfirm'),
    onOk: async () => {
      await window.api.mcp.removeServer(server)
      forget(server.id)
      notice.done('settings.mcp.deleteSuccess')
      afterwards?.()
    }
  })
}
