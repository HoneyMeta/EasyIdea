import { Spin } from 'antd'
import styled, { keyframes } from 'styled-components'

/* Declarations are grouped per line by concern: layout, box, colours, text. */

const column = (gap: number) => `display: flex; flex-direction: column; gap: ${gap}px;`
const tinted = (share: number, base = 'var(--color-bg-2)') =>
  `linear-gradient(180deg, ${base} 0%, color-mix(in srgb, ${base} ${100 - share}%, var(--color-primary) ${share}%) 100%)`
const edge = (share: number) =>
  `1px solid color-mix(in srgb, var(--color-border) ${100 - share}%, var(--color-primary) ${share}%)`

export const Header = styled.div`
  ${column(4)}
  h3 { margin: 0; color: var(--color-text-1); font-size: 16px; font-weight: 600; }
  p { margin: 0; color: var(--color-text-2); font-size: 14px; }
`

export const Body = styled.div`
  max-height: 450px; overflow-y: auto; padding: 12px 0;
`

export const Summary = styled.div`
  ${column(12)}
`

/** Release notes rendered from markdown. */
export const Notes = styled.div`
  border-radius: 8px; background-color: var(--color-bg-2);
  p { margin: 0 0 12px; color: var(--color-text-2); font-size: 14px; line-height: 1.6; }
  p:last-child { margin-bottom: 0; }
  h1, h2, h3, h4, h5, h6 { margin: 16px 0 8px; color: var(--color-text-1); font-weight: 600; }
  h1:first-child, h2:first-child, h3:first-child, h4:first-child, h5:first-child, h6:first-child { margin-top: 0; }
  ul, ol { margin: 8px 0; padding-left: 24px; color: var(--color-text-2); }
  li { margin: 4px 0; }
  code { padding: 2px 6px; border-radius: 4px; background-color: var(--color-bg-3); font-family: 'Consolas', 'Monaco', monospace; font-size: 13px; }
  pre { overflow-x: auto; padding: 12px; border-radius: 6px; background-color: var(--color-bg-3); }
  pre code { padding: 0; background-color: transparent; }
`

export const SectionTitle = styled.div`
  color: var(--color-text-2); font-size: 13px; font-weight: 700; letter-spacing: 0.02em; text-transform: uppercase;
`

export const Features = styled.div`
  ${column(10)}
`

export const Feature = styled.div`
  display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px;
  border: ${edge(22)}; border-radius: 12px; background: ${tinted(8)};
  color: var(--color-text-1); font-size: 14px; line-height: 1.6;
`

export const FeatureDot = styled.span`
  flex-shrink: 0; width: 8px; height: 8px; margin-top: 8px; border-radius: 999px;
  background: var(--color-primary); box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-primary) 16%, transparent);
`

export const Installing = styled.div`
  ${column(18)} align-items: center; padding: 18px 4px 8px; text-align: center;
`

const glow = keyframes`
  0% { transform: scale(0.96); opacity: 0.48; }
  70% { transform: scale(1.1); opacity: 0; }
  100% { transform: scale(1.12); opacity: 0; }
`

const sweep = keyframes`
  0% { transform: translateX(-100%); }
  100% { transform: translateX(280%); }
`

export const Hero = styled.div`
  ${column(14)} align-items: center; width: 100%; padding: 24px 24px 22px;
  border: ${edge(28)}; border-radius: 20px; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.08);
  background: radial-gradient(circle at top, color-mix(in srgb, var(--color-primary) 16%, transparent) 0%, transparent 50%), ${tinted(6)};
`

export const StatusBadge = styled.div`
  display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-primary) 28%, transparent);
  background: color-mix(in srgb, var(--color-primary) 12%, var(--color-bg-1) 88%);
  color: var(--color-primary); font-size: 12px; font-weight: 700; letter-spacing: 0.02em;
`

export const Orb = styled.div`
  position: relative; display: flex; justify-content: center; align-items: center; width: 116px; height: 116px;
  &::before {
    content: ''; position: absolute; inset: 0; border-radius: 999px;
    background: color-mix(in srgb, var(--color-primary) 14%, transparent); animation: ${glow} 1.8s ease-out infinite;
  }
`

export const OrbSpinner = styled(Spin)`
  position: absolute;
  .ant-spin-dot { font-size: 44px; }
  .ant-spin-dot-item { background-color: color-mix(in srgb, var(--color-primary) 70%, white 30%); }
`

export const OrbCore = styled.div`
  position: relative; z-index: 1; display: flex; justify-content: center; align-items: center;
  width: 72px; height: 72px; border-radius: 999px; color: white; font-size: 30px;
  background: linear-gradient(135deg, var(--color-primary) 0%, color-mix(in srgb, var(--color-primary) 70%, #7dcfff 30%) 100%);
  box-shadow: 0 16px 30px color-mix(in srgb, var(--color-primary) 34%, transparent);
`

export const VersionPill = styled.div`
  display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--color-border) 70%, var(--color-primary) 30%); background: var(--color-bg-1);
  color: var(--color-text-1); font-size: 13px; font-weight: 600;
  .anticon { color: var(--color-success, #52c41a); }
`

export const Headline = styled.div`
  max-width: 560px; color: var(--color-text-1); font-size: 22px; font-weight: 700; line-height: 1.4;
`

export const Description = styled.p`
  max-width: 560px; margin: 0; color: var(--color-text-2); font-size: 14px; line-height: 1.7;
`

export const Track = styled.div`
  position: relative; width: min(420px, 100%); height: 8px; overflow: hidden; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-bg-3) 90%);
`

export const TrackBar = styled.div`
  position: absolute; inset: 0 auto 0 0; width: 36%; border-radius: inherit; animation: ${sweep} 1.6s ease-in-out infinite;
  background: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--color-primary) 80%, white 20%) 35%, var(--color-primary) 100%);
`

export const Steps = styled.div`
  ${column(10)} width: 100%; margin-top: 4px;
`

export const Step = styled.div`
  display: flex; align-items: flex-start; gap: 12px; padding: 16px;
  border: ${edge(24)}; border-radius: 12px; background: ${tinted(5)};
  color: var(--color-text-1); font-size: 14px; line-height: 1.7; text-align: left;
`

export const StepIcon = styled.div`
  display: flex; flex-shrink: 0; justify-content: center; align-items: center; width: 32px; height: 32px; border-radius: 999px;
  background: color-mix(in srgb, var(--color-primary) 14%, var(--color-bg-1) 86%);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-primary) 10%, transparent); color: var(--color-primary); font-size: 15px;
`

export const StepText = styled.div`
  ${column(2)}
  strong { color: var(--color-text-1); font-size: 14px; font-weight: 700; }
  span { color: var(--color-text-2); font-size: 13px; line-height: 1.7; }
`

/** The amber note under the install steps (also the manual-install hint). */
export const Notice = styled.div`
  width: 100%; padding: 14px 16px; border-radius: 14px; text-align: left;
  border: 1px solid color-mix(in srgb, var(--color-warning, #faad14) 22%, transparent);
  background: color-mix(in srgb, var(--color-warning, #faad14) 8%, var(--color-bg-2) 92%);
`

export const NoticeTitle = styled.div`
  display: flex; align-items: center; gap: 8px; margin-bottom: 6px; color: var(--color-text-1); font-size: 14px; font-weight: 700;
  .anticon { color: var(--color-warning, #faad14); }
`

export const NoticeText = styled.div`
  color: var(--color-text-2); font-size: 13px; line-height: 1.7;
`
