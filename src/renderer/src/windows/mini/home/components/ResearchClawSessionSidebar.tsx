import {
  Archive,
  CaretDown,
  CaretRight,
  DownloadSimple,
  FolderOpen,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  PushPin,
  PushPinSlash
} from '@phosphor-icons/react'
import type {
  ResearchClawSessionHistoryGroup,
  ResearchClawSessionHistoryItem
} from '@renderer/services/ResearchClawSessionHistoryService'
import type { ResearchClawTopicSummary } from '@renderer/services/ResearchClawSharedSession'
import { Tooltip } from 'antd'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { getResearchClawScopeLabel } from '../researchClawLabels'

const GROUP_PREVIEW_LIMIT = 5

type Props = {
  activeTopicId?: string
  groups: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>[]
  pendingDeleteTopicId?: string | null
  pinned: ResearchClawSessionHistoryItem<ResearchClawTopicSummary>[]
  onCancelDelete: () => void
  onConfirmDelete: (topic: ResearchClawTopicSummary) => void
  onCreateSessionInGroup: (group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => void
  onDeleteSession: (topic: ResearchClawTopicSummary) => void
  onImportSessionInGroup?: (group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => void
  importingSession?: boolean
  onSelectTopic: (topic: ResearchClawTopicSummary) => void
  onRenameSession: (topic: ResearchClawTopicSummary, title: string) => void
  onTogglePin: (topic: ResearchClawTopicSummary) => void
}

type TranslateFn = ReturnType<typeof useTranslation>['t']

const formatSidebarTime = (t: TranslateFn, updatedAt?: string) => {
  if (!updatedAt) {
    return t('openclaw.sidebar.no_record')
  }

  const date = new Date(updatedAt)
  if (Number.isNaN(date.getTime())) {
    return t('openclaw.sidebar.no_record')
  }

  const diffMs = Date.now() - date.getTime()
  if (diffMs >= 0 && diffMs < 60 * 1000) {
    return t('openclaw.sidebar.just_now')
  }
  if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
    return t('openclaw.sidebar.minutes_ago', { count: Math.max(1, Math.floor(diffMs / (60 * 1000))) })
  }
  if (diffMs >= 0 && diffMs < 24 * 60 * 60 * 1000) {
    return t('openclaw.sidebar.hours_ago', { count: Math.floor(diffMs / (60 * 60 * 1000)) })
  }
  if (diffMs >= 0 && diffMs < 7 * 24 * 60 * 60 * 1000) {
    return t('openclaw.sidebar.days_ago', { count: Math.floor(diffMs / (24 * 60 * 60 * 1000)) })
  }

  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit' })
}

const getItemSearchText = (item: ResearchClawSessionHistoryItem<ResearchClawTopicSummary>) =>
  [
    item.topic.name,
    item.topic.sessionDirectory,
    item.topic.researchClawMetadata?.boundProjectName,
    item.topic.researchClawMetadata?.lastMessageContext?.projectName,
    item.groupLabel
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

const filterItems = (items: ResearchClawSessionHistoryItem<ResearchClawTopicSummary>[], query: string) => {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) {
    return items
  }

  return items.filter((item) => getItemSearchText(item).includes(normalizedQuery))
}

const groupMatchesSearch = (group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>, query: string) => {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) {
    return true
  }

  return [getResearchClawScopeLabel(group.scope), group.label, group.subtitle, group.workingDirectory]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(normalizedQuery)
}

const toggleSetValue = (current: Set<string>, key: string) => {
  const next = new Set(current)
  if (next.has(key)) {
    next.delete(key)
  } else {
    next.add(key)
  }
  return next
}

export default function ResearchClawSessionSidebar({
  activeTopicId,
  groups,
  pendingDeleteTopicId,
  pinned,
  onCancelDelete,
  onConfirmDelete,
  onCreateSessionInGroup,
  onDeleteSession,
  onImportSessionInGroup,
  importingSession,
  onSelectTopic,
  onRenameSession,
  onTogglePin
}: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set())
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [pinnedCollapsed, setPinnedCollapsed] = useState(false)
  const [pinnedExpanded, setPinnedExpanded] = useState(false)
  const lastAutoExpandedActiveGroupRef = useRef<string | null>(null)
  const filteredPinned = useMemo(() => filterItems(pinned, query), [pinned, query])
  const filteredGroups = useMemo(
    () =>
      groups
        .map((group) => ({ ...group, items: filterItems(group.items, query) }))
        .filter((group) => group.items.length > 0 || groupMatchesSearch(group, query)),
    [groups, query]
  )

  useEffect(() => {
    if (!activeTopicId) {
      return
    }

    if (pinned.some((item) => item.topic.id === activeTopicId)) {
      const marker = `${activeTopicId}:pinned`
      if (lastAutoExpandedActiveGroupRef.current === marker) {
        return
      }
      lastAutoExpandedActiveGroupRef.current = marker
      setPinnedCollapsed(false)
      setPinnedExpanded(true)
      return
    }

    const activeGroup = groups.find((group) => group.items.some((item) => item.topic.id === activeTopicId))
    if (!activeGroup) {
      return
    }

    const marker = `${activeTopicId}:${activeGroup.key}`
    if (lastAutoExpandedActiveGroupRef.current === marker) {
      return
    }
    lastAutoExpandedActiveGroupRef.current = marker

    setCollapsedGroups((current) => {
      if (!current.has(activeGroup.key)) {
        return current
      }
      const next = new Set(current)
      next.delete(activeGroup.key)
      return next
    })
    setExpandedGroups((current) => {
      if (current.has(activeGroup.key)) {
        return current
      }
      const next = new Set(current)
      next.add(activeGroup.key)
      return next
    })
  }, [activeTopicId, groups, pinned])

  return (
    <SidebarRoot data-no-window-drag="true">
      <SearchBox>
        <MagnifyingGlass size={14} weight="bold" />
        <SearchInput
          value={query}
          placeholder={t('openclaw.sidebar.search_placeholder')}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </SearchBox>

      <HistoryScroll>
        {filteredPinned.length > 0 && (
          <PinnedSection
            activeTopicId={activeTopicId}
            collapsed={pinnedCollapsed}
            expanded={pinnedExpanded || !!query.trim()}
            items={filteredPinned}
            pendingDeleteTopicId={pendingDeleteTopicId}
            onCancelDelete={onCancelDelete}
            onConfirmDelete={onConfirmDelete}
            onDeleteSession={onDeleteSession}
            onExpand={() => setPinnedExpanded(true)}
            onSelectTopic={onSelectTopic}
            onToggleCollapsed={() => setPinnedCollapsed((current) => !current)}
            onRenameSession={onRenameSession}
            onTogglePin={onTogglePin}
          />
        )}

        {filteredGroups.map((group) => (
          <HistoryGroupSection
            key={group.key}
            activeTopicId={activeTopicId}
            collapsed={collapsedGroups.has(group.key)}
            expanded={expandedGroups.has(group.key) || !!query.trim()}
            group={group}
            pendingDeleteTopicId={pendingDeleteTopicId}
            onCancelDelete={onCancelDelete}
            onConfirmDelete={onConfirmDelete}
            onCreateSessionInGroup={onCreateSessionInGroup}
            onDeleteSession={onDeleteSession}
            onImportSessionInGroup={onImportSessionInGroup}
            importingSession={importingSession}
            onExpand={() => setExpandedGroups((current) => new Set(current).add(group.key))}
            onSelectTopic={onSelectTopic}
            onToggleCollapsed={() => setCollapsedGroups((current) => toggleSetValue(current, group.key))}
            onRenameSession={onRenameSession}
            onTogglePin={onTogglePin}
          />
        ))}

        {filteredPinned.length === 0 && filteredGroups.length === 0 && (
          <EmptyState>{t('openclaw.sidebar.no_conversations')}</EmptyState>
        )}
      </HistoryScroll>
    </SidebarRoot>
  )
}

function PinnedSection({
  activeTopicId,
  collapsed,
  expanded,
  items,
  pendingDeleteTopicId,
  onCancelDelete,
  onConfirmDelete,
  onDeleteSession,
  onExpand,
  onSelectTopic,
  onToggleCollapsed,
  onRenameSession,
  onTogglePin
}: {
  activeTopicId?: string
  collapsed: boolean
  expanded: boolean
  items: ResearchClawSessionHistoryItem<ResearchClawTopicSummary>[]
  pendingDeleteTopicId?: string | null
  onCancelDelete: () => void
  onConfirmDelete: (topic: ResearchClawTopicSummary) => void
  onDeleteSession: (topic: ResearchClawTopicSummary) => void
  onExpand: () => void
  onSelectTopic: (topic: ResearchClawTopicSummary) => void
  onToggleCollapsed: () => void
  onRenameSession: (topic: ResearchClawTopicSummary, title: string) => void
  onTogglePin: (topic: ResearchClawTopicSummary) => void
}) {
  const { t } = useTranslation()
  const visibleItems = expanded ? items : items.slice(0, GROUP_PREVIEW_LIMIT)
  const hiddenCount = Math.max(0, items.length - visibleItems.length)

  return (
    <HistorySection>
      <SectionHeader>
        <SectionToggle type="button" onClick={onToggleCollapsed}>
          {collapsed ? <CaretRight size={13} weight="bold" /> : <CaretDown size={13} weight="bold" />}
          <SectionText>
            <SectionLabel>{t('openclaw.sidebar.pinned')}</SectionLabel>
          </SectionText>
          <SectionCount>{items.length}</SectionCount>
        </SectionToggle>
      </SectionHeader>
      {!collapsed && (
        <SectionItems>
          {visibleItems.map((item) => (
            <SessionRow
              key={item.topic.id}
              item={item}
              activeTopicId={activeTopicId}
              pendingDeleteTopicId={pendingDeleteTopicId}
              onCancelDelete={onCancelDelete}
              onConfirmDelete={onConfirmDelete}
              onDeleteSession={onDeleteSession}
              onSelectTopic={onSelectTopic}
              onRenameSession={onRenameSession}
              onTogglePin={onTogglePin}
            />
          ))}
          {hiddenCount > 0 && (
            <ExpandMoreButton type="button" onClick={onExpand}>
              {t('openclaw.sidebar.expand_more', { count: hiddenCount })}
            </ExpandMoreButton>
          )}
        </SectionItems>
      )}
    </HistorySection>
  )
}

function HistoryGroupSection({
  activeTopicId,
  collapsed,
  expanded,
  group,
  pendingDeleteTopicId,
  onCancelDelete,
  onConfirmDelete,
  onCreateSessionInGroup,
  onDeleteSession,
  onImportSessionInGroup,
  importingSession,
  onExpand,
  onSelectTopic,
  onToggleCollapsed,
  onRenameSession,
  onTogglePin
}: {
  activeTopicId?: string
  collapsed: boolean
  expanded: boolean
  group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>
  pendingDeleteTopicId?: string | null
  onCancelDelete: () => void
  onConfirmDelete: (topic: ResearchClawTopicSummary) => void
  onCreateSessionInGroup: (group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => void
  onDeleteSession: (topic: ResearchClawTopicSummary) => void
  onImportSessionInGroup?: (group: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>) => void
  importingSession?: boolean
  onExpand: () => void
  onSelectTopic: (topic: ResearchClawTopicSummary) => void
  onToggleCollapsed: () => void
  onRenameSession: (topic: ResearchClawTopicSummary, title: string) => void
  onTogglePin: (topic: ResearchClawTopicSummary) => void
}) {
  const { t } = useTranslation()
  const visibleItems = expanded ? group.items : group.items.slice(0, GROUP_PREVIEW_LIMIT)
  // Global, System and deleted-project groups are named in the UI language; projects and folders by their name
  const groupLabel = getResearchClawScopeLabel(group.scope) || group.label
  const hiddenCount = Math.max(0, group.items.length - visibleItems.length)
  const createTitle =
    group.scope === 'global'
      ? t('openclaw.sidebar.new_chat_global')
      : group.scope === 'system'
        ? t('openclaw.sidebar.new_chat_system')
        : t('openclaw.sidebar.new_chat_in_group', { name: groupLabel })
  const importTitle =
    group.scope === 'global'
      ? t('openclaw.sidebar.import_chat_global', { defaultValue: '导入会话（全局）' })
      : group.scope === 'system'
        ? t('openclaw.sidebar.import_chat_system', { defaultValue: '导入会话（系统）' })
        : t('openclaw.sidebar.import_chat_in_group', { defaultValue: '导入会话到 {{name}}', name: groupLabel })

  return (
    <HistorySection>
      <SectionHeader>
        <SectionToggle type="button" onClick={onToggleCollapsed} title={group.subtitle || groupLabel}>
          {collapsed ? <CaretRight size={13} weight="bold" /> : <CaretDown size={13} weight="bold" />}
          <FolderOpen size={14} weight="bold" />
          <SectionText>
            <SectionLabel>{groupLabel}</SectionLabel>
            {group.subtitle && <SectionSubtitle>{group.subtitle}</SectionSubtitle>}
          </SectionText>
          <SectionCount>{group.items.length}</SectionCount>
        </SectionToggle>
        {group.canCreateSession && (
          <Tooltip placement="top" title={createTitle} mouseLeaveDelay={0} arrow>
            <SectionCreateButton
              type="button"
              aria-label={createTitle}
              onClick={(event) => {
                event.stopPropagation()
                onCreateSessionInGroup(group)
              }}>
              <Plus size={13} weight="bold" />
            </SectionCreateButton>
          </Tooltip>
        )}
        {onImportSessionInGroup && (
          <Tooltip placement="top" title={importTitle} mouseLeaveDelay={0} arrow>
            <SectionCreateButton
              type="button"
              aria-label={importTitle}
              disabled={importingSession}
              onClick={(event) => {
                event.stopPropagation()
                if (!importingSession) {
                  onImportSessionInGroup(group)
                }
              }}>
              <DownloadSimple size={13} weight="bold" />
            </SectionCreateButton>
          </Tooltip>
        )}
      </SectionHeader>
      {!collapsed && (
        <SectionItems>
          {visibleItems.map((item) => (
            <SessionRow
              key={item.topic.id}
              item={item}
              activeTopicId={activeTopicId}
              pendingDeleteTopicId={pendingDeleteTopicId}
              onCancelDelete={onCancelDelete}
              onConfirmDelete={onConfirmDelete}
              onDeleteSession={onDeleteSession}
              onSelectTopic={onSelectTopic}
              onRenameSession={onRenameSession}
              onTogglePin={onTogglePin}
            />
          ))}
          {hiddenCount > 0 && (
            <ExpandMoreButton type="button" onClick={onExpand}>
              {t('openclaw.sidebar.expand_more', { count: hiddenCount })}
            </ExpandMoreButton>
          )}
        </SectionItems>
      )}
    </HistorySection>
  )
}

function SessionRow({
  activeTopicId,
  item,
  pendingDeleteTopicId,
  onCancelDelete,
  onConfirmDelete,
  onDeleteSession,
  onSelectTopic,
  onRenameSession,
  onTogglePin
}: {
  activeTopicId?: string
  item: ResearchClawSessionHistoryItem<ResearchClawTopicSummary>
  pendingDeleteTopicId?: string | null
  onCancelDelete: () => void
  onConfirmDelete: (topic: ResearchClawTopicSummary) => void
  onDeleteSession: (topic: ResearchClawTopicSummary) => void
  onSelectTopic: (topic: ResearchClawTopicSummary) => void
  onRenameSession: (topic: ResearchClawTopicSummary, title: string) => void
  onTogglePin: (topic: ResearchClawTopicSummary) => void
}) {
  const { t } = useTranslation()
  const { topic } = item
  const active = topic.id === activeTopicId
  const metadata = topic.researchClawMetadata
  const statusLabel = item.status?.label
  const confirming = pendingDeleteTopicId === topic.id
  const timeLabel = formatSidebarTime(t, topic.updatedAt)
  const sessionName = topic.name || t('openclaw.sidebar.new_session')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')

  const commitRename = () => {
    const value = draft.trim()
    setEditing(false)
    if (value && value !== sessionName) {
      onRenameSession(topic, value)
    }
  }

  return (
    <SessionRowShell $active={active}>
      {editing ? (
        <RenameInput
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitRename()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setEditing(false)
            }
          }}
          onBlur={commitRename}
        />
      ) : (
        <SessionMainButton type="button" onClick={() => onSelectTopic(topic)}>
          <SessionTitleRow>
            <SessionTitle title={sessionName}>{sessionName}</SessionTitle>
            <SessionTime $tone={item.status?.tone} title={topic.updatedAt || undefined}>
              {statusLabel || timeLabel}
            </SessionTime>
          </SessionTitleRow>
        </SessionMainButton>
      )}
      <RowActions $visible={confirming || editing}>
        {confirming ? (
          <ConfirmActions>
            <ConfirmButton type="button" $danger onClick={() => onConfirmDelete(topic)}>
              {t('openclaw.sidebar.archive_confirm', { defaultValue: '归档' })}
            </ConfirmButton>
            <ConfirmButton type="button" onClick={onCancelDelete}>
              {t('common.cancel')}
            </ConfirmButton>
          </ConfirmActions>
        ) : editing ? null : (
          <>
            <MiniIconButton
              type="button"
              aria-label={t('openclaw.sidebar.rename_session')}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setDraft(sessionName)
                setEditing(true)
              }}>
              <PencilSimple size={13} weight="bold" />
            </MiniIconButton>
            <MiniIconButton
              type="button"
              aria-label={metadata?.pinned ? t('openclaw.sidebar.unpin_session') : t('openclaw.sidebar.pin_session')}
              $active={!!metadata?.pinned}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                onTogglePin(topic)
              }}>
              {metadata?.pinned ? <PushPinSlash size={13} weight="bold" /> : <PushPin size={13} weight="bold" />}
            </MiniIconButton>
            <Tooltip
              placement="top"
              title={t('openclaw.sidebar.archive_session_hint', {
                defaultValue: '归档（可在设置的"已归档会话"中还原）'
              })}
              mouseLeaveDelay={0}>
              <MiniIconButton
                type="button"
                aria-label={t('openclaw.sidebar.archive_session', {
                  defaultValue: '归档会话 {{name}}',
                  name: sessionName
                })}
                onClick={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  onDeleteSession(topic)
                }}>
                <Archive size={13} weight="bold" />
              </MiniIconButton>
            </Tooltip>
          </>
        )}
      </RowActions>
    </SessionRowShell>
  )
}

const SidebarRoot = styled.aside`
  position: relative; display: flex; flex: 1 1 auto; width: 100%; min-width: 0; min-height: 0; height: 100%;
  flex-direction: column; gap: 10px; padding: 12px; box-sizing: border-box;
  border-right: 1px solid var(--researchclaw-mini-panel-border);
  background: color-mix(in srgb, var(--researchclaw-mini-panel-bg) 86%, transparent);
  -webkit-app-region: no-drag;
`

const SearchBox = styled.label`
  display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px;
  border: 1px solid var(--researchclaw-mini-control-border); border-radius: 8px;
  background: var(--researchclaw-mini-control-bg); color: var(--researchclaw-mini-control-icon-muted);
`

const SearchInput = styled.input`
  flex: 1; min-width: 0; border: none; outline: none; background: transparent; color: var(--color-text-1);
  font-size: 13px;

  &::placeholder { color: var(--color-text-3); }
`

const HistoryScroll = styled.div`
  display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 12px; overflow-y: auto;
  padding-right: 2px;
`

const HistorySection = styled.section`
  display: flex; flex-direction: column; gap: 6px;
`

const SectionHeader = styled.div`
  display: flex; align-items: center; gap: 5px; min-width: 0; border-radius: 8px;
  background: color-mix(in srgb, var(--researchclaw-mini-control-muted-bg) 72%, transparent);
  transition: background 0.16s ease;

  &:hover { background: var(--researchclaw-mini-control-muted-bg-hover); }
`

const SectionToggle = styled.button`
  display: flex; flex: 1; align-items: center; gap: 7px; min-width: 0; height: 34px; padding: 0 8px;
  border: none; background: transparent; color: var(--color-text-2); cursor: pointer; text-align: left;
`

const SectionText = styled.span`
  display: flex; flex: 1; min-width: 0; flex-direction: column;
`

const SectionLabel = styled.span`
  display: block; flex: 1; min-width: 0; overflow: hidden; color: var(--color-text-1); font-size: 13px;
  font-weight: 780; text-overflow: ellipsis; white-space: nowrap;
`

const SectionSubtitle = styled.span`
  display: block; overflow: hidden; color: var(--color-text-3); font-size: 11px; text-overflow: ellipsis;
  white-space: nowrap;
`

const SectionCount = styled.span`
  flex: 0 0 auto; margin-left: auto; min-width: 20px; padding: 1px 6px; border-radius: 999px;
  background: var(--researchclaw-mini-control-bg); color: var(--color-text-3); font-size: 11px;
  font-weight: 700; text-align: center;

  /* 悬停显示操作按钮时隐藏角标，避免右侧拥挤 */
  ${SectionHeader}:hover & {
    display: none;
  }
`

const SectionCreateButton = styled.button`
  display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  /* 未悬停时不占布局空间（零宽收起），让角标真正贴到右侧 */
  width: 0; height: 26px; margin-right: 0; padding: 0; border: none; border-radius: 7px;
  background: transparent; color: var(--researchclaw-mini-control-icon-muted); cursor: pointer; opacity: 0;
  overflow: hidden; transition: opacity 0.16s ease, background 0.16s ease, color 0.16s ease;

  ${SectionHeader}:hover &,
  &:focus-visible { width: 26px; margin-right: 4px; opacity: 1; }

  &:hover { background: var(--researchclaw-mini-success-bg); color: var(--color-primary); }
`

const SectionItems = styled.div`
  display: flex; flex-direction: column; gap: 3px; padding-left: 22px;
`

const ExpandMoreButton = styled.button`
  width: fit-content; max-width: 100%; margin: 2px 0 0 0; padding: 4px 8px; border: none; border-radius: 7px;
  background: transparent; color: var(--color-text-3); cursor: pointer; font-size: 12px; text-align: left;

  &:hover { background: var(--researchclaw-mini-control-muted-bg); color: var(--color-text-1); }
`

const SessionRowShell = styled.div<{ $active: boolean }>`
  position: relative; display: flex; align-items: stretch;
  border: 1px solid ${({ $active }) => ($active ? 'var(--researchclaw-mini-control-border)' : 'transparent')};
  border-radius: 8px;
  background: ${({ $active }) =>
    $active
      ? 'color-mix(in srgb, var(--researchclaw-mini-control-muted-bg-hover) 88%, var(--color-text-1) 6%)'
      : 'transparent'};
  box-shadow: none; transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;

  &:hover,
  &:focus-within {
    background: ${({ $active }) =>
      $active
        ? 'color-mix(in srgb, var(--researchclaw-mini-control-muted-bg-hover) 92%, var(--color-text-1) 8%)'
        : 'var(--researchclaw-mini-control-muted-bg)'};
  }
`

const SessionMainButton = styled.button`
  display: flex; width: 100%; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0;
  padding: 7px 8px; border: none; background: transparent; color: var(--color-text-1); cursor: pointer;
  text-align: left;
`

const SessionTitleRow = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) 64px; align-items: center; gap: 7px; min-width: 0;
`

const RenameInput = styled.input`
  flex: 1; min-width: 0; margin: 5px 6px; padding: 5px 8px; border: 1px solid var(--color-primary, #00b96b);
  border-radius: 6px; background: var(--color-background, #fff); color: var(--color-text-1); font-size: 13px;
  outline: none;
`

const SessionTitle = styled.span`
  display: block; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 13px; font-weight: 620;
`

const SessionTime = styled.span<{ $tone?: 'idle' | 'permission' | 'question' | 'running' }>`
  justify-self: end; max-width: 64px; overflow: hidden;
  color: ${({ $tone }) =>
    $tone === 'running'
      ? 'var(--color-primary)'
      : $tone === 'permission' || $tone === 'question'
        ? '#b45309'
        : 'var(--color-text-3)'};
  font-size: 12px; font-weight: 500; text-align: right; text-overflow: ellipsis; white-space: nowrap;
`

const RowActions = styled.div<{ $visible: boolean }>`
  position: absolute; top: 50%; right: 5px; z-index: 2; display: flex; align-items: center;
  justify-content: center; gap: 3px; padding: 2px; border-radius: 8px;
  background: color-mix(in srgb, var(--researchclaw-mini-panel-bg) 84%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--researchclaw-mini-panel-border) 55%, transparent);
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  pointer-events: ${({ $visible }) => ($visible ? 'auto' : 'none')};
  transform: translateY(-50%); transition: opacity 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;

  ${SessionRowShell}:hover &,
  ${SessionRowShell}:focus-within & {
    opacity: 1; pointer-events: auto;
  }
`

const MiniIconButton = styled.button<{ $active?: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0;
  border: none; border-radius: 7px;
  background: ${({ $active }) => ($active ? 'var(--researchclaw-mini-success-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--researchclaw-mini-control-icon-muted)')};
  cursor: pointer;

  &:hover {
    background: var(--researchclaw-mini-control-muted-bg-hover);
    color: var(--researchclaw-mini-control-icon-strong);
  }
`

const ConfirmActions = styled.div`
  display: flex; flex-direction: row; gap: 4px; width: max-content;
`

const ConfirmButton = styled.button<{ $danger?: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; height: 24px; min-width: 40px;
  padding: 0 8px; border: none; border-radius: 7px;
  background: ${({ $danger }) =>
    $danger ? 'var(--researchclaw-mini-danger-bg)' : 'var(--researchclaw-mini-control-muted-bg)'};
  color: ${({ $danger }) => ($danger ? '#b91c1c' : 'var(--color-text-2)')};
  font-size: 12px; cursor: pointer;
`

const EmptyState = styled.div`
  padding: 32px 0; color: var(--color-text-3); font-size: 13px; text-align: center;
`
