import { bindActionCreators, createSelector } from '@reduxjs/toolkit'
import NavigationService from '@renderer/services/NavigationService'
import store, { type RootState, useAppDispatch, useAppSelector } from '@renderer/store'
import {
  addMCPServer,
  deleteMCPServer,
  resolveBuiltinMCPServers,
  resolveEffectiveMCPServers,
  setMCPServers,
  updateMCPServer
} from '@renderer/store/mcp'
import type { MCPServer } from '@renderer/types'
import { IpcChannel } from '@shared/IpcChannel'
import { useMemo } from 'react'

// A server sent by the main process from an install link; the settings open so the user is asked
// to trust it.
const addFromLink = (_event: unknown, server: MCPServer) => {
  store.dispatch(addMCPServer(server))
  NavigationService.navigate?.('/settings/general')
}
window.electron.ipcRenderer.on(IpcChannel.Mcp_AddServer, addFromLink)

const userServers = (state: RootState) => state.mcp.servers
const overrides = (state: RootState) => state.mcp.builtinOverrides

const selectAllServers = createSelector([userServers, overrides], resolveEffectiveMCPServers)
const selectBuiltinServers = createSelector([overrides], resolveBuiltinMCPServers)

/** The MCP server lists (built-in with the user's changes, the user's own, and both together) and their actions. */
export function useMCPServers() {
  const dispatch = useAppDispatch()
  const actions = useMemo(
    () =>
      bindActionCreators({ addMCPServer, updateMCPServer, deleteMCPServer, updateMcpServers: setMCPServers }, dispatch),
    [dispatch]
  )

  return {
    mcpServers: useAppSelector(selectAllServers),
    builtinMcpServers: useAppSelector(selectBuiltinServers),
    userMcpServers: useAppSelector(userServers),
    ...actions
  }
}
