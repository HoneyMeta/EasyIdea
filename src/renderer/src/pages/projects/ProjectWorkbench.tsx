/**
 * 首页科研工作台：课题状态标签、卡片上的进度与待办、筛选排序栏、编辑课题弹窗、状态管理弹窗
 */
import {
  ArrowDown,
  ArrowUp,
  CalendarBlank,
  CaretDown,
  ClipboardText,
  GearSix,
  Plus,
  Robot,
  Trash
} from '@phosphor-icons/react'
import { loggerService } from '@renderer/services/LoggerService'
import { ProjectService } from '@renderer/services/ProjectService'
import {
  getNextProjectDueDate,
  getPendingProjectTodos,
  getProjectStatusLabel,
  ProjectWorkbenchService,
  resolveProjectStatus,
  sortProjectTodos
} from '@renderer/services/ProjectWorkbenchService'
import type { Project, ProjectStatusDefinition, ProjectTodo } from '@renderer/types/easyidea'
import type { MenuProps } from 'antd'
import { App, Button, Checkbox, ColorPicker, Dropdown, Input, Modal, Select, Slider, Tooltip } from 'antd'
import type { FC, MouseEvent, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const logger = loggerService.withContext('ProjectWorkbench')

export const PROJECT_STATUS_FILTER_ALL = '__all__'
export const PROJECT_STATUS_FILTER_NONE = '__none__'
export type ProjectSortMode = 'updated' | 'status' | 'due'

const CARD_TODO_PREVIEW_LIMIT = 3
const NEW_STATUS_COLORS = ['#0ea5e9', '#8b5cf6', '#d97706', '#16a34a', '#dc2626', '#64748b']

const stop = (event: MouseEvent) => event.stopPropagation()

function todayIsoDate(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function formatDueDate(dueDate: string): string {
  const [, month, day] = dueDate.split('-')
  return `${Number(month)}/${Number(day)}`
}

/** 首页列表的筛选与排序（纯函数，ProjectsPage 用 useMemo 包一层） */
export function filterAndSortProjects(
  projects: Project[],
  definitions: ProjectStatusDefinition[],
  statusFilter: string,
  sortMode: ProjectSortMode
): Project[] {
  const known = new Set(definitions.map((item) => item.id))
  const effectiveStatus = (project: Project) =>
    project.statusId && known.has(project.statusId) ? project.statusId : undefined

  const filtered = projects.filter((project) => {
    if (statusFilter === PROJECT_STATUS_FILTER_ALL) return true
    if (statusFilter === PROJECT_STATUS_FILTER_NONE) return !effectiveStatus(project)
    return effectiveStatus(project) === statusFilter
  })
  if (sortMode === 'updated') {
    return filtered
  }
  const order = new Map(definitions.map((item, index) => [item.id, index]))
  // projects 已按 updatedAt 倒序，Array.prototype.sort 稳定，相同键时保持最近更新在前
  return [...filtered].sort((left, right) => {
    if (sortMode === 'status') {
      const leftRank = order.get(effectiveStatus(left) || '') ?? Number.MAX_SAFE_INTEGER
      const rightRank = order.get(effectiveStatus(right) || '') ?? Number.MAX_SAFE_INTEGER
      return leftRank - rightRank
    }
    const leftDue = getNextProjectDueDate(left)
    const rightDue = getNextProjectDueDate(right)
    if (leftDue === rightDue) return 0
    if (!leftDue) return 1
    if (!rightDue) return -1
    return leftDue.localeCompare(rightDue)
  })
}

/* ------------------------------------------------------------------ */
/* 状态标签                                                             */
/* ------------------------------------------------------------------ */

interface ProjectStatusPillProps {
  project: Project
  definitions: ProjectStatusDefinition[]
  onManageStatuses: () => void
}

export const ProjectStatusPill: FC<ProjectStatusPillProps> = ({ project, definitions, onManageStatuses }) => {
  const { t } = useTranslation()
  const { message } = App.useApp()
  const status = resolveProjectStatus(project, definitions)

  const menu: MenuProps = {
    selectable: true,
    selectedKeys: [status?.id || PROJECT_STATUS_FILTER_NONE],
    items: [
      ...definitions.map((item) => ({
        key: item.id,
        label: (
          <StatusMenuLabel>
            <StatusDot $color={item.color} />
            {getProjectStatusLabel(item, t)}
          </StatusMenuLabel>
        )
      })),
      { key: PROJECT_STATUS_FILTER_NONE, label: t('projects.workbench.status.unset', '未设置') },
      { type: 'divider' },
      {
        key: '__manage__',
        icon: <GearSix size={14} />,
        label: t('projects.workbench.status.manage', '管理状态…')
      }
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation()
      if (key === '__manage__') {
        onManageStatuses()
        return
      }
      const statusId = key === PROJECT_STATUS_FILTER_NONE ? null : key
      ProjectWorkbenchService.updateStatus(project.id, { statusId, source: 'user' }).catch((error) => {
        logger.error('Failed to update project status', error as Error)
        message.error(t('projects.workbench.saveFailed', '保存失败，请重试'))
      })
    }
  }

  return (
    <Dropdown menu={menu} trigger={['click']} placement="bottomLeft">
      <StatusPill
        type="button"
        $color={status?.color}
        onClick={stop}
        title={t('projects.workbench.status.changeTooltip', '点击切换课题状态')}>
        {status ? <StatusDot $color={status.color} /> : null}
        <span>{status ? getProjectStatusLabel(status, t) : t('projects.workbench.status.setAction', '设置状态')}</span>
        <CaretDown size={10} weight="bold" />
      </StatusPill>
    </Dropdown>
  )
}

/* ------------------------------------------------------------------ */
/* 卡片上的进度 + 待办预览                                               */
/* ------------------------------------------------------------------ */

interface ProjectCardWorkbenchProps {
  project: Project
  onOpenEditor: () => void
}

export const ProjectCardWorkbench: FC<ProjectCardWorkbenchProps> = ({ project, onOpenEditor }) => {
  const { t } = useTranslation()
  const { message } = App.useApp()
  const pending = getPendingProjectTodos(project)
  const preview = pending.slice(0, CARD_TODO_PREVIEW_LIMIT)
  const today = todayIsoDate()
  const hasProgress = typeof project.progress === 'number'

  if (!hasProgress && pending.length === 0) {
    return (
      <WorkbenchEmpty
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onOpenEditor()
        }}>
        <Plus size={12} weight="bold" />
        {t('projects.workbench.card.addPlan', '添加进度或待办')}
      </WorkbenchEmpty>
    )
  }

  const toggle = (todo: ProjectTodo) => {
    ProjectWorkbenchService.updateTodo(project.id, todo.id, { done: !todo.done, source: 'user' }).catch((error) => {
      logger.error('Failed to toggle project todo', error as Error)
      message.error(t('projects.workbench.saveFailed', '保存失败，请重试'))
    })
  }

  return (
    <WorkbenchBlock onClick={stop}>
      {hasProgress && (
        <ProgressRow title={t('projects.workbench.progress.label', '研究进度')}>
          <ProgressTrack>
            <ProgressFill style={{ width: `${project.progress}%` }} />
          </ProgressTrack>
          <ProgressValue>{project.progress}%</ProgressValue>
        </ProgressRow>
      )}
      {preview.length > 0 && (
        <TodoPreviewList>
          {preview.map((todo) => (
            <TodoPreviewItem key={todo.id}>
              <Checkbox checked={todo.done} onChange={() => toggle(todo)}>
                <TodoPreviewText title={todo.text}>{todo.text}</TodoPreviewText>
              </Checkbox>
              {todo.dueDate && (
                <DueTag $overdue={todo.dueDate < today}>
                  <CalendarBlank size={11} />
                  {formatDueDate(todo.dueDate)}
                </DueTag>
              )}
            </TodoPreviewItem>
          ))}
        </TodoPreviewList>
      )}
      <WorkbenchMoreLink type="button" onClick={onOpenEditor}>
        {pending.length > preview.length
          ? t('projects.workbench.card.moreTodos', '还有 {{count}} 项待办', { count: pending.length - preview.length })
          : t('projects.workbench.card.manageTodos', '管理待办')}
      </WorkbenchMoreLink>
    </WorkbenchBlock>
  )
}

/* ------------------------------------------------------------------ */
/* 筛选 / 排序栏                                                        */
/* ------------------------------------------------------------------ */

interface ProjectWorkbenchToolbarProps {
  projects: Project[]
  definitions: ProjectStatusDefinition[]
  statusFilter: string
  sortMode: ProjectSortMode
  onStatusFilterChange: (value: string) => void
  onSortModeChange: (value: ProjectSortMode) => void
  onManageStatuses: () => void
  /** 让科研Claw 汇总全部课题的本周进展 */
  onWeeklyDigest?: () => void
}

export const ProjectWorkbenchToolbar: FC<ProjectWorkbenchToolbarProps> = ({
  projects,
  definitions,
  statusFilter,
  sortMode,
  onStatusFilterChange,
  onSortModeChange,
  onManageStatuses,
  onWeeklyDigest
}) => {
  const { t } = useTranslation()
  const counts = useMemo(() => {
    const known = new Set(definitions.map((item) => item.id))
    const map = new Map<string, number>()
    for (const project of projects) {
      const key = project.statusId && known.has(project.statusId) ? project.statusId : PROJECT_STATUS_FILTER_NONE
      map.set(key, (map.get(key) || 0) + 1)
    }
    return map
  }, [definitions, projects])

  const chips: Array<{ key: string; label: ReactNode; count: number; color?: string }> = [
    { key: PROJECT_STATUS_FILTER_ALL, label: t('projects.workbench.filter.all', '全部'), count: projects.length },
    ...definitions
      .filter((item) => (counts.get(item.id) || 0) > 0 || statusFilter === item.id)
      .map((item) => ({
        key: item.id,
        label: getProjectStatusLabel(item, t),
        count: counts.get(item.id) || 0,
        color: item.color
      })),
    ...((counts.get(PROJECT_STATUS_FILTER_NONE) || 0) > 0 &&
    (counts.get(PROJECT_STATUS_FILTER_NONE) || 0) < projects.length
      ? [
          {
            key: PROJECT_STATUS_FILTER_NONE,
            label: t('projects.workbench.status.unset', '未设置'),
            count: counts.get(PROJECT_STATUS_FILTER_NONE) || 0
          }
        ]
      : [])
  ]

  return (
    <ToolbarRow>
      <FilterChips>
        {chips.map((chip) => (
          <FilterChip
            key={chip.key}
            type="button"
            $active={statusFilter === chip.key}
            onClick={() => onStatusFilterChange(chip.key)}>
            {chip.color && <StatusDot $color={chip.color} />}
            {chip.label}
            <ChipCount>{chip.count}</ChipCount>
          </FilterChip>
        ))}
      </FilterChips>
      <ToolbarActions>
        {onWeeklyDigest && projects.length > 0 ? (
          <Tooltip title={t('projects.weeklyDigest.allTooltip')}>
            <Button size="small" icon={<ClipboardText size={14} />} onClick={onWeeklyDigest}>
              {t('projects.weeklyDigest.allButton')}
            </Button>
          </Tooltip>
        ) : null}
        <Select<ProjectSortMode>
          size="small"
          value={sortMode}
          onChange={onSortModeChange}
          popupMatchSelectWidth={false}
          options={[
            { value: 'updated', label: t('projects.workbench.sort.updated', '最近更新') },
            { value: 'status', label: t('projects.workbench.sort.status', '按状态') },
            { value: 'due', label: t('projects.workbench.sort.due', '按截止日期') }
          ]}
        />
        <Tooltip title={t('projects.workbench.status.manage', '管理状态…')}>
          <Button size="small" icon={<GearSix size={14} />} onClick={onManageStatuses} />
        </Tooltip>
      </ToolbarActions>
    </ToolbarRow>
  )
}

/* ------------------------------------------------------------------ */
/* 编辑课题弹窗：名称、状态、进度、待办（改动即时保存）                   */
/* ------------------------------------------------------------------ */

interface ProjectEditModalProps {
  project: Project | null
  definitions: ProjectStatusDefinition[]
  onClose: () => void
  onManageStatuses: () => void
}

export const ProjectEditModal: FC<ProjectEditModalProps> = ({ project, definitions, onClose, onManageStatuses }) => {
  const { t } = useTranslation()
  const { message } = App.useApp()
  const [name, setName] = useState('')
  const [progressDraft, setProgressDraft] = useState<number | undefined>(undefined)
  const [newTodo, setNewTodo] = useState('')
  const [newTodoDue, setNewTodoDue] = useState('')

  const projectId = project?.id
  useEffect(() => {
    setName(project?.name || '')
    setProgressDraft(project?.progress)
    setNewTodo('')
    setNewTodoDue('')
    // 只在切换到另一个课题时重置草稿，避免实时更新覆盖正在输入的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  if (!project) {
    return null
  }

  const report = (error: unknown) => {
    logger.error('Failed to save project workbench change', error as Error)
    message.error(
      error instanceof Error && error.message ? error.message : t('projects.workbench.saveFailed', '保存失败，请重试')
    )
  }

  const saveName = () => {
    const normalized = name.trim()
    if (!normalized) {
      message.warning(t('projects.workbench.edit.nameRequired', '课题名称不能为空'))
      setName(project.name)
      return
    }
    if (normalized !== project.name) {
      ProjectService.update(project.id, { name: normalized }).catch(report)
    }
  }

  const addTodo = () => {
    if (!newTodo.trim()) return
    ProjectWorkbenchService.addTodo(project.id, { text: newTodo, dueDate: newTodoDue || undefined, source: 'user' })
      .then(() => {
        setNewTodo('')
        setNewTodoDue('')
      })
      .catch(report)
  }

  const todos = sortProjectTodos(project.todos)
  const latestChange = project.statusHistory?.[0]

  return (
    <Modal
      open
      width={560}
      title={t('projects.workbench.edit.title', '编辑课题')}
      onCancel={onClose}
      footer={
        <Button type="primary" onClick={onClose}>
          {t('projects.workbench.edit.done', '完成')}
        </Button>
      }
      destroyOnHidden>
      <EditForm>
        <FieldLabel>{t('projects.workbench.edit.name', '课题名称')}</FieldLabel>
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onPressEnter={saveName}
        />

        <FieldRow>
          <FieldColumn>
            <FieldLabel>{t('projects.workbench.status.label', '课题状态')}</FieldLabel>
            <Select
              allowClear
              placeholder={t('projects.workbench.status.unset', '未设置')}
              value={resolveProjectStatus(project, definitions)?.id}
              onChange={(value?: string) =>
                ProjectWorkbenchService.updateStatus(project.id, { statusId: value ?? null, source: 'user' }).catch(
                  report
                )
              }
              options={definitions.map((item) => ({
                value: item.id,
                label: (
                  <StatusMenuLabel>
                    <StatusDot $color={item.color} />
                    {getProjectStatusLabel(item, t)}
                  </StatusMenuLabel>
                )
              }))}
              popupRender={(menu) => (
                <>
                  {menu}
                  <ManageStatusesLink type="button" onClick={onManageStatuses}>
                    <GearSix size={13} />
                    {t('projects.workbench.status.manage', '管理状态…')}
                  </ManageStatusesLink>
                </>
              )}
            />
          </FieldColumn>
          <FieldColumn>
            <FieldLabel>
              {t('projects.workbench.progress.label', '研究进度')}
              <ProgressValue>{typeof progressDraft === 'number' ? `${progressDraft}%` : '—'}</ProgressValue>
            </FieldLabel>
            <Slider
              min={0}
              max={100}
              step={5}
              value={progressDraft ?? 0}
              onChange={(value) => setProgressDraft(value)}
              onChangeComplete={(value) =>
                ProjectWorkbenchService.updateStatus(project.id, { progress: value, source: 'user' }).catch(report)
              }
            />
          </FieldColumn>
        </FieldRow>
        {latestChange && (
          <LatestChange>
            {latestChange.source === 'ai' && <Robot size={12} />}
            {t('projects.workbench.edit.lastChange', '最近更新：{{time}}', {
              time: new Date(latestChange.at).toLocaleString()
            })}
            {latestChange.source === 'ai' ? ` · ${t('projects.workbench.byAi', 'AI 更新')}` : ''}
            {latestChange.note ? ` · ${latestChange.note}` : ''}
          </LatestChange>
        )}

        <FieldLabel>{t('projects.workbench.todos.title', '待办')}</FieldLabel>
        <TodoEditorList>
          {todos.length === 0 && (
            <TodoEmpty>{t('projects.workbench.todos.empty', '还没有待办，下面添加第一条')}</TodoEmpty>
          )}
          {todos.map((todo) => (
            <TodoEditorItem key={todo.id} $done={todo.done}>
              <Checkbox
                checked={todo.done}
                onChange={(event) =>
                  ProjectWorkbenchService.updateTodo(project.id, todo.id, {
                    done: event.target.checked,
                    source: 'user'
                  }).catch(report)
                }
              />
              <TodoEditorText title={todo.text}>
                {todo.text}
                {todo.source === 'ai' && (
                  <Tooltip title={t('projects.workbench.byAi', 'AI 更新')}>
                    <AiMark>
                      <Robot size={11} />
                    </AiMark>
                  </Tooltip>
                )}
              </TodoEditorText>
              <DueInput
                type="date"
                size="small"
                value={todo.dueDate || ''}
                onChange={(event) =>
                  ProjectWorkbenchService.updateTodo(project.id, todo.id, {
                    dueDate: event.target.value || null,
                    source: 'user'
                  }).catch(report)
                }
              />
              <Tooltip title={t('projects.workbench.todos.remove', '删除')}>
                <Button
                  size="small"
                  type="text"
                  icon={<Trash size={14} />}
                  onClick={() => ProjectWorkbenchService.removeTodo(project.id, todo.id).catch(report)}
                />
              </Tooltip>
            </TodoEditorItem>
          ))}
        </TodoEditorList>
        <TodoAddRow>
          <Input
            value={newTodo}
            maxLength={200}
            placeholder={t('projects.workbench.todos.placeholder', '例如：补充消融实验、回复审稿意见第 3 条')}
            onChange={(event) => setNewTodo(event.target.value)}
            onPressEnter={addTodo}
          />
          <DueInput type="date" value={newTodoDue} onChange={(event) => setNewTodoDue(event.target.value)} />
          <Button icon={<Plus size={14} />} onClick={addTodo} disabled={!newTodo.trim()}>
            {t('projects.workbench.todos.add', '添加')}
          </Button>
        </TodoAddRow>
      </EditForm>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* 状态管理弹窗                                                         */
/* ------------------------------------------------------------------ */

interface ProjectStatusManagerModalProps {
  open: boolean
  definitions: ProjectStatusDefinition[]
  onClose: () => void
}

export const ProjectStatusManagerModal: FC<ProjectStatusManagerModalProps> = ({ open, definitions, onClose }) => {
  const { t } = useTranslation()
  const { message } = App.useApp()
  const [draft, setDraft] = useState<ProjectStatusDefinition[]>(definitions)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setDraft(definitions.map((item) => ({ ...item })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const patch = (index: number, change: Partial<ProjectStatusDefinition>) =>
    setDraft((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...change } : item)))

  const move = (index: number, delta: number) =>
    setDraft((current) => {
      const target = index + delta
      if (target < 0 || target >= current.length) return current
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })

  const save = async () => {
    const cleaned = draft.map((item) => {
      const name = item.name?.trim() || undefined
      // 内置状态名字没改（或清空）时不存 name，继续跟随界面语言显示
      const builtinLabel = item.builtin ? getProjectStatusLabel({ ...item, name: undefined }, t) : undefined
      return { ...item, name: name && name !== builtinLabel ? name : undefined }
    })
    if (cleaned.some((item) => !item.builtin && !item.name)) {
      message.warning(t('projects.workbench.manager.nameRequired', '自定义状态需要填写名称'))
      return
    }
    if (cleaned.length === 0) {
      message.warning(t('projects.workbench.manager.atLeastOne', '至少保留一个状态'))
      return
    }
    setSaving(true)
    try {
      await ProjectWorkbenchService.saveStatusDefinitions(cleaned)
      onClose()
    } catch (error) {
      logger.error('Failed to save project status definitions', error as Error)
      message.error(t('projects.workbench.saveFailed', '保存失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      width={480}
      title={t('projects.workbench.manager.title', '管理课题状态')}
      onCancel={onClose}
      onOk={() => void save()}
      okText={t('projects.workbench.manager.save', '保存')}
      confirmLoading={saving}
      destroyOnHidden>
      <ManagerHint>
        {t('projects.workbench.manager.hint', '状态对所有课题生效。删除某个状态后，正在使用它的课题会变为「未设置」。')}
      </ManagerHint>
      <ManagerList>
        {draft.map((item, index) => (
          <ManagerRow key={item.id}>
            <ColorPicker
              size="small"
              value={item.color}
              disabledAlpha
              onChangeComplete={(color) => patch(index, { color: color.toHexString() })}
            />
            <Input
              size="small"
              maxLength={20}
              value={item.name ?? (item.builtin ? getProjectStatusLabel(item, t) : '')}
              onChange={(event) => patch(index, { name: event.target.value })}
            />
            <Button
              size="small"
              type="text"
              icon={<ArrowUp size={13} />}
              disabled={index === 0}
              onClick={() => move(index, -1)}
            />
            <Button
              size="small"
              type="text"
              icon={<ArrowDown size={13} />}
              disabled={index === draft.length - 1}
              onClick={() => move(index, 1)}
            />
            <Button
              size="small"
              type="text"
              danger
              icon={<Trash size={13} />}
              onClick={() => setDraft((current) => current.filter((_, itemIndex) => itemIndex !== index))}
            />
          </ManagerRow>
        ))}
      </ManagerList>
      <Button
        icon={<Plus size={14} />}
        onClick={() =>
          setDraft((current) => [
            ...current,
            ProjectWorkbenchService.createCustomStatus(
              t('projects.workbench.manager.newStatus', '新状态'),
              NEW_STATUS_COLORS[current.length % NEW_STATUS_COLORS.length]
            )
          ])
        }>
        {t('projects.workbench.manager.add', '添加状态')}
      </Button>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* styles                                                               */
/* ------------------------------------------------------------------ */

const StatusDot = styled.span<{ $color: string }>`
  display: inline-block; flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%;
  background: ${({ $color }) => $color};
`

const StatusMenuLabel = styled.span`
  display: inline-flex; align-items: center; gap: 8px;
`

const StatusPill = styled.button<{ $color?: string }>`
  display: inline-flex; align-items: center; gap: 6px; min-height: 28px; max-width: 150px; padding: 0 10px;
  border-radius: 999px; font-size: 12px; font-weight: 600; cursor: pointer;
  color: ${({ $color }) => $color || 'var(--projects-text-muted, var(--color-text-3))'};
  border: 1px ${({ $color }) => ($color ? 'solid' : 'dashed')}
    ${({ $color }) => ($color ? `color-mix(in srgb, ${$color} 38%, transparent)` : 'var(--color-border)')};
  background: ${({ $color }) => ($color ? `color-mix(in srgb, ${$color} 10%, transparent)` : 'transparent')};

  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  &:hover { filter: brightness(0.96); }
`

const WorkbenchBlock = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin-top: 12px; cursor: default;
`

const WorkbenchEmpty = styled.button`
  display: inline-flex; align-self: flex-start; align-items: center; gap: 4px; margin-top: 12px;
  padding: 2px 0; border: none; background: none; font-size: 12px;
  color: var(--projects-text-soft, var(--color-text-3)); cursor: pointer; opacity: 0.75;

  &:hover { opacity: 1; color: var(--color-primary); }
`

const ProgressRow = styled.div`
  display: flex; align-items: center; gap: 10px;
`

const ProgressTrack = styled.div`
  flex: 1; height: 6px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-border) 70%, transparent); overflow: hidden;
`

const ProgressFill = styled.div`
  height: 100%; border-radius: 999px; background: var(--color-primary); transition: width 0.3s ease;
`

const ProgressValue = styled.span`
  margin-left: 6px; font-size: 12px; font-variant-numeric: tabular-nums;
  color: var(--projects-text-muted, var(--color-text-3));
`

const TodoPreviewList = styled.ul`
  display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none;
`

const TodoPreviewItem = styled.li`
  display: flex; align-items: center; gap: 8px; min-width: 0;

  .ant-checkbox-wrapper { flex: 1; min-width: 0; font-size: 13px; }

  .ant-checkbox-label { min-width: 0; }
`

const TodoPreviewText = styled.span`
  display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text);
`

const DueTag = styled.span<{ $overdue: boolean }>`
  display: inline-flex; flex-shrink: 0; align-items: center; gap: 3px; font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: ${({ $overdue }) => ($overdue ? 'var(--color-error, #dc2626)' : 'var(--projects-text-muted, var(--color-text-3))')};
`

const WorkbenchMoreLink = styled.button`
  align-self: flex-start; padding: 0; border: none; background: none; font-size: 12px;
  color: var(--projects-text-soft, var(--color-text-3)); cursor: pointer;

  &:hover { color: var(--color-primary); }
`

const ToolbarRow = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
`

const FilterChips = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px;
`

const FilterChip = styled.button<{ $active: boolean }>`
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px;
  font-size: 12px; cursor: pointer;
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  font-weight: ${({ $active }) => ($active ? 700 : 500)};
  border: 1px solid ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 45%, transparent)' : 'var(--color-border)')};
  background: ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 10%, transparent)' : 'transparent')};
`

const ChipCount = styled.span`
  font-variant-numeric: tabular-nums; opacity: 0.7;
`

const ToolbarActions = styled.div`
  display: flex; align-items: center; gap: 6px;
`

const EditForm = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const FieldLabel = styled.div`
  display: flex; align-items: center; margin-top: 6px; font-size: 13px; font-weight: 600;
  color: var(--color-text);
`

const FieldRow = styled.div`
  display: grid; grid-template-columns: 1fr 1fr; gap: 16px;

  @media (max-width: 560px) { grid-template-columns: 1fr; }
`

const FieldColumn = styled.div`
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
`

const ManageStatusesLink = styled.button`
  display: flex; align-items: center; gap: 6px; width: 100%; padding: 8px 12px; border: none;
  border-top: 1px solid var(--color-border); background: none; font-size: 13px; color: var(--color-text-2);
  cursor: pointer;

  &:hover { color: var(--color-primary); }
`

const LatestChange = styled.div`
  display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--color-text-3);
`

const TodoEditorList = styled.div`
  display: flex; flex-direction: column; gap: 2px; max-height: 280px; overflow-y: auto;
`

const TodoEmpty = styled.div`
  padding: 10px 0; font-size: 13px; color: var(--color-text-3);
`

const TodoEditorItem = styled.div<{ $done: boolean }>`
  display: grid; grid-template-columns: auto minmax(0, 1fr) 132px auto; align-items: center; gap: 8px;
  padding: 4px 0;
  opacity: ${({ $done }) => ($done ? 0.55 : 1)};
  text-decoration: ${({ $done }) => ($done ? 'line-through' : 'none')};
`

const TodoEditorText = styled.span`
  display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; font-size: 13px;
`

const AiMark = styled.span`
  display: inline-flex; flex-shrink: 0; color: var(--color-primary);
`

const DueInput = styled(Input)`
  width: 132px;
`

const TodoAddRow = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) 132px auto; gap: 8px; margin-top: 4px;
`

const ManagerHint = styled.p`
  margin: 0 0 12px; font-size: 12px; color: var(--color-text-3);
`

const ManagerList = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px; max-height: 360px; overflow-y: auto;
`

const ManagerRow = styled.div`
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto auto; align-items: center; gap: 6px;
`
