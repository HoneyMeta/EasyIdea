import type { FC, ReactNode } from 'react'
import styled from 'styled-components'

interface ProjectExplorerPaneProps {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  dataTour?: string
}

const ProjectExplorerPane: FC<ProjectExplorerPaneProps> = ({ title, actions, children, dataTour }) => {
  return (
    <PaneRoot>
      <PaneHeader data-tour={dataTour}>
        {title ? <PaneTitle>{title}</PaneTitle> : null}
        {actions ? <PaneActions>{actions}</PaneActions> : null}
      </PaneHeader>
      <PaneContent>{children}</PaneContent>
    </PaneRoot>
  )
}

export default ProjectExplorerPane

const PaneRoot = styled.div`
  display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--color-background);
  border-right: 1px solid var(--color-border);
`

const PaneHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px;
  min-height: 40px; border-bottom: 1px solid var(--color-border); background: var(--color-background-soft);
`

const PaneTitle = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; font-weight: 600;
  color: var(--color-text-1);
`

const PaneActions = styled.div`
  display: flex; align-items: center; gap: 4px; flex-shrink: 0;
`

const PaneContent = styled.div`
  flex: 1; min-height: 0; display: flex; flex-direction: column;
`
