/**
 * One mind map in the notes page: the toolbar (search, add a root topic, undo, fit, export; on the
 * daily map also the waiting questions, "重新整理", pausing the recording and the settings) over the
 * canvas, and what an empty map shows.
 */
import { loggerService } from '@logger'
import {
  ArrowCounterClockwise,
  ArrowsInSimple,
  DownloadSimple,
  GearSix,
  MagnifyingGlass,
  Pause,
  Play,
  Plus,
  Sparkle
} from '@phosphor-icons/react'
import { filePendingQuestions } from '@renderer/services/mindMap/filer'
import { restructureDailyMap, type RestructureSummary } from '@renderer/services/mindMap/restructure'
import { undoLastChange, updateMindMapSettings } from '@renderer/services/mindMap/store'
import { indexMindMap, searchNodes } from '@renderer/services/mindMap/tree'
import { AI_CHANGE_KINDS, type MindMapChangeKind, type MindMapRecord } from '@renderer/types/mindMap'
import { ReactFlowProvider } from '@xyflow/react'
import type { MenuProps } from 'antd'
import { Button, Dropdown, Input, message, Modal, Popover, Switch, Tooltip } from 'antd'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { saveMindMapMarkdown, saveMindMapPng } from './exportMindMap'
import HistoryImportDialog from './HistoryImportDialog'
import MindMapCanvas, { type MindMapCanvasHandle } from './MindMapCanvas'
import * as S from './styles'
import { useLatestChange, useMindMapNodes, useMindMapSettings, usePendingQuestionCount } from './useMindMapData'

const logger = loggerService.withContext('MindMapWorkspace')

const ALL_CHANGE_KINDS: readonly MindMapChangeKind[] = ['place', 'restructure', 'import', 'edit']

/** Operations a restructure applied, in total. */
export const appliedCount = (summary: RestructureSummary) =>
  Object.values(summary.applied).reduce((sum, count) => sum + (count ?? 0), 0) + summary.pruned

interface Props {
  map: MindMapRecord
  title: string
  /** a node to show, from a notice link */
  focusRequest?: { nodeId: string; nonce: number }
}

function DailySettings({ onImport }: { onImport: () => void }) {
  const { t } = useTranslation()
  const settings = useMindMapSettings()
  const row = (key: keyof typeof settings, label: string, hint: string) => (
    <label>
      <span>
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
      <Switch
        size="small"
        checked={settings[key]}
        onChange={(checked) => void updateMindMapSettings({ [key]: checked })}
        aria-label={label}
      />
    </label>
  )
  return (
    <S.SettingsCard data-testid="mindmap-settings">
      {row('recordQuestions', t('mindMap.settings.record'), t('mindMap.settings.recordHint'))}
      {row('autoPlace', t('mindMap.settings.autoPlace'), t('mindMap.settings.autoPlaceHint'))}
      {row('autoRestructure', t('mindMap.settings.autoRestructure'), t('mindMap.settings.autoRestructureHint'))}
      <p>{t('mindMap.settings.modelNote')}</p>
      <div>
        <Button size="small" onClick={onImport}>
          {t('mindMap.import.title')}
        </Button>
      </div>
    </S.SettingsCard>
  )
}

export default function MindMapWorkspace({ map, title, focusRequest }: Props) {
  const { t } = useTranslation()
  const daily = map.kind === 'daily'
  const nodes = useMindMapNodes(map.id)
  const index = useMemo(() => indexMindMap(nodes ?? []), [nodes])
  const settings = useMindMapSettings()
  const waiting = usePendingQuestionCount(settings.autoPlace)
  const undoKinds = daily ? AI_CHANGE_KINDS : ALL_CHANGE_KINDS
  const latest = useLatestChange(map.id, undoKinds)
  const canvas = useRef<MindMapCanvasHandle>(null)

  const [query, setQuery] = useState('')
  const [searchStep, setSearchStep] = useState(0)
  const [busy, setBusy] = useState<'file' | 'restructure' | null>(null)
  const [importing, setImporting] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const hits = useMemo(() => searchNodes(index, query).length, [index, query])

  const undo = useCallback(
    async (kinds: readonly MindMapChangeKind[]) => {
      const outcome = await undoLastChange(map.id, kinds)
      if (outcome.ok) message.success(t('mindMap.toolbar.undone'))
      else
        message.info(
          outcome.reason === 'conflict' ? t('mindMap.toolbar.undoConflict') : t('mindMap.toolbar.nothingToUndo')
        )
    },
    [map.id, t]
  )

  const undoHint = latest
    ? latest.kind === 'place'
      ? t('mindMap.toolbar.undoHint.place', { label: latest.label })
      : latest.kind === 'restructure'
        ? t('mindMap.toolbar.undoHint.restructure')
        : latest.kind === 'import'
          ? t('mindMap.toolbar.undoHint.import')
          : t('mindMap.toolbar.undoHint.edit')
    : t('mindMap.toolbar.nothingToUndo')

  const fileNow = async () => {
    setBusy('file')
    try {
      const result = await filePendingQuestions()
      const left = result.total - result.placed - result.skipped
      if (left > 0) message.warning(t('mindMap.toolbar.fileFailed', { num: left }))
      else message.success(t('mindMap.toolbar.filed', { placed: result.placed, skipped: result.skipped }))
    } catch (error) {
      logger.warn('Filing waiting questions failed', error as Error)
      message.error(t('mindMap.restructure.failed'))
    } finally {
      setBusy(null)
    }
  }

  const restructure = () =>
    Modal.confirm({
      title: t('mindMap.restructure.confirmTitle'),
      content: t('mindMap.restructure.confirmContent'),
      okText: t('mindMap.restructure.ok'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        setBusy('restructure')
        try {
          const outcome = await restructureDailyMap()
          if (outcome.ok) {
            const count = appliedCount(outcome.summary)
            if (count) message.success(t('mindMap.restructure.done', { num: count }))
            else message.info(t('mindMap.restructure.nothing'))
          } else if (outcome.reason === 'empty') message.info(t('mindMap.restructure.empty'))
          else message.error(t('mindMap.restructure.failed'))
        } finally {
          setBusy(null)
        }
      }
    })

  const exportMenu: MenuProps = {
    items: [
      { key: 'png', label: t('mindMap.toolbar.exportPng') },
      { key: 'md', label: t('mindMap.toolbar.exportMarkdown') }
    ],
    onClick: ({ key }) =>
      void (async () => {
        try {
          if (key === 'md') {
            await saveMindMapMarkdown(title, index)
            return
          }
          const dataUrl = await canvas.current?.exportPng()
          if (dataUrl) await saveMindMapPng(title, dataUrl)
        } catch (error) {
          logger.warn('Exporting a mind map failed', error as Error)
          message.error(t('mindMap.toolbar.exportFailed'))
        }
      })()
  }

  const empty = nodes !== undefined && nodes.length === 0

  return (
    <S.Workspace data-testid="mindmap-workspace">
      <S.Toolbar>
        <Input
          size="small"
          allowClear
          prefix={<MagnifyingGlass size={13} />}
          placeholder={t('mindMap.toolbar.search')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setSearchStep(0)
          }}
          onPressEnter={() => hits && setSearchStep((step) => step + 1)}
          suffix={query.trim() ? <small>{t('mindMap.toolbar.searchHits', { num: hits })}</small> : null}
          aria-label={t('mindMap.toolbar.search')}
        />
        <Tooltip title={t('mindMap.toolbar.addRoot')}>
          <Button size="small" icon={<Plus size={14} />} onClick={() => canvas.current?.addRoot()}>
            {t('mindMap.toolbar.addRootShort')}
          </Button>
        </Tooltip>
        <Tooltip title={undoHint}>
          <Button
            size="small"
            icon={<ArrowCounterClockwise size={14} />}
            disabled={!latest}
            onClick={() => void undo(undoKinds)}>
            {daily ? t('mindMap.toolbar.undoAi') : t('common.undo')}
          </Button>
        </Tooltip>
        <Tooltip title={t('mindMap.toolbar.fitView')}>
          <Button
            size="small"
            icon={<ArrowsInSimple size={14} />}
            aria-label={t('mindMap.toolbar.fitView')}
            onClick={() => canvas.current?.fitView()}
          />
        </Tooltip>
        <Dropdown menu={exportMenu} trigger={['click']} disabled={empty}>
          <Button size="small" icon={<DownloadSimple size={14} />}>
            {t('mindMap.toolbar.export')}
          </Button>
        </Dropdown>
        <S.ToolbarSpacer />
        {daily ? (
          <>
            {waiting > 0 ? (
              <S.PendingPill data-testid="mindmap-waiting">
                {t('mindMap.toolbar.waiting', { num: waiting })}
                <Button size="small" type="link" loading={busy === 'file'} onClick={() => void fileNow()}>
                  {t('mindMap.toolbar.fileNow')}
                </Button>
              </S.PendingPill>
            ) : null}
            <Tooltip title={t('mindMap.toolbar.restructureHint')}>
              <Button
                size="small"
                icon={<Sparkle size={14} />}
                loading={busy === 'restructure'}
                disabled={empty || busy !== null}
                onClick={restructure}>
                {t('mindMap.toolbar.restructure')}
              </Button>
            </Tooltip>
            <Button
              size="small"
              icon={settings.recordQuestions ? <Pause size={14} /> : <Play size={14} />}
              onClick={() => void updateMindMapSettings({ recordQuestions: !settings.recordQuestions })}>
              {settings.recordQuestions ? t('mindMap.toolbar.pause') : t('mindMap.toolbar.resume')}
            </Button>
            <Popover
              trigger="click"
              placement="bottomRight"
              open={settingsOpen}
              onOpenChange={setSettingsOpen}
              content={
                <DailySettings
                  onImport={() => {
                    setSettingsOpen(false)
                    setImporting(true)
                  }}
                />
              }>
              <Button size="small" icon={<GearSix size={14} />} aria-label={t('common.settings')} />
            </Popover>
          </>
        ) : null}
      </S.Toolbar>
      <S.CanvasHost>
        <ReactFlowProvider>
          <MindMapCanvas
            ref={canvas}
            mapId={map.id}
            index={index}
            showLocks={daily}
            searchQuery={query}
            searchStep={searchStep}
            focusRequest={focusRequest}
            onUndo={() => void undo(ALL_CHANGE_KINDS)}
          />
        </ReactFlowProvider>
        {empty ? (
          <S.Empty data-testid="mindmap-empty">
            {daily ? (
              <>
                <p>{settings.recordQuestions ? t('mindMap.empty.daily') : t('mindMap.empty.dailyPaused')}</p>
                <Button onClick={() => setImporting(true)}>{t('mindMap.import.title')}</Button>
              </>
            ) : (
              <>
                <p>{t('mindMap.empty.user')}</p>
                <Button type="primary" onClick={() => canvas.current?.addRoot()}>
                  {t('mindMap.empty.addFirst')}
                </Button>
              </>
            )}
          </S.Empty>
        ) : null}
      </S.CanvasHost>
      {importing ? <HistoryImportDialog onClose={() => setImporting(false)} /> : null}
    </S.Workspace>
  )
}
