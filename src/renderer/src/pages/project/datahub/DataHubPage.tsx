/**
 * DataHub Page - 图表管理
 * 列表 + AI助手
 */
import { loggerService } from '@logger'
import {
  ChartBar,
  DotsThreeVertical,
  Image as ImageIcon,
  PencilSimple,
  Plus,
  Table as TableIcon,
  Trash
} from '@phosphor-icons/react'
import EmptyStateIllustration from '@renderer/components/EmptyStateIllustration'
import { db } from '@renderer/databases'
import { useTour } from '@renderer/hooks/useTour'
import { getProjectAssetRenderableSrc } from '@renderer/services/AssetReferenceService'
import tabsService from '@renderer/services/TabsService'
import { getDatahubTourSteps } from '@renderer/services/tour'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { addTab } from '@renderer/store/tabs'
import type { DatahubItem } from '@renderer/types/easyidea'
import { uuid } from '@renderer/utils/uuid'
import {
  App,
  Button,
  Dropdown,
  Form,
  Input,
  type MenuProps,
  Modal,
  Segmented,
  Space,
  Splitter,
  Table,
  Tooltip
} from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled from 'styled-components'

import type { ChatMode } from '../plan-mode/planTypes'
import ModuleChatPanel from '../shared/ModuleChatPanel'
import {
  buildDatahubImageSettingsPrompt,
  DATAHUB_IMAGE_WORKFLOW_SKILL,
  normalizeDatahubImageModeSettings
} from './datahubImageMode'
import DataHubImageModeToggle from './DataHubImageModeToggle'
import { buildDataHubItemPath, buildDataHubTabId } from './datahubTabs'

const TYPE_ICONS: Record<string, FC<{ size: number }>> = {
  chart: ChartBar,
  table: TableIcon,
  figure: ImageIcon
}

const TYPE_COLORS: Record<string, string> = {
  chart: 'teal',
  table: 'sage',
  figure: 'amber'
}

const TYPE_LABEL_KEYS: Record<string, string> = {
  chart: 'datahub.page.typeLabel.chart',
  table: 'datahub.page.typeLabel.table',
  figure: 'datahub.page.typeLabel.figure'
}

// Raw Chinese labels for AI prompt context only (not user-facing UI).
const TYPE_LABELS_PROMPT: Record<string, string> = {
  chart: '图表',
  table: '表格',
  figure: '示意图'
}

const CREATE_TYPE_ORDER = ['chart', 'table', 'figure'] as const

const CREATE_TYPE_META: Record<
  (typeof CREATE_TYPE_ORDER)[number],
  {
    namePlaceholder: string
    descriptionPlaceholderKey: string
  }
> = {
  chart: {
    namePlaceholder: 'Figure 1',
    descriptionPlaceholderKey: 'datahub.page.chartNamePlaceholder'
  },
  table: {
    namePlaceholder: 'Table 1',
    descriptionPlaceholderKey: 'datahub.page.tableDescriptionPlaceholder'
  },
  figure: {
    namePlaceholder: 'Figure 1',
    descriptionPlaceholderKey: 'datahub.page.figureDescriptionPlaceholder'
  }
}

const logger = loggerService.withContext('DataHubPage')

function getDatahubPreviewSrc(
  item: Pick<DatahubItem, 'previewSvgPath' | 'renderedImagePath' | 'userReplacedImagePath'>
) {
  return getProjectAssetRenderableSrc(item.userReplacedImagePath || item.renderedImagePath || item.previewSvgPath || '')
}

const DatahubItemPreview: FC<{ item: DatahubItem }> = ({ item }) => {
  const { t } = useTranslation()
  const [previewFailed, setPreviewFailed] = useState(false)
  const previewSrc = previewFailed ? '' : getDatahubPreviewSrc(item)
  const Icon = TYPE_ICONS[item.type] || ChartBar

  return (
    <PreviewFrame $type={item.type}>
      {previewSrc ? (
        <PreviewImage
          src={previewSrc}
          alt={item.name || item.type}
          loading="lazy"
          onError={() => setPreviewFailed(true)}
        />
      ) : (
        <PreviewFallback>
          <PreviewFallbackIcon>
            <Icon size={18} />
          </PreviewFallbackIcon>
          <PreviewFallbackText>
            {TYPE_LABEL_KEYS[item.type] ? t(TYPE_LABEL_KEYS[item.type]) : item.type}
          </PreviewFallbackText>
        </PreviewFallback>
      )}
    </PreviewFrame>
  )
}

const DataHubPage: FC = () => {
  const { id } = useParams<{ id: string }>()
  const { message } = App.useApp()
  const { t } = useTranslation()
  const navigate = useNavigate()
  const dispatch = useAppDispatch()
  const imageModeEnabled = useAppSelector((state) => state.datahubAi.imageModeEnabled)
  const imageModeSettings = useAppSelector((state) => state.datahubAi.imageModeSettings)
  const isLoggedIn = useAppSelector((state) => state.auth.isLoggedIn)

  useTour({
    tourId: 'datahub',
    steps: getDatahubTourSteps(t),
    autoStart: true,
    projectIntro: true,
    delay: 1000
  })

  const items = useLiveQuery(
    () => (id ? db.datahub_items.where('projectId').equals(id).reverse().sortBy('createdAt') : []),
    [id]
  )

  const [createOpen, setCreateOpen] = useState(false)
  const [form] = Form.useForm()
  const createType = (Form.useWatch('type', form) as (typeof CREATE_TYPE_ORDER)[number] | undefined) || 'chart'
  const createTypeMeta = CREATE_TYPE_META[createType]

  // Chat state
  const [chatLoading, setChatLoading] = useState(false)
  const [chatMode, setChatMode] = useState<ChatMode>('vibe')
  const effectiveImageModeEnabled = imageModeEnabled && isLoggedIn
  const imageWorkflowSkills = useMemo(() => [DATAHUB_IMAGE_WORKFLOW_SKILL], [])

  // 当前选中的条目（用于给AI提供上下文）
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const selectedItem = items?.find((item) => item.id === selectedItemId) || null
  const imageModeContextPrompt = useMemo(() => {
    if (!effectiveImageModeEnabled) return ''
    const imageSettingsPrompt = buildDatahubImageSettingsPrompt(normalizeDatahubImageModeSettings(imageModeSettings))
    const normalizedItemId = selectedItem?.id?.trim() || ''
    const lines = [
      '## 当前 DataHub 条目',
      normalizedItemId ? `- itemId: ${normalizedItemId}` : '- 当前未选中条目',
      selectedItem ? `- name: ${selectedItem.name || '未命名条目'}` : '',
      selectedItem
        ? `- type: ${selectedItem.type}（${TYPE_LABELS_PROMPT[selectedItem.type] || selectedItem.type}）`
        : '',
      selectedItem?.description ? `- description: ${selectedItem.description}` : '',
      '',
      '## 资源读取规则',
      normalizedItemId
        ? `- 如需当前图像、预览 SVG、draw.io XML、Plotly spec、final.png 或用户替换图路径，必须先调用 easyidea-domain_datahub_get_item，参数为 {"itemId":"${normalizedItemId}"}。`
        : '- 如果用户要求改已有图，请先让用户选择或说明要修改哪个 DataHub 条目。',
      '- datahub_get_item 会返回 renderedImagePath、userReplacedImagePath、previewSvgPath、diagramXmlPath、sourceHtmlPath、dataFilePaths、resourcePaths、renderedAsset、replacementAsset、previewAsset、editableAsset、preferredReportAsset。',
      '- 不要猜测图片路径；拿到 item 详情后按下方 AI 生图执行规则选择 datahub_image_generate、datahub_image_edit、datahub_update_item、datahub_render_svg_png 或先追问。',
      '',
      '## AI 生图设置',
      imageSettingsPrompt
    ].filter(Boolean)
    return lines.join('\n')
  }, [effectiveImageModeEnabled, imageModeSettings, selectedItem])

  // Open item in new tab
  const openItemInTab = useCallback(
    (item: DatahubItem, options?: { editor?: boolean }) => {
      const path = buildDataHubItemPath(id || '', item.id, {
        editor: options?.editor,
        returnTabId: tabsService.getActiveTabId()
      })
      dispatch(addTab({ id: buildDataHubTabId(id || '', item.id), path }))
      navigate(path)
    },
    [id, dispatch, navigate]
  )

  const getDisplayItemName = useCallback(
    (name?: string) => {
      const trimmed = (name || '').trim()
      return trimmed || t('datahub.unnamedItem', '未命名条目')
    },
    [t]
  )

  const getDisplayItemDescription = useCallback(
    (description?: string) => {
      const trimmed = (description || '').trim()
      return trimmed || t('datahub.noDescription', '暂无描述')
    },
    [t]
  )

  // Create new item
  const handleCreate = useCallback(async () => {
    if (!id) return
    try {
      const values = await form.validateFields()
      const now = new Date().toISOString()
      const newId = uuid()
      const item: DatahubItem = {
        id: newId,
        projectId: id,
        type: values.type,
        name: values.name,
        description: values.description || '',
        editorType: 'drawio',
        dataFilePathsJson: '[]',
        citationsJson: '[]',
        createdAt: now,
        updatedAt: now
      }
      await db.datahub_items.add(item)
      setCreateOpen(false)
      form.resetFields()
      message.success(t('datahub.page.createSuccess'))
      openItemInTab(item, { editor: true })
    } catch (error) {
      logger.error('Failed to create chart item', error as Error)
    }
  }, [id, form, message, openItemInTab])

  // Delete item
  const handleDelete = useCallback(
    async (itemId: string) => {
      await db.datahub_items.delete(itemId)
      message.success(t('datahub.page.deleteSuccess'))
    },
    [message, t]
  )

  const handleDeleteConfirm = useCallback(
    (item: DatahubItem) => {
      Modal.confirm({
        title: t('datahub.page.deleteConfirmTitle'),
        content: t('datahub.page.deleteConfirmContent', { name: getDisplayItemName(item.name) }),
        okText: t('datahub.page.delete'),
        okButtonProps: { danger: true },
        cancelText: t('common.cancel'),
        onOk: async () => handleDelete(item.id)
      })
    },
    [getDisplayItemName, handleDelete, t]
  )

  const buildActionMenuItems = useCallback(
    (item: DatahubItem): MenuProps['items'] => [
      {
        key: 'delete',
        danger: true,
        icon: <Trash size={14} />,
        label: t('datahub.page.delete'),
        onClick: () => handleDeleteConfirm(item)
      }
    ],
    [handleDeleteConfirm, t]
  )

  // Table columns
  const columns = [
    {
      title: t('datahub.page.columnType'),
      dataIndex: 'type',
      key: 'type',
      width: 110,
      render: (type: string) => {
        const Icon = TYPE_ICONS[type] || ChartBar
        return (
          <TypeBadge $type={type}>
            <Icon size={13} />
            <span>{TYPE_LABEL_KEYS[type] ? t(TYPE_LABEL_KEYS[type]) : type}</span>
          </TypeBadge>
        )
      }
    },
    {
      title: t('datahub.page.columnName'),
      dataIndex: 'name',
      key: 'name',
      className: 'datahub-name-column',
      width: 520,
      render: (name: string, record: DatahubItem) => (
        <NameCell>
          <DatahubItemPreview item={record} />
          <NameContent>
            <NameLink onClick={() => openItemInTab(record)}>{getDisplayItemName(name)}</NameLink>
            <NameSubline>{getDisplayItemDescription(record.description)}</NameSubline>
          </NameContent>
        </NameCell>
      )
    },
    {
      title: '',
      key: 'actions',
      className: 'datahub-actions-column',
      width: 168,
      fixed: 'right' as const,
      render: (_: unknown, record: DatahubItem) => (
        <ActionGroup>
          <Tooltip title={t('datahub.page.editChartTooltip')}>
            <Button
              type="text"
              size="small"
              className="datahub-action-edit-button"
              icon={<PencilSimple size={14} />}
              onClick={(event) => {
                event.stopPropagation()
                openItemInTab(record, { editor: true })
              }}>
              {t('datahub.page.edit')}
            </Button>
          </Tooltip>
          <Dropdown menu={{ items: buildActionMenuItems(record) }} trigger={['click']} placement="bottomRight">
            <Button
              type="text"
              size="small"
              className="datahub-action-button"
              icon={<DotsThreeVertical size={16} weight="bold" />}
              onClick={(event) => event.stopPropagation()}
            />
          </Dropdown>
        </ActionGroup>
      )
    }
  ]

  return (
    <Container>
      <PageSplitter>
        <Splitter.Panel>
          <ListArea data-tour="datahub-list">
            <Header>
              <HeaderTitleGroup>
                <HeaderEyebrow>DataHub</HeaderEyebrow>
                <HeaderTitle>{t('projects.modules.datahub')}</HeaderTitle>
                <HeaderSubtitle>{t('datahub.list.subtitle')}</HeaderSubtitle>
              </HeaderTitleGroup>
              <Space>
                <Button
                  type="primary"
                  icon={<Plus size={14} />}
                  onClick={() => setCreateOpen(true)}
                  disabled={chatLoading}
                  data-tour="datahub-add-btn">
                  {t('datahub.page.addChart')}
                </Button>
              </Space>
            </Header>

            <ListViewport>
              <TableShell>
                <Table
                  className="datahub-items-table"
                  dataSource={items || []}
                  columns={columns}
                  rowKey="id"
                  size="small"
                  tableLayout="fixed"
                  scroll={{ x: 820 }}
                  pagination={false}
                  locale={{
                    emptyText: (
                      <DataHubEmptyState>
                        <EmptyStateIllustration name="datahub" height={112} />
                        <DataHubEmptyTitle>{t('datahub.list.emptyTitle')}</DataHubEmptyTitle>
                        <DataHubEmptyDescription>{t('datahub.list.emptyDescription')}</DataHubEmptyDescription>
                        <Button type="primary" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
                          {t('datahub.page.addChart')}
                        </Button>
                      </DataHubEmptyState>
                    )
                  }}
                  rowSelection={{
                    type: 'radio',
                    selectedRowKeys: selectedItemId ? [selectedItemId] : [],
                    onChange: (keys) => setSelectedItemId((keys[0] as string) || null)
                  }}
                  rowClassName={(record) =>
                    record.id === selectedItemId ? 'datahub-table-row datahub-table-row-selected' : 'datahub-table-row'
                  }
                  onRow={(record) => ({
                    onClick: () => setSelectedItemId(record.id),
                    style: { cursor: 'pointer' }
                  })}
                />
              </TableShell>
            </ListViewport>

            {/* Create Modal */}
            <CreateItemModal
              title={
                <CreateModalHeader>
                  <CreateModalIconWrap>
                    <Plus size={18} />
                  </CreateModalIconWrap>
                  <CreateModalTitleGroup>
                    <CreateModalTitle>{t('datahub.page.createModalTitle')}</CreateModalTitle>
                    <CreateModalSubtitle>{t('datahub.page.createModalSubtitle')}</CreateModalSubtitle>
                  </CreateModalTitleGroup>
                </CreateModalHeader>
              }
              open={createOpen}
              onOk={handleCreate}
              onCancel={() => setCreateOpen(false)}
              okText={t('common.confirm')}
              cancelText={t('common.cancel')}
              width={560}
              centered>
              <CreateModalBody>
                <CreateFormShell>
                  <CreateFormSectionTitle>{t('datahub.page.basicInfo')}</CreateFormSectionTitle>
                  <Form form={form} layout="vertical" initialValues={{ type: 'chart' }}>
                    <Form.Item name="type" label={t('datahub.page.typeFieldLabel')} rules={[{ required: true }]}>
                      <Segmented
                        block
                        size="large"
                        options={CREATE_TYPE_ORDER.map((type) => {
                          const Icon = TYPE_ICONS[type]
                          return {
                            value: type,
                            label: (
                              <CreateTypeSegmentLabel>
                                <CreateTypeSegmentIcon $type={type}>
                                  <Icon size={15} />
                                </CreateTypeSegmentIcon>
                                <span>{t(TYPE_LABEL_KEYS[type])}</span>
                              </CreateTypeSegmentLabel>
                            )
                          }
                        })}
                      />
                    </Form.Item>
                    <Form.Item name="name" label={t('datahub.page.nameLabel')} rules={[{ required: true }]}>
                      <Input size="large" placeholder={createTypeMeta.namePlaceholder} />
                    </Form.Item>
                    <Form.Item name="description" label={t('datahub.page.descriptionLabel')}>
                      <Input.TextArea rows={3} placeholder={t(createTypeMeta.descriptionPlaceholderKey)} />
                    </Form.Item>
                  </Form>
                </CreateFormShell>
              </CreateModalBody>
            </CreateItemModal>
          </ListArea>
        </Splitter.Panel>

        <Splitter.Panel defaultSize={420} min={300} max="45%">
          <ModuleChatPanel
            projectId={id || ''}
            moduleType="datahub"
            data-tour="datahub-ai-chat"
            onBusyChange={setChatLoading}
            extraInputToolbarLeft={<DataHubImageModeToggle disabled={chatLoading} />}
            defaultSelectedSkills={effectiveImageModeEnabled ? imageWorkflowSkills : undefined}
            contextPromptBuilder={effectiveImageModeEnabled ? () => imageModeContextPrompt : undefined}
            selectedContext={
              selectedItem
                ? [
                    {
                      id: selectedItem.id,
                      label: t('datahub.page.contextLabel', {
                        name: getDisplayItemName(selectedItem.name),
                        type: TYPE_LABEL_KEYS[selectedItem.type]
                          ? t(TYPE_LABEL_KEYS[selectedItem.type])
                          : selectedItem.type
                      }),
                      type: 'custom' as const
                    }
                  ]
                : undefined
            }
            selectedContextTitle={t('datahub.page.currentItem')}
            chatMode={chatMode}
            onChatModeChange={setChatMode}
          />
        </Splitter.Panel>
      </PageSplitter>
    </Container>
  )
}

const Container = styled.div`
  display: flex; flex: 1; width: 100%; height: 100%; min-width: 0; min-height: 0; overflow: hidden;
`

const PageSplitter = styled(Splitter)`
  width: 100%; height: 100%; min-width: 0; min-height: 0;

  > .ant-splitter-panel { display: flex; overflow: hidden; min-width: 0; min-height: 0; }

  > .ant-splitter-panel > * { flex: 1; min-width: 0; min-height: 0; }
`

const ListArea = styled.div`
  flex: 1; display: flex; flex-direction: column; height: 100%; padding: 20px; overflow: hidden; min-width: 0;
  min-height: 0;
  background:
    linear-gradient(180deg, color-mix(in srgb, var(--color-background-soft) 82%, var(--color-background) 18%) 0%, var(--color-background-soft) 100%);
`

const ListViewport = styled.div`
  flex: 1; min-width: 0; min-height: 0; overflow-y: auto; overflow-x: auto; scrollbar-gutter: stable;
`

const Header = styled.div`
  display: flex; flex-shrink: 0; justify-content: space-between; align-items: flex-start; gap: 12px;
  flex-wrap: wrap; margin-bottom: 16px;

  .ant-btn { min-height: 40px; border-radius: 12px; font-weight: 600; }
`

const HeaderTitleGroup = styled.div`
  display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 4px;
`

const HeaderEyebrow = styled.div`
  color: var(--color-text-3); font-size: 11px; font-weight: 800; letter-spacing: 0.08em;
  text-transform: uppercase;
`

const HeaderTitle = styled.h3`
  margin: 0;
  color: var(--color-text);
  font-size: 20px;
  font-weight: 800;
  line-height: 1.3;
`

const HeaderSubtitle = styled.div`
  max-width: 680px; color: var(--color-text-3); font-size: 13px; line-height: 1.6;
`

// 全局生成中提示条
function getTypePalette(type: string) {
  switch (TYPE_COLORS[type]) {
    case 'sage':
      return {
        text: '#3f7d52',
        background: 'rgba(63, 125, 82, 0.10)',
        border: 'rgba(63, 125, 82, 0.22)',
        tint: 'linear-gradient(135deg, rgba(63, 125, 82, 0.16), rgba(63, 125, 82, 0.04))'
      }
    case 'amber':
      return {
        text: '#9a6a16',
        background: 'rgba(154, 106, 22, 0.10)',
        border: 'rgba(154, 106, 22, 0.22)',
        tint: 'linear-gradient(135deg, rgba(154, 106, 22, 0.16), rgba(154, 106, 22, 0.04))'
      }
    default:
      return {
        text: '#1f7a7a',
        background: 'rgba(31, 122, 122, 0.10)',
        border: 'rgba(31, 122, 122, 0.20)',
        tint: 'linear-gradient(135deg, rgba(31, 122, 122, 0.15), rgba(31, 122, 122, 0.04))'
      }
  }
}

const TableShell = styled.div`
  border: 1px solid var(--color-border-soft); border-radius: 18px; padding: 8px 10px;
  background: linear-gradient(180deg, var(--color-background) 0%, color-mix(in srgb, var(--color-background-soft) 86%, var(--color-background) 14%) 100%);
  box-shadow: 0 14px 30px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.46); overflow: hidden;

  [theme-mode='dark'] & {
    border-color: rgba(148, 163, 184, 0.16);
    background: linear-gradient(180deg, rgba(39, 45, 52, 0.88) 0%, rgba(33, 39, 46, 0.94) 100%);
    box-shadow: 0 18px 36px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-table,
  .ant-table-container,
  .ant-table-content { background: transparent; }

  .ant-table { table-layout: fixed; }

  .ant-table-content { overflow-x: auto !important; }

  .ant-table-thead > tr > th {
    background: transparent !important; color: var(--color-text-2); font-size: 12px; font-weight: 800;
    padding: 14px 12px; border-bottom: 1px solid var(--color-border-soft);
  }

  [theme-mode='dark'] & .ant-table-thead > tr > th {
    color: rgba(203, 213, 225, 0.74); border-bottom-color: rgba(148, 163, 184, 0.14);
  }

  .ant-table-thead > tr > th.ant-table-cell-fix-right {
    background: color-mix(in srgb, var(--color-background-soft) 84%, var(--color-background) 16%) !important;
  }

  [theme-mode='dark'] & .ant-table-thead > tr > th.ant-table-cell-fix-right {
    background: rgba(34, 40, 47, 0.98) !important;
  }

  .ant-table-thead > tr > th.datahub-name-column,
  .ant-table-tbody > tr.datahub-table-row > td.datahub-name-column { min-width: 0; overflow: hidden; }

  .ant-table-thead > tr > th.datahub-actions-column,
  .ant-table-tbody > tr.datahub-table-row > td.datahub-actions-column {
    width: 168px; min-width: 168px; max-width: 168px;
  }

  .ant-table-tbody > tr.datahub-table-row > td.datahub-actions-column { overflow: hidden; }

  .ant-table-tbody > tr.datahub-table-row > td {
    padding: 13px 12px; background: transparent !important; border-bottom: 1px solid var(--color-border-soft);
    transition: background 0.18s ease;
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row > td {
    background: rgba(255, 255, 255, 0.025) !important; border-bottom-color: rgba(148, 163, 184, 0.12);
  }

  .ant-table-tbody > tr.datahub-table-row:hover > td { background: var(--color-background-soft) !important; }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row:hover > td {
    background: rgba(255, 255, 255, 0.05) !important;
  }

  .ant-table-tbody > tr.datahub-table-row-selected > td {
    background: color-mix(in srgb, var(--color-primary) 9%, var(--color-background) 91%) !important;
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row-selected > td {
    background: color-mix(in srgb, var(--color-primary-mute) 36%, rgba(255, 255, 255, 0.04) 64%) !important;
  }

  .ant-table-tbody > tr.datahub-table-row > td:first-child {
    border-top-left-radius: 14px; border-bottom-left-radius: 14px;
  }

  .ant-table-tbody > tr.datahub-table-row > td:last-child {
    border-top-right-radius: 14px; border-bottom-right-radius: 14px;
  }

  .ant-table-tbody > tr.datahub-table-row > td.ant-table-cell-fix-right {
    background: color-mix(in srgb, var(--color-background-soft) 78%, var(--color-background) 22%) !important;
    box-shadow: -8px 0 14px rgba(15, 23, 42, 0.035);
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row > td.ant-table-cell-fix-right {
    background: rgba(34, 40, 47, 0.98) !important; box-shadow: -10px 0 18px rgba(0, 0, 0, 0.18);
  }

  .ant-table-tbody > tr.datahub-table-row:hover > td.ant-table-cell-fix-right {
    background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-primary-mute) 12%) !important;
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row:hover > td.ant-table-cell-fix-right {
    background: rgba(43, 50, 58, 0.98) !important;
  }

  .ant-table-tbody > tr.datahub-table-row-selected > td.ant-table-cell-fix-right {
    background: color-mix(in srgb, var(--color-primary) 9%, var(--color-background) 91%) !important;
  }

  [theme-mode='dark'] & .ant-table-tbody > tr.datahub-table-row-selected > td.ant-table-cell-fix-right {
    background: color-mix(in srgb, var(--color-primary-mute) 36%, rgba(255, 255, 255, 0.04) 64%) !important;
  }

  .ant-table-tbody > tr:last-child > td { border-bottom: none; }
`

const DataHubEmptyState = styled.div`
  min-height: 280px; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; padding: 32px 20px; color: var(--color-text-3); text-align: center;

  .ant-btn { margin-top: 4px; border-radius: 12px; font-weight: 600; }
`

const DataHubEmptyTitle = styled.div`
  color: var(--color-text); font-size: 15px; font-weight: 800;
`

const DataHubEmptyDescription = styled.div`
  max-width: 360px; color: var(--color-text-3); font-size: 12px; line-height: 1.6;
`

const CreateItemModal = styled(Modal)`
  --datahub-create-modal-surface:
    radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 8%, transparent) 0%, transparent 38%),
    linear-gradient(
      180deg,
      color-mix(in srgb, var(--color-background) 94%, #f4f8f4 6%) 0%,
      color-mix(in srgb, var(--color-background-soft) 92%, #edf3ee 8%) 100%
    );
  --datahub-create-modal-shell-bg: color-mix(in srgb, var(--color-background) 90%, var(--color-primary-mute) 10%);
  --datahub-create-modal-shell-border: color-mix(in srgb, var(--color-border) 78%, var(--color-primary-mute) 22%);
  --datahub-create-modal-input-bg: color-mix(in srgb, var(--color-background) 84%, var(--color-primary-mute) 16%);
  --datahub-create-modal-input-border: color-mix(in srgb, var(--color-border) 82%, var(--color-primary-mute) 18%);
  --datahub-create-modal-segment-bg: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary-mute) 18%);
  --datahub-create-modal-segment-active-bg: color-mix(in srgb, var(--color-background) 80%, var(--color-primary-mute) 20%);
  --datahub-create-modal-close-bg: color-mix(in srgb, var(--color-background-soft) 78%, #eef3ef 22%);
  --datahub-create-modal-close-hover-bg: color-mix(in srgb, var(--color-hover) 74%, var(--color-primary-mute) 26%);
  --datahub-create-modal-close-border: color-mix(in srgb, var(--color-border) 76%, var(--color-primary-mute) 24%);
  --datahub-create-modal-footer-bg: linear-gradient(180deg, rgba(255, 255, 255, 0) 0%, rgba(236, 242, 237, 0.5) 100%);
  --datahub-create-modal-muted-text: color-mix(in srgb, var(--color-text) 72%, var(--color-text-2) 28%);
  --datahub-create-modal-subtle-text: color-mix(in srgb, var(--color-text-2) 78%, var(--color-text-3) 22%);

  [theme-mode='dark'] & {
    --datahub-create-modal-surface:
      radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 10%, transparent) 0%, transparent 42%),
      radial-gradient(circle at bottom left, rgba(154, 106, 22, 0.06) 0%, transparent 34%),
      linear-gradient(
        180deg,
        rgba(21, 27, 31, 0.98) 0%,
        rgba(17, 21, 26, 0.99) 100%
      );
    --datahub-create-modal-shell-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.03) 100%,
      var(--color-background-soft) 0%
    );
    --datahub-create-modal-shell-border: rgba(148, 163, 184, 0.2);
    --datahub-create-modal-input-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.025) 100%,
      var(--color-background-soft) 0%
    );
    --datahub-create-modal-input-border: rgba(148, 163, 184, 0.18);
    --datahub-create-modal-segment-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.03) 100%,
      var(--color-background-soft) 0%
    );
    --datahub-create-modal-segment-active-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.05) 100%,
      var(--color-background) 0%
    );
    --datahub-create-modal-close-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.05) 100%,
      var(--color-background-soft) 0%
    );
    --datahub-create-modal-close-hover-bg: color-mix(
      in srgb,
      rgba(255, 255, 255, 0.09) 72%,
      var(--color-primary-mute) 28%
    );
    --datahub-create-modal-close-border: rgba(148, 163, 184, 0.18);
    --datahub-create-modal-footer-bg: linear-gradient(180deg, rgba(15, 23, 42, 0) 0%, rgba(9, 12, 16, 0.66) 100%);
    --datahub-create-modal-muted-text: rgba(226, 232, 240, 0.78);
    --datahub-create-modal-subtle-text: rgba(203, 213, 225, 0.56);
  }

  .ant-modal-mask { background: rgba(148, 163, 184, 0.36); backdrop-filter: blur(14px) saturate(112%); }

  [theme-mode='dark'] & .ant-modal-mask { background: rgba(2, 6, 23, 0.72); }

  .ant-modal-content {
    position: relative; padding: 0 !important; overflow: hidden; border-radius: 24px;
    background: var(--datahub-create-modal-surface);
    border: 1px solid color-mix(in srgb, var(--datahub-create-modal-shell-border) 78%, var(--color-primary) 22%);
    box-shadow: 0 24px 56px rgba(15, 23, 42, 0.18), 0 8px 22px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.54);
  }

  [theme-mode='dark'] & .ant-modal-content {
    border-color: rgba(148, 163, 184, 0.18);
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.52), 0 10px 26px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }

  .ant-modal-content::before {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.32) 0%, rgba(255, 255, 255, 0.06) 26%, transparent 42%),
      radial-gradient(circle at top right, color-mix(in srgb, var(--color-primary) 5%, transparent) 0%, transparent 48%);
  }

  [theme-mode='dark'] & .ant-modal-content::before {
    background:
      linear-gradient(180deg, rgba(255, 255, 255, 0.04) 0%, rgba(255, 255, 255, 0.01) 20%, transparent 34%),
      radial-gradient(circle at top right, rgba(34, 197, 94, 0.08) 0%, transparent 44%);
  }

  .ant-modal-header {
    padding: 24px 24px 0 !important; margin-bottom: 0 !important; border-bottom: none;
    background: transparent;
  }

  .ant-modal-body { padding: 18px 24px 0 !important; }

  .ant-modal-footer {
    display: flex; justify-content: flex-end; gap: 10px; margin-top: 0 !important;
    padding: 18px 24px 24px !important;
    border-top: 1px solid color-mix(in srgb, var(--datahub-create-modal-shell-border) 72%, transparent);
    background: var(--datahub-create-modal-footer-bg);
  }

  .ant-modal-close {
    top: 20px; inset-inline-end: 20px; width: 36px; height: 36px; border-radius: 12px;
    color: var(--datahub-create-modal-subtle-text); background: var(--datahub-create-modal-close-bg);
    border: 1px solid var(--datahub-create-modal-close-border);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.56);
    transition: all 0.18s ease;
  }

  .ant-modal-close:hover {
    color: var(--color-text); background: var(--datahub-create-modal-close-hover-bg);
    border-color: color-mix(in srgb, var(--datahub-create-modal-close-border) 64%, var(--color-primary) 36%);
  }

  [theme-mode='dark'] & .ant-modal-close {
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-modal-close-x { display: inline-flex; align-items: center; justify-content: center; }

  .ant-form-item { margin-bottom: 18px; }

  .ant-form-item:last-child { margin-bottom: 0; }

  .ant-form-item-label > label { font-size: 13px; font-weight: 600; color: var(--color-text); }

  .ant-form-item-extra { margin-top: 8px; }

  .ant-input,
  textarea.ant-input {
    border-radius: 14px; border-color: var(--datahub-create-modal-input-border);
    background: var(--datahub-create-modal-input-bg); color: var(--color-text); box-shadow: none;
  }

  .ant-input::placeholder,
  textarea.ant-input::placeholder { color: var(--datahub-create-modal-subtle-text); }

  .ant-input { min-height: 44px; padding-inline: 14px; }

  textarea.ant-input { min-height: 108px; padding: 10px 14px; }

  .ant-input:hover,
  textarea.ant-input:hover {
    border-color: color-mix(in srgb, var(--color-primary) 55%, var(--datahub-create-modal-input-border) 45%);
    background: color-mix(in srgb, var(--datahub-create-modal-input-bg) 90%, white 10%);
  }

  [theme-mode='dark'] & .ant-input:hover,
  [theme-mode='dark'] & textarea.ant-input:hover { background: rgba(255, 255, 255, 0.035); }

  .ant-input:focus,
  .ant-input-focused,
  textarea.ant-input:focus {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--datahub-create-modal-input-bg) 84%, white 16%);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 12%, transparent);
  }

  [theme-mode='dark'] & .ant-input:focus,
  [theme-mode='dark'] & .ant-input-focused,
  [theme-mode='dark'] & textarea.ant-input:focus {
    background: rgba(255, 255, 255, 0.045); box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.12);
  }

  .ant-segmented {
    padding: 5px; border-radius: 16px; background: var(--datahub-create-modal-segment-bg);
    border: 1px solid var(--datahub-create-modal-input-border);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.34);
  }

  [theme-mode='dark'] & .ant-segmented { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }

  .ant-segmented-item { min-height: 48px; }

  .ant-segmented-item-label { color: var(--datahub-create-modal-muted-text); transition: color 0.18s ease; }

  .ant-segmented-thumb,
  .ant-segmented-item-selected {
    border-radius: 12px; background: var(--datahub-create-modal-segment-active-bg);
    border: 1px solid color-mix(in srgb, var(--datahub-create-modal-input-border) 76%, white 24%);
    box-shadow: 0 8px 18px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.58);
  }

  [theme-mode='dark'] & .ant-segmented-thumb,
  [theme-mode='dark'] & .ant-segmented-item-selected {
    border-color: rgba(148, 163, 184, 0.16);
    box-shadow: 0 10px 22px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  }

  .ant-segmented-item-selected .ant-segmented-item-label,
  .ant-segmented-item:hover .ant-segmented-item-label { color: var(--color-text); }

  .ant-btn { height: 40px; padding: 0 18px; border-radius: 12px; font-weight: 600; box-shadow: none; }

  .ant-btn-default {
    border-color: var(--datahub-create-modal-input-border); background: var(--datahub-create-modal-input-bg);
    color: var(--color-text); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4);
  }

  [theme-mode='dark'] & .ant-btn-default { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04); }

  .ant-btn-default:hover {
    border-color: var(--color-primary-soft);
    background: color-mix(in srgb, var(--datahub-create-modal-input-bg) 72%, var(--color-primary-mute) 28%);
    color: var(--color-text);
  }

  .ant-btn-primary {
    border: none; background: var(--color-primary);
    box-shadow: 0 12px 24px color-mix(in srgb, var(--color-primary) 18%, transparent); color: #fff;
  }

  .ant-btn-primary:hover { filter: saturate(1.04) brightness(1.02); }
`

const CreateModalHeader = styled.div`
  display: flex; align-items: flex-start; gap: 14px; padding-right: 28px;
`

const CreateModalIconWrap = styled.div`
  width: 42px; height: 42px; border-radius: 14px; display: flex; align-items: center; justify-content: center;
  color: var(--color-primary);
  background: color-mix(in srgb, var(--datahub-create-modal-shell-bg) 82%, var(--color-primary-mute) 18%);
  border: 1px solid color-mix(in srgb, var(--datahub-create-modal-shell-border) 74%, var(--color-primary) 26%);
  box-shadow: 0 10px 22px color-mix(in srgb, var(--color-primary) 10%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.56);

  [theme-mode='dark'] & { box-shadow: 0 12px 28px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.04); }
`

const CreateModalTitleGroup = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

const CreateModalTitle = styled.div`
  font-size: 22px; font-weight: 700; line-height: 1.3; color: var(--color-text);
`

const CreateModalSubtitle = styled.div`
  font-size: 13px; line-height: 1.6; color: var(--datahub-create-modal-muted-text);
`

const CreateModalBody = styled.div`
  display: flex; flex-direction: column; gap: 0;
`

const CreateFormShell = styled.div`
  padding: 18px 18px 4px; border-radius: 18px; background: var(--datahub-create-modal-shell-bg);
  border: 1px solid var(--datahub-create-modal-shell-border);
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.06), inset 0 1px 0 color-mix(in srgb, var(--color-background) 76%, white 24%);

  [theme-mode='dark'] & { box-shadow: 0 14px 32px rgba(0, 0, 0, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.04); }
`

const CreateFormSectionTitle = styled.div`
  margin-bottom: 16px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--datahub-create-modal-muted-text);
`

const CreateTypeSegmentLabel = styled.div`
  display: flex; align-items: center; justify-content: center; gap: 8px; padding: 6px 4px; font-size: 13px;
  font-weight: 600; color: inherit;
`

const CreateTypeSegmentIcon = styled.span<{ $type: string }>`
  ${({ $type }) => {
    const palette = getTypePalette($type)
    return `
      color: ${palette.text};
      background: ${palette.background};
      border: 1px solid ${palette.border};
    `
  }}

  width: 24px; height: 24px; border-radius: 999px; display: inline-flex; align-items: center;
  justify-content: center;
`

const TypeBadge = styled.span<{ $type: string }>`
  ${({ $type }) => {
    const palette = getTypePalette($type)
    return `
      color: ${palette.text};
      background: ${palette.background};
      border: 1px solid ${palette.border};
    `
  }}

  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px;
  font-size: 12px; font-weight: 600; white-space: nowrap;
`

const NameCell = styled.div`
  display: flex; align-items: center; gap: 12px; width: 100%; min-width: 0; overflow: hidden;
`

const PreviewFrame = styled.div<{ $type: string }>`
  ${({ $type }) => {
    const palette = getTypePalette($type)
    return `
      background: ${palette.tint};
      border: 1px solid ${palette.border};
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
    `
  }}

  width: 96px; min-width: 96px; height: 64px; border-radius: 13px; overflow: hidden; display: flex;
  align-items: center; justify-content: center;

  [theme-mode='dark'] & { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 8px 18px rgba(0, 0, 0, 0.14); }
`

const PreviewImage = styled.img`
  width: 100%; height: 100%; object-fit: contain; padding: 4px;
  background: color-mix(in srgb, var(--color-background) 78%, transparent); display: block;
`

const PreviewFallback = styled.div`
  width: 100%; height: 100%; display: flex; flex-direction: column; align-items: center;
  justify-content: center; gap: 6px; color: var(--color-text-2);
`

const PreviewFallbackIcon = styled.div`
  width: 28px; height: 28px; border-radius: 999px; display: flex; align-items: center;
  justify-content: center; background: rgba(255, 255, 255, 0.75); box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06);

  [theme-mode='dark'] & { background: rgba(255, 255, 255, 0.08); }
`

const PreviewFallbackText = styled.span`
  font-size: 11px; font-weight: 600; letter-spacing: 0.02em;
`

const NameContent = styled.div`
  display: flex; flex-direction: column; gap: 6px; flex: 1 1 auto; min-width: 0; overflow: hidden;
`

const NameLink = styled.button.attrs({ type: 'button' })`
  border: none; padding: 0; margin: 0; background: transparent;
  color: color-mix(in srgb, var(--color-primary) 86%, var(--color-text) 14%); font-size: 15px;
  font-weight: 600; line-height: 1.45; text-align: left; cursor: pointer; max-width: 100%; overflow: hidden;
  text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;

  &:hover { color: var(--color-primary); }
`

const NameSubline = styled.div`
  color: var(--color-text-2); font-size: 12px; line-height: 1.5; max-width: 100%; display: -webkit-box;
  overflow: hidden; text-overflow: ellipsis; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
`

const ActionGroup = styled.div`
  display: inline-flex; align-items: center; justify-content: flex-end; gap: 4px; width: 100%; min-width: 0;
  overflow: hidden;

  .datahub-action-button {
    width: 30px; height: 30px; border-radius: 10px; color: var(--color-text-2); background: transparent;
    transition: all 0.18s ease;
  }

  .datahub-action-button:hover { color: var(--color-primary); background: var(--color-primary-mute); }

  .datahub-action-button.ant-btn-dangerous:hover { color: #ff4d4f; background: rgba(255, 77, 79, 0.12); }

  .datahub-action-view-button,
  .datahub-action-edit-button {
    height: 30px; padding-inline: 10px; border-radius: 10px; color: var(--color-text-2);
    background: transparent; transition: all 0.18s ease; white-space: nowrap;
  }

  .datahub-action-view-button:hover,
  .datahub-action-edit-button:hover { color: var(--color-primary); background: var(--color-primary-mute); }
`

export default DataHubPage
