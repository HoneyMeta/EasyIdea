import { ClockCounterClockwise, Trash } from '@phosphor-icons/react'
import { Button, Drawer, Popconfirm, Tag, Tooltip } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { toRenderableFileUrl } from './datahubImageMode'
import type { DatahubImageVersion, DatahubImageVersionSource } from './datahubImageVersions'

interface DataHubVersionStripProps {
  versions: DatahubImageVersion[]
  currentVersionId?: string
  disabled?: boolean
  /** 是否可主动存档（有当前主图） */
  canArchive?: boolean
  archiving?: boolean
  onArchive: () => void
  onRollback: (version: DatahubImageVersion) => void
  onDelete: (version: DatahubImageVersion) => void
}

const MAX_INLINE_VERSIONS = 4

const SOURCE_LABEL_KEYS: Record<DatahubImageVersionSource, string> = {
  ai_generate: 'datahub.versions.sourceAiGenerate',
  ai_edit: 'datahub.versions.sourceAiEdit',
  user_upload: 'datahub.versions.sourceUserUpload',
  canvas_render: 'datahub.versions.sourceCanvasRender',
  manual: 'datahub.versions.sourceManual',
  existing: 'datahub.versions.sourceExisting'
}

const SOURCE_TAG_COLORS: Record<DatahubImageVersionSource, string> = {
  ai_generate: 'purple',
  ai_edit: 'magenta',
  user_upload: 'blue',
  canvas_render: 'green',
  manual: 'gold',
  existing: 'default'
}

function formatVersionTime(createdAt: string): string {
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return createdAt
  return date.toLocaleString()
}

const DataHubVersionStrip: FC<DataHubVersionStripProps> = ({
  versions,
  currentVersionId,
  disabled,
  canArchive,
  archiving,
  onArchive,
  onRollback,
  onDelete
}) => {
  const { t } = useTranslation()
  const [drawerOpen, setDrawerOpen] = useState(false)

  if (versions.length === 0 && !canArchive) return null

  const ordered = [...versions].reverse()
  const inline = ordered.slice(0, MAX_INLINE_VERSIONS)
  const overflowCount = ordered.length - inline.length

  const renderRollback = (version: DatahubImageVersion, size: 'small' | 'middle' = 'small') => (
    <Popconfirm
      title={t('datahub.versions.rollbackConfirm')}
      okText={t('datahub.versions.rollbackOk')}
      cancelText={t('datahub.versions.rollbackCancel')}
      disabled={disabled}
      onConfirm={() => onRollback(version)}>
      <Button size={size} disabled={disabled}>
        {t('datahub.versions.rollback')}
      </Button>
    </Popconfirm>
  )

  return (
    <>
      <StripWrap>
        <HistoryButton type="button" data-tour="datahub-version-history" onClick={() => setDrawerOpen(true)}>
          <ClockCounterClockwise size={15} weight="bold" />
          {t('datahub.versions.historyButton', { count: versions.length })}
        </HistoryButton>
        <StripScroller>
          {inline.map((version) => {
            const isCurrent = version.id === currentVersionId
            const sourceLabel = t(SOURCE_LABEL_KEYS[version.source] || 'datahub.versions.sourceExisting')
            return (
              <Tooltip
                key={version.id}
                title={`${sourceLabel} · ${formatVersionTime(version.createdAt)}${version.note ? `\n${version.note}` : ''}`}>
                <VersionCard $current={isCurrent} onClick={() => setDrawerOpen(true)}>
                  <VersionThumb src={toRenderableFileUrl(version.imagePath, version.createdAt)} alt={sourceLabel} />
                  <VersionMeta>
                    <VersionSource>{sourceLabel}</VersionSource>
                    {isCurrent ? <CurrentBadge>{t('datahub.versions.current')}</CurrentBadge> : null}
                  </VersionMeta>
                </VersionCard>
              </Tooltip>
            )
          })}
          {overflowCount > 0 ? (
            <MoreCard type="button" onClick={() => setDrawerOpen(true)}>
              +{overflowCount}
            </MoreCard>
          ) : null}
        </StripScroller>
      </StripWrap>

      <Drawer
        title={t('datahub.versions.drawerTitle', { count: versions.length })}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={520}
        extra={
          <Tooltip title={t('datahub.versions.archiveTooltip')}>
            <Button
              type="primary"
              size="small"
              loading={archiving}
              disabled={disabled || !canArchive}
              onClick={onArchive}>
              {t('datahub.versions.archiveButton')}
            </Button>
          </Tooltip>
        }>
        <HistoryList>
          {ordered.map((version) => {
            const isCurrent = version.id === currentVersionId
            const sourceLabel = t(SOURCE_LABEL_KEYS[version.source] || 'datahub.versions.sourceExisting')
            return (
              <HistoryRow key={version.id} $current={isCurrent}>
                <HistoryThumb src={toRenderableFileUrl(version.imagePath, version.createdAt)} alt={sourceLabel} />
                <HistoryMeta>
                  <HistoryMetaTop>
                    <Tag color={SOURCE_TAG_COLORS[version.source] || 'default'}>{sourceLabel}</Tag>
                    {version.diagramXmlPath ? (
                      <Tooltip title={t('datahub.versions.hasCanvasTooltip')}>
                        <Tag color="cyan">{t('datahub.versions.hasCanvas')}</Tag>
                      </Tooltip>
                    ) : null}
                    {isCurrent ? <Tag color="processing">{t('datahub.versions.current')}</Tag> : null}
                  </HistoryMetaTop>
                  <HistoryTime>{formatVersionTime(version.createdAt)}</HistoryTime>
                  {version.note ? <HistoryNote title={version.note}>{version.note}</HistoryNote> : null}
                </HistoryMeta>
                <HistoryActions>
                  {isCurrent ? null : (
                    <>
                      {renderRollback(version, 'middle')}
                      <Popconfirm
                        title={t('datahub.versions.deleteConfirm')}
                        okText={t('datahub.versions.deleteOk')}
                        okButtonProps={{ danger: true }}
                        cancelText={t('datahub.versions.rollbackCancel')}
                        disabled={disabled}
                        onConfirm={() => onDelete(version)}>
                        <Button danger icon={<Trash size={14} />} disabled={disabled} />
                      </Popconfirm>
                    </>
                  )}
                </HistoryActions>
              </HistoryRow>
            )
          })}
        </HistoryList>
      </Drawer>
    </>
  )
}

const StripWrap = styled.div`
  display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1;
`

const HistoryButton = styled.button`
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 42%, var(--color-border));
  background: var(--color-primary-bg); color: var(--color-primary); font-size: 13px; font-weight: 600;
  white-space: nowrap; cursor: pointer; transition: background 0.16s ease, border-color 0.16s ease;

  &:hover {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary-bg) 70%, var(--color-primary) 8%);
  }
`

const StripScroller = styled.div`
  display: flex; align-items: stretch; gap: 8px; overflow-x: auto; min-width: 0; padding-bottom: 2px;
`

const VersionCard = styled.div<{ $current?: boolean }>`
  display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-radius: 10px;
  border: 1px solid
    ${({ $current }) =>
      $current ? 'color-mix(in srgb, var(--color-primary) 62%, var(--color-border))' : 'var(--color-border)'};
  background: ${({ $current }) => ($current ? 'var(--color-primary-bg)' : 'var(--color-background)')};
  white-space: nowrap; flex-shrink: 0; cursor: pointer;
`

const VersionThumb = styled.img`
  width: 44px; height: 32px; object-fit: contain; border-radius: 6px; background: #fff;
  border: 1px solid var(--color-border-soft, var(--color-border));
`

const VersionMeta = styled.div`
  display: flex; flex-direction: column; gap: 1px; align-items: flex-start;
`

const VersionSource = styled.span`
  font-size: 12px; font-weight: 600; color: var(--color-text-1);
`

const CurrentBadge = styled.span`
  font-size: 11px; font-weight: 600; color: var(--color-primary);
`

const MoreCard = styled.button`
  display: inline-flex; align-items: center; justify-content: center; min-width: 44px; border-radius: 10px;
  border: 1px dashed var(--color-border); background: var(--color-background); color: var(--color-text-2);
  font-size: 13px; font-weight: 600; cursor: pointer; flex-shrink: 0;

  &:hover { border-color: var(--color-primary); color: var(--color-primary); }
`

const HistoryList = styled.div`
  display: flex; flex-direction: column; gap: 12px;
`

const HistoryRow = styled.div<{ $current?: boolean }>`
  display: flex; align-items: center; gap: 12px; padding: 10px; border-radius: 12px;
  border: 1px solid
    ${({ $current }) =>
      $current ? 'color-mix(in srgb, var(--color-primary) 62%, var(--color-border))' : 'var(--color-border)'};
  background: ${({ $current }) => ($current ? 'var(--color-primary-bg)' : 'var(--color-background)')};
`

const HistoryThumb = styled.img`
  width: 108px; height: 76px; object-fit: contain; border-radius: 8px; background: #fff;
  border: 1px solid var(--color-border-soft, var(--color-border)); flex-shrink: 0;
`

const HistoryMeta = styled.div`
  flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px;
`

const HistoryMetaTop = styled.div`
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
`

const HistoryTime = styled.div`
  font-size: 12px; color: var(--color-text-3);
`

const HistoryNote = styled.div`
  font-size: 12px; color: var(--color-text-2); overflow: hidden; text-overflow: ellipsis;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word;
`

const HistoryActions = styled.div`
  flex-shrink: 0; display: flex; align-items: center; gap: 8px;
`

export default DataHubVersionStrip
