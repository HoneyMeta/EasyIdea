import {
  EXPERIMENT_RUN_RECORDED_EVENT,
  listExperimentRuns,
  refreshExperimentRunResults,
  resolveProjectPath
} from '@renderer/services/ExperimentRunLogService'
import { compareRuns, type ExperimentRun, formatRunCitation } from '@renderer/services/experimentRunsCore'
import { Button, Checkbox, Empty, Modal, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface ExperimentRunsPanelProps {
  projectDataPath: string
  workspaceRoot?: string
  onOpenArtifact: (absolutePath: string) => void
}

function formatTime(iso?: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatDuration(ms?: number): string {
  if (typeof ms !== 'number') return ''
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  return `${minutes}m${Math.round(seconds % 60)}s`
}

function formatMetric(value: number | null | undefined): string {
  if (typeof value !== 'number') return '—'
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)))
}

const ExperimentRunsPanel: FC<ExperimentRunsPanelProps> = ({ projectDataPath, workspaceRoot, onOpenArtifact }) => {
  const { t } = useTranslation()
  const [runs, setRuns] = useState<ExperimentRun[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [compareOpen, setCompareOpen] = useState(false)
  const [refreshingId, setRefreshingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!projectDataPath) {
      setRuns([])
      return
    }
    setLoading(true)
    try {
      setRuns(await listExperimentRuns(projectDataPath))
    } finally {
      setLoading(false)
    }
  }, [projectDataPath])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const handleRecorded = (event: Event) => {
      const detail = (event as CustomEvent<{ projectDataPath?: string }>).detail
      if (!detail?.projectDataPath || detail.projectDataPath === projectDataPath) {
        void load()
      }
    }
    window.addEventListener(EXPERIMENT_RUN_RECORDED_EVENT, handleRecorded)
    return () => window.removeEventListener(EXPERIMENT_RUN_RECORDED_EVENT, handleRecorded)
  }, [load, projectDataPath])

  const newestFirst = useMemo(() => [...runs].reverse(), [runs])
  const selectedRuns = useMemo(() => runs.filter((run) => selectedIds.includes(run.id)), [runs, selectedIds])
  const comparison = useMemo(() => compareRuns(selectedRuns), [selectedRuns])

  const toggleSelected = (runId: string, checked: boolean) => {
    setSelectedIds((current) => (checked ? [...current, runId] : current.filter((id) => id !== runId)))
  }

  const handleRefreshResults = async (run: ExperimentRun) => {
    setRefreshingId(run.id)
    try {
      await refreshExperimentRunResults({ projectDataPath, workspaceRoot, runId: run.id })
    } finally {
      setRefreshingId(null)
    }
  }

  const handleCopyCitation = async (run: ExperimentRun) => {
    try {
      await navigator.clipboard.writeText(formatRunCitation(run))
      window.toast.success(t('common.copied'))
    } catch {
      window.toast.error(t('coding.experiments.copyFailed'))
    }
  }

  return (
    <Panel>
      <Toolbar>
        <ToolbarTitle>{t('coding.experiments.title')}</ToolbarTitle>
        <ToolbarActions>
          <Button size="small" disabled={selectedRuns.length < 2} onClick={() => setCompareOpen(true)}>
            {t('coding.experiments.compare', { count: selectedRuns.length })}
          </Button>
          <Button size="small" loading={loading} onClick={() => void load()}>
            {t('coding.experiments.reload')}
          </Button>
        </ToolbarActions>
      </Toolbar>
      {newestFirst.length === 0 ? (
        <EmptyWrap>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('coding.experiments.empty')} />
        </EmptyWrap>
      ) : (
        <RunList>
          {newestFirst.map((run) => {
            const metricEntries = Object.entries(run.metrics || {})
            const expanded = expandedId === run.id
            return (
              <RunItem key={run.id} $expanded={expanded}>
                <RunHeader>
                  <Checkbox
                    checked={selectedIds.includes(run.id)}
                    onChange={(event) => toggleSelected(run.id, event.target.checked)}
                  />
                  <RunHeaderBody type="button" onClick={() => setExpandedId(expanded ? null : run.id)}>
                    <RunTitleRow>
                      <RunSeq $status={run.exitCode === null ? 'unknown' : run.exitCode === 0 ? 'ok' : 'error'}>
                        #{run.seq}
                      </RunSeq>
                      <Tooltip title={run.command}>
                        <RunCommand>{run.command}</RunCommand>
                      </Tooltip>
                    </RunTitleRow>
                    <RunMeta>
                      {[
                        formatTime(run.startedAt),
                        formatDuration(run.durationMs),
                        run.commit ? `${run.commit}${run.dirty ? '*' : ''}` : '',
                        run.exitCode === null
                          ? t('coding.experiments.exitUnknown')
                          : t('coding.experiments.exitCode', { code: run.exitCode })
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </RunMeta>
                    {metricEntries.length > 0 ? (
                      <RunMetrics>
                        {metricEntries.slice(0, 3).map(([key, value]) => (
                          <MetricPill key={key}>
                            {key} {formatMetric(value)}
                          </MetricPill>
                        ))}
                        {metricEntries.length > 3 ? <MetricMore>+{metricEntries.length - 3}</MetricMore> : null}
                      </RunMetrics>
                    ) : null}
                  </RunHeaderBody>
                </RunHeader>
                {expanded ? (
                  <RunDetail>
                    {run.dirty ? <DetailNote>{t('coding.experiments.dirtyNote')}</DetailNote> : null}
                    {Object.keys(run.params || {}).length > 0 ? (
                      <DetailSection>
                        <DetailTitle>{t('coding.experiments.params')}</DetailTitle>
                        {Object.entries(run.params).map(([key, value]) => (
                          <KeyValue key={key}>
                            <span>{key}</span>
                            <span>{value}</span>
                          </KeyValue>
                        ))}
                      </DetailSection>
                    ) : null}
                    {run.configFiles?.length ? (
                      <DetailSection>
                        <DetailTitle>{t('coding.experiments.configFiles')}</DetailTitle>
                        {run.configFiles.map((file) => (
                          <KeyValue key={file.path}>
                            <span>{file.path}</span>
                            <span>{file.hash}</span>
                          </KeyValue>
                        ))}
                      </DetailSection>
                    ) : null}
                    <DetailSection>
                      <DetailTitle>{t('coding.experiments.metrics')}</DetailTitle>
                      {metricEntries.length === 0 ? (
                        <DetailNote>{t('coding.experiments.noMetrics')}</DetailNote>
                      ) : (
                        metricEntries.map(([key, value]) => (
                          <KeyValue key={key}>
                            <span>{key}</span>
                            <span>{formatMetric(value)}</span>
                          </KeyValue>
                        ))
                      )}
                      {run.metricSources.length > 0 ? (
                        <DetailNote>
                          {t('coding.experiments.metricSources', {
                            files: run.metricSources.map((source) => source.path).join('、')
                          })}
                        </DetailNote>
                      ) : null}
                    </DetailSection>
                    {run.artifacts.length > 0 ? (
                      <DetailSection>
                        <DetailTitle>{t('coding.experiments.artifacts')}</DetailTitle>
                        {run.artifacts.map((artifact) => (
                          <ArtifactLink
                            key={artifact}
                            type="button"
                            onClick={() => onOpenArtifact(resolveProjectPath(projectDataPath, artifact))}>
                            {artifact}
                          </ArtifactLink>
                        ))}
                      </DetailSection>
                    ) : null}
                    {run.outputTail ? (
                      <DetailSection>
                        <DetailTitle>{t('coding.experiments.output')}</DetailTitle>
                        <OutputTail>{run.outputTail}</OutputTail>
                      </DetailSection>
                    ) : null}
                    <DetailActions>
                      <Button
                        size="small"
                        loading={refreshingId === run.id}
                        onClick={() => void handleRefreshResults(run)}>
                        {t('coding.experiments.refreshResults')}
                      </Button>
                      <Button size="small" onClick={() => void handleCopyCitation(run)}>
                        {t('coding.experiments.copyCitation')}
                      </Button>
                    </DetailActions>
                  </RunDetail>
                ) : null}
              </RunItem>
            )
          })}
        </RunList>
      )}
      <Modal
        open={compareOpen}
        title={t('coding.experiments.compareTitle')}
        width={760}
        footer={null}
        onCancel={() => setCompareOpen(false)}>
        <CompareTable>
          <thead>
            <tr>
              <th />
              {selectedRuns.map((run) => (
                <th key={run.id}>
                  #{run.seq}
                  <CompareSub>{run.commit ? `${run.commit}${run.dirty ? '*' : ''}` : '—'}</CompareSub>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <SectionRow>
              <td colSpan={selectedRuns.length + 1}>{t('coding.experiments.metrics')}</td>
            </SectionRow>
            {comparison.metrics.length === 0 ? (
              <tr>
                <td colSpan={selectedRuns.length + 1}>{t('coding.experiments.noMetrics')}</td>
              </tr>
            ) : (
              comparison.metrics.map((row) => (
                <CompareRow key={`m-${row.key}`} $differs={row.differs}>
                  <td>{row.key}</td>
                  {row.values.map((value, index) => (
                    <td key={comparison.runIds[index]}>{formatMetric(value)}</td>
                  ))}
                </CompareRow>
              ))
            )}
            <SectionRow>
              <td colSpan={selectedRuns.length + 1}>{t('coding.experiments.params')}</td>
            </SectionRow>
            {comparison.params.length === 0 ? (
              <tr>
                <td colSpan={selectedRuns.length + 1}>{t('coding.experiments.noParams')}</td>
              </tr>
            ) : (
              comparison.params.map((row) => (
                <CompareRow key={`p-${row.key}`} $differs={row.differs}>
                  <td>{row.key}</td>
                  {row.values.map((value, index) => (
                    <td key={comparison.runIds[index]}>{value ?? '—'}</td>
                  ))}
                </CompareRow>
              ))
            )}
          </tbody>
        </CompareTable>
        <DetailNote>{t('coding.experiments.compareHint')}</DetailNote>
      </Modal>
    </Panel>
  )
}

export default ExperimentRunsPanel

const Panel = styled.div`
  display: flex; flex: 1; flex-direction: column; min-height: 0;
`

const Toolbar = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 8px;
`

const ToolbarTitle = styled.div`
  font-size: 12px; font-weight: 600; color: var(--color-text-2); white-space: nowrap;
`

const ToolbarActions = styled.div`
  display: flex; gap: 4px;
`

const EmptyWrap = styled.div`
  padding: 24px 12px;
`

const RunList = styled.div`
  flex: 1; overflow-y: auto; padding: 0 6px 8px;
`

const RunItem = styled.div<{ $expanded: boolean }>`
  margin-bottom: 6px;
  border: 1px solid ${({ $expanded }) => ($expanded ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 6px; background: var(--color-background);
`

const RunHeader = styled.div`
  display: flex; align-items: flex-start; gap: 6px; padding: 6px 8px;
`

const RunHeaderBody = styled.button`
  flex: 1; min-width: 0; border: none; background: transparent; padding: 0; text-align: left; cursor: pointer;
`

const RunTitleRow = styled.div`
  display: flex; align-items: center; gap: 6px; min-width: 0;
`

const RunSeq = styled.span<{ $status: 'ok' | 'error' | 'unknown' }>`
  flex-shrink: 0; font-size: 12px; font-weight: 600;
  color: ${({ $status }) =>
    $status === 'ok'
      ? 'var(--color-success, #16a34a)'
      : $status === 'error'
        ? 'var(--color-error)'
        : 'var(--color-text-3)'};
`

const RunCommand = styled.span`
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--font-family-mono, ui-monospace, monospace); font-size: 11px; color: var(--color-text-1);
`

const RunMeta = styled.div`
  margin-top: 2px; font-size: 11px; color: var(--color-text-3);
`

const RunMetrics = styled.div`
  display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px;
`

const MetricPill = styled.span`
  padding: 0 6px; border-radius: 999px; background: var(--color-background-soft); font-size: 11px;
  color: var(--color-text-2);
`

const MetricMore = styled.span`
  font-size: 11px; color: var(--color-text-3);
`

const RunDetail = styled.div`
  display: flex; flex-direction: column; gap: 8px; padding: 0 8px 8px 30px;
`

const DetailSection = styled.div`
  display: flex; flex-direction: column; gap: 2px;
`

const DetailTitle = styled.div`
  font-size: 11px; font-weight: 600; color: var(--color-text-2);
`

const DetailNote = styled.div`
  font-size: 11px; color: var(--color-text-3);
`

const KeyValue = styled.div`
  display: flex; justify-content: space-between; gap: 8px; font-size: 11px;

  span:first-child { color: var(--color-text-2); word-break: break-all; }

  span:last-child {
    flex-shrink: 0; max-width: 55%; color: var(--color-text-1);
    font-family: var(--font-family-mono, ui-monospace, monospace); word-break: break-all; text-align: right;
  }
`

const ArtifactLink = styled.button`
  border: none; background: transparent; padding: 0; text-align: left; font-size: 11px;
  color: var(--color-primary); cursor: pointer; word-break: break-all;

  &:hover { text-decoration: underline; }
`

const OutputTail = styled.pre`
  margin: 0; max-height: 160px; overflow: auto; padding: 6px; border-radius: 4px;
  background: var(--color-background-soft); font-size: 10px; white-space: pre-wrap; word-break: break-word;
`

const DetailActions = styled.div`
  display: flex; gap: 6px;
`

const CompareTable = styled.table`
  width: 100%; border-collapse: collapse; font-size: 12px;

  th,
  td { padding: 4px 8px; border-bottom: 1px solid var(--color-border); text-align: left; word-break: break-all; }

  th { font-weight: 600; }
`

const CompareSub = styled.div`
  font-size: 11px; font-weight: 400; color: var(--color-text-3);
`

const SectionRow = styled.tr`
  td { padding-top: 10px; font-weight: 600; color: var(--color-text-2); }
`

const CompareRow = styled.tr<{ $differs: boolean }>`
  td {
    color: ${({ $differs }) => ($differs ? 'var(--color-text-1)' : 'var(--color-text-3)')};
    font-weight: ${({ $differs }) => ($differs ? 500 : 400)};
  }
`
