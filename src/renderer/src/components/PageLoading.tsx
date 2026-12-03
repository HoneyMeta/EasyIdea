/**
 * The card shown while a page loads: a spinning icon, a title, a sliding progress bar, and after
 * six seconds a hint that the first load can take a while.
 */
import { CircleNotch } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled, { keyframes } from 'styled-components'

const LONG_WAIT_MS = 6000

export default function PageLoading() {
  const { t } = useTranslation()
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), LONG_WAIT_MS)
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <Stage role="status" aria-busy="true">
      <Card>
        <Badge>
          <CircleNotch size={22} weight="bold" />
        </Badge>
        <div style={{ minWidth: 0 }}>
          <Title>{t('common.loading_title')}</Title>
          <Detail>{t('common.loading_description')}</Detail>
        </div>
        <Track aria-hidden="true">
          <Sweep />
        </Track>
        <SlowHint $shown={slow}>{t('common.loading_long_hint')}</SlowHint>
      </Card>
    </Stage>
  )
}

const turn = keyframes`
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
`

const travel = keyframes`
  0% { transform: translateX(-100%); }
  100% { transform: translateX(220%); }
`

const Stage = styled.div`
  display: flex; flex: 1; justify-content: center; align-items: center;
  width: 100%; height: 100%; min-width: 0; min-height: max(220px, 100%); padding: 24px; background: transparent;
`

const Card = styled.div`
  display: grid; grid-template-columns: 42px minmax(0, 1fr); column-gap: 13px; align-items: center;
  width: min(390px, 100%); padding: 18px 20px 16px;
  border: 1px solid color-mix(in srgb, var(--color-border) 74%, var(--color-primary) 26%); border-radius: 16px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-background) 94%, white 6%) 0%, var(--color-background) 100%), var(--color-background);
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.08), 0 6px 18px color-mix(in srgb, var(--color-primary) 8%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.52);
  body[theme-mode='dark'] & {
    background: linear-gradient(180deg, color-mix(in srgb, var(--color-background-soft) 84%, white 16%) 0%, var(--color-background) 100%), var(--color-background);
    box-shadow: 0 20px 46px rgba(0, 0, 0, 0.28), 0 8px 22px color-mix(in srgb, var(--color-primary) 10%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.05);
  }
`

const Badge = styled.div`
  display: inline-flex; grid-row: 1 / span 2; justify-content: center; align-items: center; width: 42px; height: 42px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 24%, var(--color-border) 76%); border-radius: 13px;
  color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 14%, var(--color-background) 86%);
  svg { animation: ${turn} 0.95s linear infinite; }
  @media (prefers-reduced-motion: reduce) { svg { animation: none; } }
`

const Title = styled.div`
  color: var(--color-text); font-size: 14px; font-weight: 800; line-height: 1.35;
`

const Detail = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 12px; line-height: 1.45;
`

const Track = styled.div`
  position: relative; grid-column: 1 / -1; height: 3px; margin-top: 15px; overflow: hidden; border-radius: 999px;
  background: color-mix(in srgb, var(--color-text-3) 11%, transparent);
`

const Sweep = styled.div`
  position: absolute; inset: 0; width: 42%; border-radius: inherit; animation: ${travel} 1.55s ease-in-out infinite;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-primary) 82%, white 18%) 50%, transparent 100%);
  @media (prefers-reduced-motion: reduce) { animation: none; transform: translateX(0); }
`

const SlowHint = styled.div<{ $shown: boolean }>`
  grid-column: 1 / -1; min-height: 18px; margin-top: 10px; color: var(--color-text-3); font-size: 12px; line-height: 1.5;
  text-align: center; opacity: ${({ $shown }) => ($shown ? 1 : 0)}; transition: opacity 0.2s ease;
`
