import { loggerService } from '@logger'
import { WorkspaceMcpConfigService } from '@renderer/services/WorkspaceMcpConfigService'
import { useAppSelector } from '@renderer/store'
import { selectActiveProjectId } from '@renderer/store/project'
import type { MCPServer } from '@renderer/types'
import { useEffect, useState } from 'react'

type WorkspaceMcpState = {
  loading: boolean
  projectId?: string
  workspaceRoot?: string
  configPath?: string
  workspaceMcpServers: MCPServer[]
}

const logger = loggerService.withContext('useWorkspaceMcpServers')

export function useWorkspaceMcpServers(): WorkspaceMcpState {
  const activeProjectId = useAppSelector(selectActiveProjectId)
  const researchClawProjectId = useAppSelector((state) => state.researchClaw.task.currentProjectId || undefined)
  const projectId = activeProjectId || researchClawProjectId || undefined
  const [state, setState] = useState<WorkspaceMcpState>({
    loading: false,
    projectId,
    workspaceMcpServers: []
  })

  useEffect(() => {
    let disposed = false

    if (!projectId) {
      setState({
        loading: false,
        projectId: undefined,
        workspaceRoot: undefined,
        configPath: undefined,
        workspaceMcpServers: []
      })
      return () => {
        disposed = true
      }
    }

    setState((current) => ({
      ...current,
      loading: true,
      projectId
    }))

    void WorkspaceMcpConfigService.load({ projectId })
      .then((source) => {
        if (disposed) {
          return
        }

        setState({
          loading: false,
          projectId,
          workspaceRoot: source?.workspaceRoot,
          configPath: source?.configPath,
          workspaceMcpServers: source?.servers ?? []
        })
      })
      .catch((error) => {
        logger.warn('Failed to load workspace MCP servers for UI', {
          projectId,
          error: error instanceof Error ? error.message : String(error)
        })

        if (disposed) {
          return
        }

        setState({
          loading: false,
          projectId,
          workspaceRoot: undefined,
          configPath: undefined,
          workspaceMcpServers: []
        })
      })

    return () => {
      disposed = true
    }
  }, [projectId])

  return state
}
