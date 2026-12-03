/**
 * The result of a connection check as one icon: green when every checked result passed, red when
 * all failed, orange when mixed, a spinner while checking, nothing before the first check. The
 * tooltip lists each result; with `showLatency`, the fastest passing round trip is shown too.
 */
import { CheckCircle, SpinnerGap, WarningCircle, XCircle } from '@phosphor-icons/react'
import type { SerializedError } from '@renderer/types/error'
import { HealthStatus } from '@renderer/types/healthCheck'
import { Flex, Tooltip, Typography } from 'antd'
import type { TFunction } from 'i18next'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

/** One check to show: its outcome, round trip (ms) and error, labelled with the model or key. */
export type HealthResult = { status: HealthStatus; latency?: number; error?: SerializedError; label?: string }

type Verdict = 'success' | 'error' | 'partial'

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`

/** The overall verdict; none while nothing has passed or failed. */
function verdictOf(results: HealthResult[]): Verdict | null {
  const passed = results.some((result) => result.status === HealthStatus.SUCCESS)
  const failed = results.some((result) => result.status === HealthStatus.FAILED)
  if (passed) return failed ? 'partial' : 'success'
  return failed ? 'error' : null
}

const TONE: Record<Verdict | 'checking', string> = {
  success: 'var(--color-status-success)',
  error: 'var(--color-status-error)',
  partial: 'var(--color-status-warning)',
  checking: 'var(--color-text)'
}

const ICON = { success: CheckCircle, error: XCircle, partial: WarningCircle }

/** The tooltip list: scrolls past 300 px, no bullets, long errors wrap. */
const SCROLLING = { maxHeight: '300px', overflowY: 'auto', maxWidth: '300px' } as const
const PLAIN = { margin: 0, padding: 0, listStyleType: 'none', wordWrap: 'break-word' } as const

function Breakdown({ results, t }: { results: HealthResult[]; t: TFunction }) {
  return (
    <ul style={{ ...SCROLLING, ...PLAIN }}>
      {results.map((result, at) => {
        const passed = result.status === HealthStatus.SUCCESS
        const failed = result.status === HealthStatus.FAILED
        const caption = passed ? t('settings.models.check.passed') : failed ? t('settings.models.check.failed') : ''
        return (
          <li key={at} style={{ marginBottom: at === results.length - 1 ? 0 : '10px' }}>
            <Flex align="flex-start" gap={5}>
              <strong style={{ color: passed ? TONE.success : TONE.error }}>{caption}</strong>
              {result.label}
            </Flex>
            {passed && result.latency && (
              <Note>
                {t('settings.provider.api.key.check.latency')}: {seconds(result.latency)}
              </Note>
            )}
            {failed && result.error?.message && <Note>{result.error.message}</Note>}
          </li>
        )
      })}
    </ul>
  )
}

type IndicatorProps = Partial<Record<'loading' | 'showLatency', boolean>> & {
  results: HealthResult[]
  /** Called with the first failed result when the icon of a failed check is clicked. */
  onErrorClick?(result: HealthResult): void
}

function Indicator({ results, loading = false, showLatency = false, onErrorClick }: IndicatorProps) {
  const { t } = useTranslation()
  if (loading) {
    return (
      <Badge $tone={TONE.checking}>
        <SpinnerGap className="anticon-spin" />
      </Badge>
    )
  }
  const verdict = results?.length ? verdictOf(results) : null
  if (!verdict) return null

  const failure = onErrorClick ? results.find((result) => result.status === HealthStatus.FAILED) : undefined
  const passedLatencies = results.flatMap((result) =>
    result.status === HealthStatus.SUCCESS && result.latency ? [result.latency] : []
  )
  const latency =
    showLatency && verdict !== 'error' && passedLatencies.length ? seconds(Math.min(...passedLatencies)) : null
  const Icon = ICON[verdict]

  return (
    <Flex align="center" gap={6}>
      {latency && <Latency type="secondary">{latency}</Latency>}
      <Tooltip title={<Breakdown results={results} t={t} />} styles={{ body: { userSelect: 'text' } }}>
        <Badge
          $tone={TONE[verdict]}
          $clickable={!!failure}
          onClick={failure ? () => onErrorClick?.(failure) : undefined}>
          <Icon weight="fill" />
        </Badge>
      </Tooltip>
    </Flex>
  )
}

const Badge = styled.div<{ $tone: string; $clickable?: boolean }>`
  display: flex; justify-content: center; align-items: center;
  color: ${({ $tone }) => $tone}; font-size: 14px; cursor: ${({ $clickable }) => ($clickable ? 'pointer' : 'auto')};
`

const Latency = styled(Typography.Text)`
  margin-left: 10px; color: var(--color-text-secondary); font-size: 12px;
`

export default memo(Indicator)

const Note = styled.div`
  margin-top: 2px;
`
