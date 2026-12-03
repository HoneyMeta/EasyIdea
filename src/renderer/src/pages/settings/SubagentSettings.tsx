/**
 * 子 Agent（全局设置页）：列出内置子 Agent（只读）和用户自定义子 Agent（新建 / 编辑 / 删除）。
 * 自定义子 Agent 是 ~/.easyidea/opencode-v2/config/agents/<id>.md（OpenCode 2 自己发现该目录），
 * 读写走主进程 agentRegistry（IPC OpenCodeAgents_*）。
 */
import { ArrowClockwise, Eye, PencilSimple, Plus, Robot, Trash, TreeStructure } from '@phosphor-icons/react'
import { invalidateOpenCodeAgents } from '@renderer/pages/project/shared/opencodeParts/subagents/useOpenCodeAgents'
import { useSubagentLimit } from '@renderer/pages/project/shared/opencodeParts/subagents/useSubagentLimit'
import {
  OPENCODE_SUBAGENT_LIMIT_MAX,
  OPENCODE_SUBAGENT_LIMIT_MIN,
  type OpenCodeAgentInfo,
  validateOpenCodeAgentId
} from '@shared/openCodeAgents'
import { Button, Form, Input, InputNumber, Modal, Popconfirm, Skeleton, Switch } from 'antd'
import type { TFunction } from 'i18next'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingContainer as Page, SettingGroup as Group, SettingHelpText, SettingTitle } from '.'

type EditorState =
  | { mode: 'create' }
  | { mode: 'update'; agent: OpenCodeAgentInfo }
  | { mode: 'view'; agent: OpenCodeAgentInfo }

type EditorValues = {
  description: string
  id: string
  name?: string
  readOnly: boolean
  system: string
}

const REGISTRY_ERROR_KEYS: Record<string, string> = {
  empty_description: 'subagents.settings.errors.descriptionEmpty',
  empty_system: 'subagents.settings.errors.systemEmpty',
  exists: 'subagents.settings.errors.exists',
  invalid_id: 'subagents.settings.errors.idInvalid',
  not_found: 'subagents.settings.errors.notFound',
  reserved_id: 'subagents.settings.errors.idReserved'
}

/** Registry errors arrive as "...OpenCodeAgentRegistryError: <code>: <detail>" through IPC. */
export function describeSubagentRegistryError(error: unknown, t: TFunction, fallbackKey: string): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const code = /\b(empty_description|empty_system|exists|invalid_id|not_found|reserved_id):/.exec(message)?.[1]
  return code ? t(REGISTRY_ERROR_KEYS[code]) : t(fallbackKey)
}

const SubagentSettings: FC = () => {
  const { t, i18n } = useTranslation()
  const { limit: subagentLimit, loaded: subagentLimitLoaded, setLimit: setSubagentLimit } = useSubagentLimit()
  const [agents, setAgents] = useState<OpenCodeAgentInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [form] = Form.useForm<EditorValues>()
  const english = (i18n.resolvedLanguage || i18n.language || '').toLowerCase().startsWith('en')

  const builtins = useMemo(() => agents.filter((agent) => agent.builtin), [agents])
  const customs = useMemo(() => agents.filter((agent) => !agent.builtin), [agents])
  const builtinIds = useMemo(() => builtins.map((agent) => agent.id), [builtins])

  const refresh = useCallback(async () => {
    if (!window.api?.openCodeAgents?.list) return
    setLoading(true)
    try {
      setAgents(await window.api.openCodeAgents.list())
    } catch {
      window.toast.error(t('subagents.settings.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const openEditor = useCallback(
    (state: EditorState) => {
      setEditor(state)
      if (state.mode === 'create') {
        form.setFieldsValue({ description: '', id: '', name: '', readOnly: false, system: '' })
      } else {
        form.setFieldsValue({
          description: state.agent.description,
          id: state.agent.id,
          name: state.agent.builtin ? state.agent.name : state.agent.name === state.agent.id ? '' : state.agent.name,
          readOnly: state.agent.readOnly,
          system: state.agent.system
        })
      }
    },
    [form]
  )

  const handleSave = useCallback(async () => {
    if (!editor || editor.mode === 'view') {
      setEditor(null)
      return
    }
    const values = await form.validateFields().catch(() => null)
    if (!values) return

    setSaving(true)
    try {
      await window.api.openCodeAgents.save({
        mode: editor.mode,
        id: editor.mode === 'update' ? editor.agent.id : values.id.trim(),
        name: values.name?.trim() || undefined,
        description: values.description,
        system: values.system,
        readOnly: Boolean(values.readOnly),
        model: editor.mode === 'update' ? editor.agent.model : undefined,
        color: editor.mode === 'update' ? editor.agent.color : undefined
      })
      window.toast.success(t('subagents.settings.saved'))
      setEditor(null)
      invalidateOpenCodeAgents()
      await refresh()
    } catch (error) {
      window.toast.error(describeSubagentRegistryError(error, t, 'subagents.settings.saveFailed'))
    } finally {
      setSaving(false)
    }
  }, [editor, form, refresh, t])

  const handleDelete = useCallback(
    async (agent: OpenCodeAgentInfo) => {
      setDeletingId(agent.id)
      try {
        await window.api.openCodeAgents.delete(agent.id)
        window.toast.success(t('subagents.settings.deleted'))
        invalidateOpenCodeAgents()
        await refresh()
      } catch (error) {
        window.toast.error(describeSubagentRegistryError(error, t, 'subagents.settings.deleteFailed'))
      } finally {
        setDeletingId(null)
      }
    },
    [refresh, t]
  )

  const validateId = useCallback(
    (_: unknown, value: string) => {
      if (editor?.mode !== 'create') return Promise.resolve()
      const error = validateOpenCodeAgentId(value, builtinIds)
      if (!error) {
        return customs.some((agent) => agent.id === value.trim())
          ? Promise.reject(new Error(t('subagents.settings.errors.exists')))
          : Promise.resolve()
      }
      const key =
        error === 'empty'
          ? 'subagents.settings.errors.idEmpty'
          : error === 'invalid'
            ? 'subagents.settings.errors.idInvalid'
            : 'subagents.settings.errors.idReserved'
      return Promise.reject(new Error(t(key)))
    },
    [builtinIds, customs, editor?.mode, t]
  )

  const displayName = (agent: OpenCodeAgentInfo) => (english && agent.nameEn) || agent.name || agent.id
  const viewOnly = editor?.mode === 'view'
  const editorTitle =
    editor?.mode === 'create'
      ? t('subagents.settings.form.createTitle')
      : editor?.mode === 'update'
        ? t('subagents.settings.form.editTitle')
        : t('subagents.settings.form.viewTitle')

  const renderAgentCard = (agent: OpenCodeAgentInfo) => (
    <AgentCard key={agent.id} data-testid={`subagent-setting-${agent.id}`}>
      <AgentBadge $color={agent.color}>
        <Robot size={17} weight="bold" />
      </AgentBadge>
      <CardMain>
        <CardTitleRow>
          <CardTitle>{displayName(agent)}</CardTitle>
          <AgentId>{agent.id}</AgentId>
          {agent.builtin ? <Chip>{t('subagents.settings.builtinTag')}</Chip> : null}
          {agent.readOnly ? <Chip>{t('subagents.settings.readOnlyTag')}</Chip> : null}
          {agent.model ? <AgentId>{agent.model}</AgentId> : null}
        </CardTitleRow>
        <CardDescription title={agent.description}>{agent.description}</CardDescription>
      </CardMain>
      <CardActions>
        {agent.builtin ? (
          <Button size="small" icon={<Eye size={13} />} onClick={() => openEditor({ mode: 'view', agent })}>
            {t('subagents.settings.view')}
          </Button>
        ) : (
          <>
            <Button
              size="small"
              icon={<PencilSimple size={13} />}
              onClick={() => openEditor({ mode: 'update', agent })}>
              {t('subagents.settings.edit')}
            </Button>
            <Popconfirm
              title={t('subagents.settings.deleteConfirm', { name: displayName(agent) })}
              okText={t('common.delete', '删除')}
              okButtonProps={{ danger: true }}
              cancelText={t('common.cancel', '取消')}
              onConfirm={() => void handleDelete(agent)}>
              <Button size="small" danger icon={<Trash size={13} />} loading={deletingId === agent.id}>
                {t('subagents.settings.delete')}
              </Button>
            </Popconfirm>
          </>
        )}
      </CardActions>
    </AgentCard>
  )

  return (
    <Page>
      <Group>
        <SettingTitle>
          <HeaderRow>
            <HeaderLeft>
              <HeaderIconBadge>
                <TreeStructure size={16} weight="bold" />
              </HeaderIconBadge>
              <span>{t('subagents.settings.title')}</span>
            </HeaderLeft>
            <Button size="small" icon={<ArrowClockwise size={13} />} onClick={() => void refresh()} loading={loading}>
              {t('common.refresh', '刷新')}
            </Button>
          </HeaderRow>
        </SettingTitle>
        <SettingHelpText>{t('subagents.settings.hint')}</SettingHelpText>

        <LimitRow data-testid="subagent-limit-setting">
          <LimitText>
            <LimitTitle>{t('subagents.limit.label')}</LimitTitle>
            <LimitHelp>{t('subagents.limit.explain')}</LimitHelp>
          </LimitText>
          <InputNumber
            min={OPENCODE_SUBAGENT_LIMIT_MIN}
            max={OPENCODE_SUBAGENT_LIMIT_MAX}
            precision={0}
            value={subagentLimit}
            disabled={!subagentLimitLoaded}
            aria-label={t('subagents.limit.label')}
            onChange={(value) => setSubagentLimit(value)}
            style={{ width: 88 }}
          />
        </LimitRow>

        <SectionTitle>{t('subagents.settings.builtinTitle')}</SectionTitle>
        {loading && agents.length === 0 ? (
          <CardList>
            {[0, 1, 2].map((index) => (
              <SkeletonCard key={index}>
                <Skeleton active avatar={{ shape: 'square', size: 36 }} title paragraph={{ rows: 1, width: '60%' }} />
              </SkeletonCard>
            ))}
          </CardList>
        ) : (
          <CardList>{builtins.map(renderAgentCard)}</CardList>
        )}

        <SectionHeader>
          <SectionTitle>{t('subagents.settings.customTitle')}</SectionTitle>
          <Button
            size="small"
            type="primary"
            ghost
            icon={<Plus size={13} />}
            onClick={() => openEditor({ mode: 'create' })}>
            {t('subagents.settings.add')}
          </Button>
        </SectionHeader>
        {customs.length === 0 ? (
          <EmptyText>{t('subagents.settings.emptyCustom')}</EmptyText>
        ) : (
          <CardList>{customs.map(renderAgentCard)}</CardList>
        )}
      </Group>

      <Modal
        title={editorTitle}
        open={Boolean(editor)}
        onCancel={() => setEditor(null)}
        onOk={() => void handleSave()}
        okText={viewOnly ? t('common.close', '关闭') : t('common.save', '保存')}
        cancelButtonProps={viewOnly ? { style: { display: 'none' } } : undefined}
        cancelText={t('common.cancel', '取消')}
        confirmLoading={saving}
        width={640}
        destroyOnHidden
        forceRender
        centered>
        <Form form={form} layout="vertical" requiredMark={false} disabled={viewOnly}>
          <Form.Item
            name="id"
            label={t('subagents.settings.form.id')}
            extra={editor?.mode === 'create' ? t('subagents.settings.form.idHelp') : undefined}
            rules={[{ validator: validateId }]}>
            <Input disabled={editor?.mode !== 'create'} placeholder={t('subagents.settings.form.idPlaceholder')} />
          </Form.Item>
          <Form.Item name="name" label={t('subagents.settings.form.name')}>
            <Input maxLength={40} placeholder={t('subagents.settings.form.namePlaceholder')} />
          </Form.Item>
          <Form.Item
            name="description"
            label={t('subagents.settings.form.description')}
            extra={viewOnly ? undefined : t('subagents.settings.form.descriptionHelp')}
            rules={[{ required: true, whitespace: true, message: t('subagents.settings.errors.descriptionEmpty') }]}>
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} />
          </Form.Item>
          <Form.Item
            name="system"
            label={t('subagents.settings.form.system')}
            rules={[{ required: true, whitespace: true, message: t('subagents.settings.errors.systemEmpty') }]}>
            <Input.TextArea
              autoSize={{ minRows: 6, maxRows: 14 }}
              placeholder={t('subagents.settings.form.systemPlaceholder')}
            />
          </Form.Item>
          <ReadOnlyRow>
            <Form.Item name="readOnly" valuePropName="checked" noStyle>
              <Switch size="small" />
            </Form.Item>
            <span>{t('subagents.settings.form.readOnly')}</span>
            <ReadOnlyHelp>{t('subagents.settings.form.readOnlyHelp')}</ReadOnlyHelp>
          </ReadOnlyRow>
        </Form>
      </Modal>
    </Page>
  )
}

const HeaderRow = styled.div`
  display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 10px;
`

const HeaderLeft = styled.div`
  display: flex; align-items: center; gap: 8px;
`

const HeaderIconBadge = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 8px;
  background: var(--color-primary-bg, rgba(52, 201, 123, 0.12)); color: var(--color-primary);
`

const SectionHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; margin-top: 18px;
  > div {
    margin-top: 0;
  }
`

const LimitRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-top: 14px; padding: 12px 14px;
  border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-background);
`

const LimitText = styled.div`
  display: flex; flex-direction: column; gap: 3px; min-width: 0;
`

const LimitTitle = styled.div`
  color: var(--color-text-1); font-size: 13.5px; font-weight: 600;
`

const LimitHelp = styled.div`
  color: var(--color-text-3); font-size: 12px; line-height: 1.55;
`

const SectionTitle = styled.div`
  margin-top: 16px; color: var(--color-text-2); font-size: 13px; font-weight: 600;
`

const CardList = styled.div`
  display: flex; flex-direction: column; gap: 10px; margin-top: 10px;
`

const SkeletonCard = styled.div`
  padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 10px;
`

const AgentCard = styled.div`
  display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--color-border);
  border-radius: 10px; background: var(--color-background);
`

const AgentBadge = styled.div<{ $color?: string }>`
  display: flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 36px; height: 36px;
  border-radius: 10px;
  color: ${({ $color }) => $color || 'var(--color-primary)'};
  background: ${({ $color }) => `color-mix(in srgb, ${$color || 'var(--color-primary)'} 12%, transparent)`};
`

const CardMain = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 4px; min-width: 0;
`

const CardTitleRow = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const CardTitle = styled.div`
  color: var(--color-text-1); font-size: 13.5px; font-weight: 640; white-space: nowrap;
`

const AgentId = styled.span`
  overflow: hidden; color: var(--color-text-3);
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11.5px;
  text-overflow: ellipsis; white-space: nowrap;
`

const Chip = styled.span`
  flex: 0 0 auto; padding: 0 7px; border-radius: 999px; background: var(--color-background-soft);
  color: var(--color-text-3); font-size: 11px; font-weight: 600; line-height: 18px;
`

const CardDescription = styled.div`
  display: -webkit-box; overflow: hidden; color: var(--color-text-3); font-size: 12px; line-height: 1.55;
  -webkit-box-orient: vertical; -webkit-line-clamp: 2;
`

const CardActions = styled.div`
  display: flex; flex: 0 0 auto; align-items: center; gap: 6px;
`

const EmptyText = styled.div`
  margin-top: 10px; padding: 16px; border: 1px dashed var(--color-border); border-radius: 10px;
  color: var(--color-text-3); font-size: 12.5px; text-align: center;
`

const ReadOnlyRow = styled.div`
  display: flex; align-items: center; gap: 8px; color: var(--color-text-1); font-size: 13px;
`

const ReadOnlyHelp = styled.span`
  color: var(--color-text-3); font-size: 12px;
`

export default SubagentSettings
