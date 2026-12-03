import type { ThemeMode } from '@renderer/types'
import { Divider } from 'antd'
import Link from 'antd/es/typography/Link'
import type { CSSProp } from 'styled-components'
import styled from 'styled-components'

/** The system UI font the settings pages use for their labels. */
const UI_FONT = "font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;"
const SIDE_BY_SIDE = 'display: flex; flex-direction: row; align-items: center;'

/** A settings page: a scrolling column (no visible scrollbar), transparent in the dark theme. */
const Page = styled.div<{ theme?: ThemeMode }>`
  display: flex; flex-direction: column; flex: 1; padding: 18px 22px; overflow-y: scroll;
  background: ${({ theme }) => (theme === 'dark' ? 'transparent' : 'var(--color-background-soft)')};
  &::-webkit-scrollbar { display: none; }
`

/** The heading of a group, with room for a control on the right. */
const Heading = styled.div`
  ${SIDE_BY_SIDE} justify-content: space-between; user-select: none; font-size: 16px; font-weight: 500; ${UI_FONT}
`

const Subheading = styled.div`
  margin: 16px 0 0 0; color: var(--color-text-1); font-size: 14px; font-weight: 500; user-select: none; ${UI_FONT}
`

const Description = styled.div`
  margin-top: 8px; color: var(--color-text-3); font-size: 12px; ${UI_FONT}
`

const Rule = styled(Divider)`
  margin: 12px 0; border-block-start: 1px solid var(--color-border);
`

/** A label on the left and its control on the right. */
const Row = styled.div`
  ${SIDE_BY_SIDE} justify-content: space-between; min-height: 30px;
`

const RowLabel = styled.div`
  ${SIDE_BY_SIDE} color: var(--color-text-1); font-size: 14px; line-height: 22px; ${UI_FONT}
`

const HelpLine = styled.div`
  ${SIDE_BY_SIDE} padding: 6px 0;
`

const Help = styled.div`
  color: var(--color-text); opacity: 0.5; font-size: 12px; ${UI_FONT}
`

const HelpLink = styled(Link)`
  margin: 0 5px; font-size: 12px;
`

/** A framed group of rows. */
const Group = styled.div<{ theme?: ThemeMode; css?: CSSProp }>`
  margin-bottom: 18px; padding: 14px 18px; border: 1px solid var(--color-border); border-radius: 2px;
  background: ${({ theme }) => (theme === 'dark' ? '#00000010' : 'var(--color-background)')};
`

export {
  Page as SettingContainer,
  Description as SettingDescription,
  Rule as SettingDivider,
  Group as SettingGroup,
  HelpLink as SettingHelpLink,
  Help as SettingHelpText,
  HelpLine as SettingHelpTextRow,
  Row as SettingRow,
  RowLabel as SettingRowTitle,
  Subheading as SettingSubtitle,
  Heading as SettingTitle
}
