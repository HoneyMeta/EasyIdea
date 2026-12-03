import { ArrowsClockwise, PushPin, PushPinSlash } from '@phosphor-icons/react'
import type {
  OpenCodeMemoryListRequest,
  OpenCodeMemoryRecord,
  OpenCodeMemoryScope,
  OpenCodeMemoryStats
} from '@shared/openCodeMemory'
import { App, Button, Input, Modal, Popconfirm, Space, Switch, Table, Tag, Tooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { FC, Key } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type MemoryManagerProps = {
  scope: OpenCodeMemoryScope
  projectPath?: string
  projectName?: string
  refreshKey?: number
  showScopeTag?: boolean
}

type EditState =
  | {
      mode: 'add'
      record?: undefined
    }
  | {
      mode: 'edit'
      record: OpenCodeMemoryRecord
    }
  | null

const DEFAULT_PAGE_SIZE = 20

function stringifyMemoryLog(value: unknown) {
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(
      value,
      (_key, item) => {
        if (!item || typeof item !== 'object') {
          return item
        }
        if (seen.has(item)) {
          return '[Circular]'
        }
        seen.add(item)
        if (item instanceof Error) {
          return {
            name: item.name,
            message: item.message,
            stack: item.stack,
            ...('cause' in item ? { cause: (item as Error & { cause?: unknown }).cause } : {})
          }
        }
        return item
      },
      2
    )
  } catch (error) {
    return `Unable to stringify memory log: ${error instanceof Error ? error.message : String(error)}`
  }
}

function logMemoryOperationError(
  operation: string,
  context: {
    error: unknown
    payload?: unknown
    projectPath?: string
    result?: unknown
    scope: OpenCodeMemoryScope
  }
) {
  // eslint-disable-next-line no-restricted-syntax -- Support diagnostics need a copyable DevTools console payload.
  console.error(`[EasyIdea Memory] ${operation} failed\n${stringifyMemoryLog(context)}`, context)
}

const OpenCodeMemoryManager: FC<MemoryManagerProps> = ({
  scope,
  projectPath,
  projectName,
  refreshKey = 0,
  showScopeTag = true
}) => {
  const { t } = useTranslation()
  const { modal } = App.useApp()
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [loading, setLoading] = useState(false)
  const [records, setRecords] = useState<OpenCodeMemoryRecord[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<OpenCodeMemoryStats | null>(null)
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([])
  const [editState, setEditState] = useState<EditState>(null)
  const [draftContent, setDraftContent] = useState('')
  const [draftTags, setDraftTags] = useState('')
  const [togglingIds, setTogglingIds] = useState<Set<string>>(() => new Set())
  const [saving, setSaving] = useState(false)

  const requestBase = useMemo<OpenCodeMemoryListRequest>(
    () => ({
      page,
      pageSize,
      projectPath,
      query: query.trim() || undefined,
      scope
    }),
    [page, pageSize, projectPath, query, scope]
  )

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await window.api.openCodeMemory.list(requestBase)
      if (!result.success) {
        logMemoryOperationError('list', { error: result.error, payload: requestBase, projectPath, result, scope })
        window.toast.error(result.error.message)
        setRecords([])
        setTotal(0)
        return
      }
      setRecords(result.data.items || [])
      setTotal(result.data.total || 0)
    } finally {
      setLoading(false)
    }
  }, [projectPath, requestBase, scope])

  const loadStats = useCallback(async () => {
    const result = await window.api.openCodeMemory.stats()
    if (result.success) {
      setStats(result.data)
    }
  }, [])

  const refresh = useCallback(async () => {
    await Promise.all([load(), loadStats()])
  }, [load, loadStats])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadStats()
  }, [loadStats])

  useEffect(() => {
    if (refreshKey <= 0) {
      return
    }

    void refresh()
  }, [refresh, refreshKey])

  const openAdd = useCallback(() => {
    setEditState({ mode: 'add' })
    setDraftContent('')
    setDraftTags('')
  }, [])

  const openEdit = useCallback((record: OpenCodeMemoryRecord) => {
    setEditState({ mode: 'edit', record })
    setDraftContent(record.content || '')
    setDraftTags((record.tags || []).join(', '))
  }, [])

  const closeEdit = useCallback(() => {
    setEditState(null)
    setDraftContent('')
    setDraftTags('')
  }, [])

  const saveDraft = useCallback(async () => {
    const content = draftContent.trim()
    if (!content) {
      window.toast.warning(t('opencodeMemory.manager.emptyContent', '请输入记忆内容'))
      return
    }
    setSaving(true)
    try {
      const tags = draftTags
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
      const payload =
        editState?.mode === 'edit'
          ? {
              id: editState.record.id,
              content,
              tags
            }
          : {
              content,
              projectName,
              projectPath,
              scope,
              tags
            }
      const result =
        editState?.mode === 'edit'
          ? await window.api.openCodeMemory.update(payload)
          : await window.api.openCodeMemory.add(payload)
      if (!result.success) {
        logMemoryOperationError(editState?.mode === 'edit' ? 'update' : 'add', {
          error: result.error,
          payload,
          projectPath,
          result,
          scope
        })
        window.toast.error(result.error.message)
        return
      }
      window.toast.success(t('opencodeMemory.manager.saved', '已保存'))
      closeEdit()
      await load()
      await loadStats()
    } catch (error) {
      logMemoryOperationError(editState?.mode === 'edit' ? 'update' : 'add', {
        error,
        payload: {
          content,
          projectName,
          projectPath,
          scope,
          tags: draftTags
        },
        projectPath,
        scope
      })
      window.toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }, [closeEdit, draftContent, draftTags, editState, load, loadStats, projectName, projectPath, scope, t])

  const deleteRecord = useCallback(
    async (record: OpenCodeMemoryRecord) => {
      const result = await window.api.openCodeMemory.delete({ id: record.id })
      if (!result.success) {
        logMemoryOperationError('delete', {
          error: result.error,
          payload: { id: record.id },
          projectPath,
          result,
          scope
        })
        window.toast.error(result.error.message)
        return
      }
      window.toast.success(t('opencodeMemory.manager.deleted', '已删除'))
      await load()
      await loadStats()
    },
    [load, loadStats, projectPath, scope, t]
  )

  const bulkDelete = useCallback(async () => {
    const ids = selectedRowKeys.map(String)
    if (ids.length === 0) {
      return
    }
    const confirmed = await new Promise<boolean>((resolve) => {
      modal.confirm({
        centered: true,
        content: t('opencodeMemory.manager.bulkDeleteConfirm', '确定删除选中的记忆吗？'),
        okText: t('common.delete', '删除'),
        okButtonProps: { danger: true },
        title: t('opencodeMemory.manager.bulkDeleteTitle', '批量删除'),
        onCancel: () => resolve(false),
        onOk: () => resolve(true)
      })
    })
    if (!confirmed) {
      return
    }
    const result = await window.api.openCodeMemory.bulkDelete({ ids })
    if (!result.success) {
      logMemoryOperationError('bulkDelete', { error: result.error, payload: { ids }, projectPath, result, scope })
      window.toast.error(result.error.message)
      return
    }
    setSelectedRowKeys([])
    window.toast.success(t('opencodeMemory.manager.deleted', '已删除'))
    await load()
    await loadStats()
  }, [load, loadStats, modal, projectPath, scope, selectedRowKeys, t])

  const togglePin = useCallback(
    async (record: OpenCodeMemoryRecord) => {
      const result = record.isPinned
        ? await window.api.openCodeMemory.unpin({ id: record.id })
        : await window.api.openCodeMemory.pin({ id: record.id })
      if (!result.success) {
        logMemoryOperationError(record.isPinned ? 'unpin' : 'pin', {
          error: result.error,
          payload: { id: record.id },
          projectPath,
          result,
          scope
        })
        window.toast.error(result.error.message)
        return
      }
      await load()
    },
    [load, projectPath, scope]
  )

  const toggleEnabled = useCallback(
    async (record: OpenCodeMemoryRecord, enabled: boolean) => {
      setTogglingIds((current) => new Set(current).add(record.id))
      const payload = { enabled, id: record.id }
      try {
        const result = await window.api.openCodeMemory.update(payload)
        if (!result.success) {
          logMemoryOperationError('setEnabled', {
            error: result.error,
            payload,
            projectPath,
            result,
            scope
          })
          window.toast.error(result.error.message)
          return
        }
        setRecords((current) => current.map((item) => (item.id === record.id ? { ...item, enabled } : item)))
        window.toast.success(
          enabled
            ? t('opencodeMemory.manager.enabledToast', '已启用这条记忆')
            : t('opencodeMemory.manager.disabledToast', '已停用这条记忆')
        )
        await load()
      } catch (error) {
        logMemoryOperationError('setEnabled', {
          error,
          payload,
          projectPath,
          scope
        })
        window.toast.error(error instanceof Error ? error.message : String(error))
      } finally {
        setTogglingIds((current) => {
          const next = new Set(current)
          next.delete(record.id)
          return next
        })
      }
    },
    [load, projectPath, scope, t]
  )

  const columns = useMemo<ColumnsType<OpenCodeMemoryRecord>>(
    () => [
      {
        title: t('opencodeMemory.manager.columns.content', '内容'),
        dataIndex: 'content',
        render: (value: string, record) => (
          <ContentCell>
            <ContentText>{value}</ContentText>
            <MetaLine>
              {showScopeTag && (
                <Tag>
                  {record.projectPath
                    ? t('opencodeMemory.scope.project', '项目')
                    : t('opencodeMemory.scope.global', '全局')}
                </Tag>
              )}
              {(record.tags || []).slice(0, 4).map((tag) => (
                <Tag key={tag}>{tag}</Tag>
              ))}
              {record.enabled === false && <Tag color="default">{t('opencodeMemory.manager.disabled', '已停用')}</Tag>}
            </MetaLine>
          </ContentCell>
        )
      },
      {
        title: t('opencodeMemory.manager.columns.enabled', '启用'),
        dataIndex: 'enabled',
        width: 86,
        render: (_value, record) =>
          record.type === 'prompt' ? (
            <MutedText>{t('opencodeMemory.manager.promptReadonly', '提示')}</MutedText>
          ) : (
            <Tooltip
              title={
                record.enabled === false
                  ? t('opencodeMemory.manager.enableMemory', '启用后会重新参与会话记忆')
                  : t('opencodeMemory.manager.disableMemory', '停用后不再注入给 AI')
              }>
              <Switch
                size="small"
                checked={record.enabled !== false}
                loading={togglingIds.has(record.id)}
                onChange={(checked) => toggleEnabled(record, checked)}
              />
            </Tooltip>
          )
      },
      {
        title: t('opencodeMemory.manager.columns.updatedAt', '时间'),
        dataIndex: 'updatedAt',
        width: 170,
        render: (_value, record) => (
          <TimeText>{new Date(record.updatedAt || record.createdAt).toLocaleString()}</TimeText>
        )
      },
      {
        title: t('opencodeMemory.manager.columns.actions', '操作'),
        width: 180,
        render: (_value, record) => (
          <Space size={4}>
            <Tooltip
              title={
                record.isPinned
                  ? t('opencodeMemory.manager.unpin', '取消置顶')
                  : t('opencodeMemory.manager.pin', '置顶')
              }>
              <Button
                size="small"
                type="text"
                icon={record.isPinned ? <PushPinSlash size={16} /> : <PushPin size={16} />}
                onClick={() => togglePin(record)}
              />
            </Tooltip>
            <Button size="small" type="link" onClick={() => openEdit(record)}>
              {t('common.edit', '编辑')}
            </Button>
            <Popconfirm
              title={t('opencodeMemory.manager.deleteConfirm', '确定删除这条记忆吗？')}
              okText={t('common.delete', '删除')}
              cancelText={t('common.cancel', '取消')}
              okButtonProps={{ danger: true }}
              onConfirm={() => deleteRecord(record)}>
              <Button size="small" type="link" danger>
                {t('common.delete', '删除')}
              </Button>
            </Popconfirm>
          </Space>
        )
      }
    ],
    [deleteRecord, openEdit, showScopeTag, t, toggleEnabled, togglePin, togglingIds]
  )

  return (
    <ManagerShell>
      <StatsRow>
        <StatItem>
          <StatValue>{stats?.total ?? '-'}</StatValue>
          <StatLabel>{t('opencodeMemory.manager.stats.total', '全部记忆')}</StatLabel>
        </StatItem>
        <StatItem>
          <StatValue>{stats?.byScope.project ?? '-'}</StatValue>
          <StatLabel>{t('opencodeMemory.manager.stats.project', '项目记忆')}</StatLabel>
        </StatItem>
        <StatItem>
          <StatValue>{stats?.byScope.user ?? '-'}</StatValue>
          <StatLabel>{t('opencodeMemory.manager.stats.global', '全局偏好')}</StatLabel>
        </StatItem>
      </StatsRow>
      <Toolbar>
        <Input.Search
          allowClear
          value={query}
          placeholder={t('opencodeMemory.manager.searchPlaceholder', '搜索记忆')}
          onChange={(event) => {
            setQuery(event.target.value)
            setPage(1)
          }}
          onSearch={() => {
            setPage(1)
            void load()
          }}
        />
        <Button type="primary" onClick={openAdd}>
          {t('opencodeMemory.manager.add', '新增记忆')}
        </Button>
        <Button icon={<ArrowsClockwise size={16} />} loading={loading} onClick={refresh}>
          {t('common.refresh', '刷新')}
        </Button>
        <Button danger disabled={selectedRowKeys.length === 0} onClick={bulkDelete}>
          {t('opencodeMemory.manager.bulkDelete', '批量删除')}
        </Button>
      </Toolbar>
      <Table
        rowKey="id"
        size="middle"
        loading={loading}
        columns={columns}
        dataSource={records}
        rowClassName={(record) => (record.enabled === false ? 'memory-row-disabled' : '')}
        rowSelection={{
          selectedRowKeys,
          onChange: setSelectedRowKeys,
          getCheckboxProps: (record) => ({ disabled: record.type === 'prompt' })
        }}
        pagination={{
          current: page,
          pageSize,
          showSizeChanger: true,
          total,
          onChange: (nextPage, nextPageSize) => {
            setPage(nextPage)
            setPageSize(nextPageSize)
          }
        }}
      />
      <Modal
        centered
        open={!!editState}
        title={
          editState?.mode === 'edit'
            ? t('opencodeMemory.manager.editTitle', '编辑记忆')
            : t('opencodeMemory.manager.addTitle', '新增记忆')
        }
        okText={t('common.save', '保存')}
        cancelText={t('common.cancel', '取消')}
        confirmLoading={saving}
        onCancel={closeEdit}
        onOk={saveDraft}>
        <ModalForm>
          <Input.TextArea
            rows={8}
            value={draftContent}
            placeholder={t('opencodeMemory.manager.contentPlaceholder', '写下希望 AI 长期记住的事实、偏好或项目知识')}
            onChange={(event) => setDraftContent(event.target.value)}
          />
          <Input
            value={draftTags}
            placeholder={t('opencodeMemory.manager.tagsPlaceholder', '标签，用英文逗号分隔')}
            onChange={(event) => setDraftTags(event.target.value)}
          />
        </ModalForm>
      </Modal>
    </ManagerShell>
  )
}

const ManagerShell = styled.div`
  display: flex; flex-direction: column; gap: 14px; min-width: 0;

  .memory-row-disabled td { background: var(--color-background-soft); }
`

const StatsRow = styled.div`
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;

  @media (max-width: 760px) { grid-template-columns: 1fr; }
`

const StatItem = styled.div`
  min-width: 0; padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 8px;
  background: var(--color-background-soft);
`

const StatValue = styled.div`
  font-size: 22px; font-weight: 700; line-height: 1.2;
`

const StatLabel = styled.div`
  margin-top: 4px; color: var(--color-text-2); font-size: 12px;
`

const Toolbar = styled.div`
  display: grid; grid-template-columns: minmax(220px, 1fr) auto auto auto; gap: 8px;

  @media (max-width: 760px) { grid-template-columns: 1fr; }
`

const ContentCell = styled.div`
  display: flex; flex-direction: column; gap: 8px; min-width: 0;
`

const ContentText = styled.div`
  display: -webkit-box; overflow: hidden; color: var(--color-text); -webkit-box-orient: vertical;
  -webkit-line-clamp: 3; white-space: pre-wrap;
`

const MetaLine = styled.div`
  display: flex; flex-wrap: wrap; gap: 4px;
`

const TimeText = styled.span`
  color: var(--color-text-2); font-size: 12px;
`

const MutedText = styled.span`
  color: var(--color-text-3); font-size: 12px;
`

const ModalForm = styled.div`
  display: flex; flex-direction: column; gap: 10px;
`

export default OpenCodeMemoryManager
