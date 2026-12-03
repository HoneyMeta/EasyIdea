/**
 * 已归档会话（全局设置页）：列出所有被归档的 EasyIdea OpenCode 会话
 * （科研Claw 小窗 + 各模块通用 AI 助手），支持导出 / 还原 / 彻底删除。
 * 归档语义见 OpenCodeConversationService.setSessionArchived（OpenCode 原生 time_archived）。
 * 还原/删除后通过 OpenCodeConversation_SessionArchiveChanged 广播，各会话列表自动刷新。
 */
import {
  Archive,
  ArrowClockwise,
  ArrowCounterClockwise,
  ChatCircleDots,
  DownloadSimple,
  Robot,
  Trash
} from '@phosphor-icons/react'
import { db } from '@renderer/databases'
import { openCodeConversationBridge } from '@renderer/services/OpenCodeConversationBridge'
import { ProjectService } from '@renderer/services/ProjectService'
import {
  deleteResearchClawSessionMetadata,
  getResearchClawSessionMetadata,
  patchResearchClawSessionMetadata
} from '@renderer/services/ResearchClawSessionMetadataService'
import { exportOpenCodeSessionToFile } from '@renderer/services/SessionTransferService'
import { getMessageOpenCodeSessionId } from '@renderer/utils/opencodeMessageParts'
import { IpcChannel } from '@shared/IpcChannel'
import { Button, Popconfirm, Skeleton, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingContainer as Page, SettingGroup as Group, SettingHelpText, SettingTitle } from '.'

const EASYIDEA_SESSION_TITLE_PREFIX = 'EasyIdea · '

type ArchivedSessionRow = {
  archivedAt?: number
  directory?: string
  displayTitle: string
  id: string
  surface: 'researchclaw' | 'module-chat' | 'unknown'
  title: string
  updatedAt?: number
}

function parseArchivedSessionRow(session: Record<string, any>): ArchivedSessionRow | null {
  const id = typeof session.id === 'string' ? session.id : ''
  const title = typeof session.title === 'string' ? session.title : ''
  const archivedAt =
    typeof session.time?.archived === 'number' && session.time.archived > 0 ? Number(session.time.archived) : undefined
  if (!id || !archivedAt || !title.startsWith(EASYIDEA_SESSION_TITLE_PREFIX)) {
    return null
  }

  // 标题格式：EasyIdea · <surface> · <projectRef> · <scopeKey> · <名称>
  const segments = title.split(' · ')
  const surfaceSegment = segments[1] || ''
  const surface =
    surfaceSegment === 'researchclaw' ? 'researchclaw' : surfaceSegment === 'module-chat' ? 'module-chat' : 'unknown'
  const displayTitle = segments.slice(4).join(' · ').trim() || segments[segments.length - 1] || title

  return {
    archivedAt,
    directory: typeof session.directory === 'string' ? session.directory : undefined,
    displayTitle,
    id,
    surface,
    title,
    updatedAt: typeof session.time?.updated === 'number' ? Number(session.time.updated) : undefined
  }
}

/** 从本地话题库解析该会话的完整会话链（目录变化分叉出的后继会话），用于完整导出 */
async function resolveSessionChain(sessionId: string): Promise<string[]> {
  const chain = [sessionId]
  try {
    const topic = await db.topics.get(sessionId)
    for (const message of topic?.messages ?? []) {
      const messageSessionId = getMessageOpenCodeSessionId(message)
      if (messageSessionId && !chain.includes(messageSessionId)) {
        chain.push(messageSessionId)
      }
    }
  } catch {
    // 本地库没有记录时按单会话导出
  }
  return chain
}

function broadcastArchiveChanged(sessionId: string, archived: boolean) {
  window.electron?.ipcRenderer?.send(IpcChannel.OpenCodeConversation_SessionArchiveChanged, { archived, sessionId })
}

function formatArchivedAt(timestamp?: number) {
  if (!timestamp) return '-'
  return new Date(timestamp).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

const ArchivedSessionsSettings: FC = () => {
  const { t } = useTranslation()
  const [rows, setRows] = useState<ArchivedSessionRow[]>([])
  const [loading, setLoading] = useState(false)
  const [actionId, setActionId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const sessions = await openCodeConversationBridge.listSessions({
        archived: true,
        includeAllDirectories: true,
        limit: 200,
        search: EASYIDEA_SESSION_TITLE_PREFIX.trim()
      })
      const parsed = sessions
        .map((session) => parseArchivedSessionRow(session as Record<string, any>))
        .filter((row): row is ArchivedSessionRow => !!row)
        .sort((left, right) => (right.archivedAt || 0) - (left.archivedAt || 0))
      setRows(parsed)
    } catch (error) {
      window.toast.error(
        error instanceof Error ? error.message : t('settings.archivedSessions.loadFailed', '加载已归档会话失败')
      )
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleRestore = useCallback(
    async (row: ArchivedSessionRow) => {
      setActionId(row.id)
      try {
        await openCodeConversationBridge.setSessionArchived({
          archived: false,
          sessionId: row.id,
          workingDirectory: row.directory
        })
        // 科研Claw 会话：原绑定项目已被删除时降级为全局会话，避免落进不存在的项目组
        if (row.surface === 'researchclaw') {
          try {
            const metadata = getResearchClawSessionMetadata(row.id)
            if (metadata?.boundScope === 'project' && metadata.boundProjectId) {
              const projects = await ProjectService.list().catch(() => [])
              if (!projects.some((project) => project.id === metadata.boundProjectId)) {
                patchResearchClawSessionMetadata(row.id, { boundScope: 'global' })
                window.toast.info(t('settings.archivedSessions.projectMissing', '原项目已不存在，已还原为全局会话'))
              }
            }
          } catch {
            // 元数据不可用时按原样还原
          }
        }
        broadcastArchiveChanged(row.id, false)
        await refresh()
        window.toast.success(t('settings.archivedSessions.restored', '会话已还原，对应界面的会话列表已自动刷新'))
      } catch (error) {
        window.toast.error(
          error instanceof Error ? error.message : t('settings.archivedSessions.restoreFailed', '还原失败')
        )
      } finally {
        setActionId(null)
      }
    },
    [refresh, t]
  )

  const handleExport = useCallback(
    async (row: ArchivedSessionRow) => {
      setActionId(row.id)
      try {
        const savePath = await exportOpenCodeSessionToFile({
          sessionId: row.id,
          sessionIds: await resolveSessionChain(row.id),
          workingDirectory: row.directory,
          title: row.displayTitle,
          surface: row.surface === 'module-chat' ? 'module-chat' : 'research-claw'
        })
        if (savePath) {
          window.toast.success(
            t('settings.archivedSessions.exported', { defaultValue: '会话已导出：{{path}}', path: savePath })
          )
        }
      } catch (error) {
        window.toast.error(
          error instanceof Error ? error.message : t('settings.archivedSessions.exportFailed', '导出失败')
        )
      } finally {
        setActionId(null)
      }
    },
    [t]
  )

  const handlePurge = useCallback(
    async (row: ArchivedSessionRow) => {
      setActionId(row.id)
      try {
        await openCodeConversationBridge.deleteSession({ sessionId: row.id, workingDirectory: row.directory })
        await db.topics.delete(row.id).catch(() => undefined)
        if (row.surface === 'researchclaw') {
          try {
            deleteResearchClawSessionMetadata(row.id)
          } catch {
            // 元数据清理失败不阻塞
          }
        }
        broadcastArchiveChanged(row.id, true)
        await refresh()
        window.toast.success(t('settings.archivedSessions.purged', '会话已彻底删除'))
      } catch (error) {
        window.toast.error(
          error instanceof Error ? error.message : t('settings.archivedSessions.purgeFailed', '彻底删除失败')
        )
      } finally {
        setActionId(null)
      }
    },
    [refresh, t]
  )

  return (
    <Page>
      <Group>
        <SettingTitle>
          <HeaderRow>
            <HeaderLeft>
              <HeaderIconBadge>
                <Archive size={16} weight="bold" />
              </HeaderIconBadge>
              <span>{t('settings.archivedSessions.title', '已归档会话')}</span>
              {rows.length > 0 && <CountPill>{rows.length}</CountPill>}
            </HeaderLeft>
            <Button size="small" icon={<ArrowClockwise size={13} />} onClick={() => void refresh()} loading={loading}>
              {t('common.refresh', '刷新')}
            </Button>
          </HeaderRow>
        </SettingTitle>
        <SettingHelpText>
          {t(
            'settings.archivedSessions.hint',
            '科研Claw 小窗与各模块 AI 助手中"归档"的会话都汇总在这里。归档不会删除任何内容：还原后会重新出现在原会话列表中；彻底删除不可恢复。'
          )}
        </SettingHelpText>

        {loading && rows.length === 0 ? (
          <SkeletonList>
            {[0, 1, 2].map((index) => (
              <SkeletonCard key={index}>
                <Skeleton active avatar={{ shape: 'square', size: 36 }} title paragraph={{ rows: 1, width: '40%' }} />
              </SkeletonCard>
            ))}
          </SkeletonList>
        ) : rows.length === 0 ? (
          <EmptyState>
            <EmptyIcon>
              <Archive size={34} weight="duotone" />
            </EmptyIcon>
            <EmptyTitle>{t('settings.archivedSessions.empty', '暂无已归档会话')}</EmptyTitle>
            <EmptyHint>
              {t(
                'settings.archivedSessions.emptyHint',
                '在科研Claw 小窗或模块 AI 助手的会话列表中点击归档按钮，会话就会出现在这里'
              )}
            </EmptyHint>
          </EmptyState>
        ) : (
          <CardList>
            {rows.map((row) => {
              const busy = actionId === row.id
              const isResearchClaw = row.surface === 'researchclaw'
              return (
                <SessionCard key={row.id}>
                  <SurfaceBadge $tone={isResearchClaw ? 'green' : 'blue'}>
                    {isResearchClaw ? <Robot size={17} weight="bold" /> : <ChatCircleDots size={17} weight="bold" />}
                  </SurfaceBadge>
                  <CardMain>
                    <CardTitle title={row.directory || row.title}>
                      {row.displayTitle || t('settings.archivedSessions.untitled', '未命名会话')}
                    </CardTitle>
                    <CardMeta>
                      <SurfaceChip $tone={isResearchClaw ? 'green' : 'blue'}>
                        {isResearchClaw
                          ? t('settings.archivedSessions.sourceResearchClaw', '科研Claw')
                          : row.surface === 'module-chat'
                            ? t('settings.archivedSessions.sourceModuleChat', '模块助手')
                            : t('settings.archivedSessions.sourceUnknown', '其他')}
                      </SurfaceChip>
                      <MetaText>
                        {t('settings.archivedSessions.archivedAtLabel', {
                          defaultValue: '归档于 {{time}}',
                          time: formatArchivedAt(row.archivedAt)
                        })}
                      </MetaText>
                      {row.directory && <MetaPath title={row.directory}>{row.directory}</MetaPath>}
                    </CardMeta>
                  </CardMain>
                  <CardActions>
                    <Tooltip title={t('settings.archivedSessions.exportTooltip', '导出为 JSON（含完整会话链）')}>
                      <Button
                        size="small"
                        icon={<DownloadSimple size={13} />}
                        loading={busy}
                        onClick={() => void handleExport(row)}>
                        {t('settings.archivedSessions.export', '导出')}
                      </Button>
                    </Tooltip>
                    <Button
                      size="small"
                      type="primary"
                      ghost
                      icon={<ArrowCounterClockwise size={13} />}
                      loading={busy}
                      onClick={() => void handleRestore(row)}>
                      {t('settings.archivedSessions.restore', '还原')}
                    </Button>
                    <Popconfirm
                      title={t('settings.archivedSessions.purgeConfirm', '彻底删除该会话？此操作不可恢复。')}
                      okText={t('common.delete', '删除')}
                      okButtonProps={{ danger: true }}
                      cancelText={t('common.cancel', '取消')}
                      onConfirm={() => void handlePurge(row)}>
                      <Button size="small" danger icon={<Trash size={13} />} loading={busy}>
                        {t('settings.archivedSessions.purge', '彻底删除')}
                      </Button>
                    </Popconfirm>
                  </CardActions>
                </SessionCard>
              )
            })}
          </CardList>
        )}
      </Group>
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

const CountPill = styled.span`
  min-width: 22px; padding: 1px 8px; border-radius: 999px; background: var(--color-background-soft);
  color: var(--color-text-3); font-size: 12px; font-weight: 700; text-align: center;
`

const SkeletonList = styled.div`
  display: flex; flex-direction: column; gap: 10px; margin-top: 12px;
`

const SkeletonCard = styled.div`
  padding: 12px 14px; border: 1px solid var(--color-border); border-radius: 10px;
`

const EmptyState = styled.div`
  display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 44px 0 36px;
`

const EmptyIcon = styled.div`
  display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; margin-bottom: 6px;
  border-radius: 18px; background: var(--color-background-soft); color: var(--color-text-3);
`

const EmptyTitle = styled.div`
  color: var(--color-text-1); font-size: 14px; font-weight: 640;
`

const EmptyHint = styled.div`
  max-width: 360px; color: var(--color-text-3); font-size: 12px; line-height: 1.6; text-align: center;
`

const CardList = styled.div`
  display: flex; flex-direction: column; gap: 10px; margin-top: 12px;
`

const SessionCard = styled.div`
  display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--color-border);
  border-radius: 10px; background: var(--color-background);
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
  &:hover {
    border-color: var(--color-primary-mute, rgba(52, 201, 123, 0.4)); box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
  }
`

const SurfaceBadge = styled.div<{ $tone: 'green' | 'blue' }>`
  display: flex; flex: 0 0 auto; align-items: center; justify-content: center; width: 36px; height: 36px;
  border-radius: 10px;
  background: ${({ $tone }) => ($tone === 'green' ? 'rgba(52, 201, 123, 0.12)' : 'rgba(59, 130, 246, 0.12)')};
  color: ${({ $tone }) => ($tone === 'green' ? '#16a34a' : '#2563eb')};
`

const CardMain = styled.div`
  display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 4px;
`

const CardTitle = styled.div`
  overflow: hidden; color: var(--color-text-1); font-size: 13.5px; font-weight: 640; text-overflow: ellipsis;
  white-space: nowrap;
`

const CardMeta = styled.div`
  display: flex; align-items: center; gap: 8px; min-width: 0;
`

const SurfaceChip = styled.span<{ $tone: 'green' | 'blue' }>`
  flex: 0 0 auto; padding: 0 7px; border-radius: 999px;
  background: ${({ $tone }) => ($tone === 'green' ? 'rgba(52, 201, 123, 0.1)' : 'rgba(59, 130, 246, 0.1)')};
  color: ${({ $tone }) => ($tone === 'green' ? '#15803d' : '#1d4ed8')};
  font-size: 11px; font-weight: 600; line-height: 18px;
`

const MetaText = styled.span`
  flex: 0 0 auto; color: var(--color-text-3); font-size: 11.5px;
`

const MetaPath = styled.span`
  overflow: hidden; color: var(--color-text-3); font-size: 11.5px; opacity: 0.75; text-overflow: ellipsis;
  white-space: nowrap;
`

const CardActions = styled.div`
  display: flex; flex: 0 0 auto; align-items: center; gap: 6px;
`

export default ArchivedSessionsSettings
