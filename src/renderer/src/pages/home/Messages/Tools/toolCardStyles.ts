/**
 * The look shared by tool cards (MCP calls, OpenCode tools) and the tool-group card: an antd Collapse
 * stripped of its own frame, whose header is a rounded card coloured by the call's tone. A running
 * call gets a light sweep across its header. The ResearchClaw window overrides the colours through
 * the `--researchclaw-tool-*` variables.
 */
import { css, keyframes } from 'styled-components'

import type { ToolTone } from './toolStatus'

const sweep = keyframes`
  from { transform: translateX(-120%); }
  to { transform: translateX(120%); }
`

/** Border, gradient start and gradient end of each coloured tone. */
const TONE_COLOURS = {
  active: ['rgba(148, 163, 184, 0.32)', 'rgba(248, 250, 252, 0.98)', 'rgba(241, 245, 249, 0.98)'],
  success: ['rgba(34, 197, 94, 0.28)', 'rgba(240, 253, 244, 0.98)', 'rgba(220, 252, 231, 0.98)'],
  warning: ['rgba(249, 115, 22, 0.28)', 'rgba(255, 247, 237, 0.98)', 'rgba(255, 237, 213, 0.98)']
} as const

export interface ToneOptions {
  /** Border and background of the default (no status) tone. */
  idle: { border: string; background: string }
  /** Whether the sweep gradient is twice as wide as the header (the MCP card's is not). */
  wideSweep: boolean
}

export function toneCss(tone: ToolTone, { idle, wideSweep }: ToneOptions) {
  if (tone === 'default') return `border-color: ${idle.border}; background: ${idle.background};`
  const [border, from, to] = TONE_COLOURS[tone]
  const variable = (part: string, fallback: string) => `var(--researchclaw-tool-tone-${tone}-${part}, ${fallback})`
  const base = css`
    border-color: ${variable('border', border)};
    background: linear-gradient(135deg, ${variable('bg-start', from)}, ${variable('bg-end', to)});
  `
  if (tone !== 'active') return base
  return css`
    ${base}
    &::before {
      content: ''; position: absolute; inset: 0; pointer-events: none;
      background: linear-gradient(110deg, transparent 18%, ${variable('wave', 'rgba(255, 255, 255, 0.9)')} 45%, transparent 72%);
      ${wideSweep ? 'background-size: 200% 100%;' : ''}
      animation: ${sweep} 1.8s linear infinite;
    }
  `
}

/** The Collapse without its own border, background and shadow. */
export const frameless = css`
  width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box;
  border: none !important; background: transparent !important; box-shadow: none !important;
  &&& { border: none !important; background: transparent !important; box-shadow: none !important; }
  > .ant-collapse-item { border: none !important; }
`

/** The header card: rounded, shadowed, its text selectable, the arrow at the right. */
export const headerCard = (padding: string) => css`
  position: relative; display: flex; align-items: center !important; gap: 12px;
  box-sizing: border-box; width: 100%; min-width: 0; overflow: hidden;
  padding: ${padding} !important;
  border: 1px solid transparent; border-radius: 14px !important;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.05);
  .ant-collapse-header-text { flex: 1; min-width: 0; user-select: text; -webkit-user-select: text; }
  > * { position: relative; z-index: 1; }
`

/** The expand arrow at the end of the header. */
export const headerArrow = css`
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  padding: 0 !important; margin-left: 4px; margin-inline-start: 0 !important;
  color: var(--color-text-3);
`

/** An open card's header joins its body: square bottom corners, no bottom border. */
export const openHeaderJoinsBody = css`
  > .ant-collapse-item.ant-collapse-item-active > .ant-collapse-header {
    border-radius: 14px 14px 0 0 !important; border-bottom-color: transparent;
  }
`
