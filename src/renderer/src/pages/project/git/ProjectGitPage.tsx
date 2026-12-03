import { Archive } from '@phosphor-icons/react'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import { useProject } from '@renderer/hooks/useProjects'
import CodingWorkspaceGateway from '@renderer/services/CodingWorkspaceGateway'
import { ProjectService } from '@renderer/services/ProjectService'
import { Space, Splitter } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import type { ChatMode } from '../plan-mode/planTypes'
import ModuleChatPanel from '../shared/ModuleChatPanel'
import GitWorkbench from './GitWorkbench'

const ProjectGitPage: FC = () => {
  const { t } = useTranslation()
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { project } = useProject(id)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const [codeGraphImpactAvailable, setCodeGraphImpactAvailable] = useState(false)
  const [codeGraphImpactLoading, setCodeGraphImpactLoading] = useState(false)
  const [codeGraphWorkspaceRoot, setCodeGraphWorkspaceRoot] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const projectId = id || ''
    const projectDataPath = project?.dataPath || ''
    if (!projectId || !projectDataPath) {
      setCodeGraphImpactAvailable(false)
      setCodeGraphWorkspaceRoot(null)
      return
    }

    setCodeGraphImpactLoading(true)
    void Promise.all([
      CodingWorkspaceGateway.codeGraphStatus(projectId, projectDataPath),
      CodingWorkspaceGateway.getActiveWorkspace(projectId, projectDataPath).catch(() => null)
    ])
      .then(([status, workspace]) => {
        if (!cancelled) {
          const localWorkspaceRoot = workspace?.kind === 'local' ? workspace.rootPath : null
          setCodeGraphWorkspaceRoot(localWorkspaceRoot)
          setCodeGraphImpactAvailable(Boolean(status.supported && status.exists && localWorkspaceRoot))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCodeGraphImpactAvailable(false)
          setCodeGraphWorkspaceRoot(null)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCodeGraphImpactLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [id, project?.dataPath])

  const handleOpenCodeGraphImpact = useCallback(() => {
    if (!id) {
      return
    }
    navigate(`/project/${id}/coding?panel=code-map&impact=1`)
  }, [id, navigate])

  const ensureProjectRepository = useCallback(
    async (repoPath: string) => {
      if (!id || !repoPath) {
        return
      }
      await ProjectService.ensureGitReady({ id, dataPath: repoPath })
    },
    [id]
  )

  return (
    <>
      <Navbar>
        <NavbarCenter style={{ justifyContent: 'space-between', width: '100%', padding: '0 20px' }}>
          <Space>
            <Archive size={20} />
            <span style={{ fontSize: 16, fontWeight: 500 }}>{t('projects.modules.git', '存档')}</span>
            {project?.name && <span style={{ fontSize: 14, color: 'var(--color-text-2)' }}>- {project.name}</span>}
          </Space>
        </NavbarCenter>
      </Navbar>

      <Container>
        <Splitter style={{ height: '100%', width: '100%' }}>
          <Splitter.Panel defaultSize="62%" min="40%" max="80%">
            <GitMainArea>
              <GitWorkbench
                repoPath={project?.dataPath}
                ensureRepository={ensureProjectRepository}
                codeGraphImpactAvailable={codeGraphImpactAvailable}
                codeGraphImpactLoading={codeGraphImpactLoading}
                codeGraphWorkspaceRoot={codeGraphWorkspaceRoot}
                onOpenCodeGraphImpact={handleOpenCodeGraphImpact}
              />
            </GitMainArea>
          </Splitter.Panel>

          <Splitter.Panel defaultSize="38%" min="20%" max="60%">
            <ModuleChatPanel projectId={id || ''} moduleType="git" chatMode={chatMode} onChatModeChange={setChatMode} />
          </Splitter.Panel>
        </Splitter>
      </Container>
    </>
  )
}

const Container = styled.div`
  display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden;
  background: var(--color-background);
`

const GitMainArea = styled.div`
  width: 100%; height: 100%; min-height: 0; overflow: hidden; display: flex;
`

export default ProjectGitPage
