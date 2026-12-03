/**
 * The left part of a tool card's header: the tool's icon and name, then a one-line summary of the
 * call (file, pattern, command, …) and its numbers (lines, files, results). Known OpenCode tools get
 * their own icon and a translated name; other tools show the name they were given and a wrench.
 */
import {
  FileMagnifyingGlass,
  FileText,
  Folder,
  Globe,
  ListChecks,
  NotePencil,
  PencilSimple,
  Robot,
  Terminal,
  Wrench
} from '@phosphor-icons/react'
import { Flex } from 'antd'
import type { ComponentType, ReactNode } from 'react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** Icon and locale key (under message.tools.labels) of each OpenCode tool that has a card. */
const KNOWN_TOOLS: Record<string, [ComponentType<{ size?: number }>, string]> = {
  Read: [FileText, 'readFile'],
  Task: [Robot, 'task'],
  Bash: [Terminal, 'bash'],
  Glob: [Folder, 'glob'],
  Grep: [FileMagnifyingGlass, 'grep'],
  Write: [FileText, 'write'],
  Edit: [NotePencil, 'edit'],
  MultiEdit: [FileText, 'multiEdit'],
  WebSearch: [Globe, 'webSearch'],
  WebFetch: [Globe, 'webFetch'],
  TodoWrite: [ListChecks, 'todoWrite'],
  Skill: [PencilSimple, 'skill']
}

interface Props {
  toolName: string
  /** Replaces the tool's own icon. */
  icon?: ReactNode
  /** What the call is about, shown after the name and cut off when too long. */
  params?: ReactNode
  stats?: ReactNode
}

function ToolHeader({ toolName, icon, params, stats }: Props) {
  const { t } = useTranslation()
  const known = KNOWN_TOOLS[toolName]
  const ToolIcon = known?.[0] ?? Wrench
  const name = known ? t(`message.tools.labels.${known[1]}`) : toolName

  return (
    <HeaderLine>
      <NameGroup align="center" gap={6}>
        <span className="tool-icon">{icon || <ToolIcon size={14} />}</span>
        <span className="name">{name}</span>
      </NameGroup>
      {params && <Summary>{params}</Summary>}
      {stats && <Numbers>{stats}</Numbers>}
    </HeaderLine>
  )
}

const HeaderLine = styled.div`
  display: flex; align-items: center; gap: 4px; padding: 2px 0;
  width: 100%; max-width: 100%; min-width: 0; overflow: hidden; font-size: 14px;
`

const NameGroup = styled(Flex)`
  flex: 0 1 auto; min-width: 0; font-weight: 500; color: var(--color-text);
  .tool-icon { color: var(--color-primary); }
  .name { max-width: min(32vw, 240px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`

const Summary = styled.span`
  flex: 1; min-width: 0; max-width: 100%;
  font-size: 12px; font-weight: 400; color: var(--color-text-2);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
`

const Numbers = styled.span`
  flex-shrink: 0; font-size: 12px; font-weight: 400; color: var(--color-text-2); white-space: nowrap;
`

export default memo(ToolHeader)
