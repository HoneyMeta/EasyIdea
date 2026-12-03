import styled from 'styled-components'

/* Declarations are grouped per line by concern: layout, box, colours, text. */

const mono = 'font-family: var(--code-font-family);'

export const Shell = styled.div`
  display: flex; flex-direction: column; gap: 16px;
`

/** The header card, tinted with the error colour. */
export const Intro = styled.div`
  display: flex; flex-direction: column; gap: 8px; padding: 16px;
  border: 1px solid color-mix(in srgb, var(--color-error) 18%, var(--color-border)); border-radius: 10px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-error) 8%, transparent), transparent), var(--color-background);
`

export const TitleRow = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 12px;
`

export const Title = styled.div`
  color: var(--color-text); font-size: 16px; font-weight: 700; line-height: 1.3;
`

export const Badge = styled.span`
  flex: 0 0 auto; max-width: 45%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  padding: 4px 8px; border: 1px solid color-mix(in srgb, var(--color-error) 24%, var(--color-border)); border-radius: 999px;
  color: var(--color-error); background: color-mix(in srgb, var(--color-error) 8%, transparent);
  ${mono} font-size: 11px; line-height: 1.2;
`

export const Subtitle = styled.div`
  color: var(--color-text-2); font-size: 13px; line-height: 1.55; word-break: break-word;
`

export const Scroll = styled.div`
  max-height: min(58vh, 680px); overflow-y: auto; padding-right: 4px;
`

export const List = styled.div`
  display: flex; flex-direction: column; gap: 12px;
`

export const Detail = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

export const Label = styled.div`
  color: var(--color-text-2); font-size: 12px; font-weight: 600; letter-spacing: 0;
`

export const Value = styled.div`
  padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 8px;
  color: var(--color-text); background: color-mix(in srgb, var(--color-code-background) 82%, transparent);
  ${mono} font-size: 12px; word-break: break-word;
`

export const Stack = styled.div`
  padding: 12px; border: 1px solid color-mix(in srgb, var(--color-error) 28%, var(--color-border)); border-radius: 8px;
  background: color-mix(in srgb, var(--color-error) 7%, var(--color-background));
  pre {
    margin: 0; white-space: pre-wrap; word-break: break-word;
    color: var(--color-error); ${mono} font-size: 12px; line-height: 1.4;
  }
`

export const CutBadge = styled.span`
  margin-left: 8px; padding: 2px 6px; border-radius: 4px;
  color: var(--color-warning); background: var(--color-warning-bg, rgba(250, 173, 20, 0.1));
  font-size: 10px; font-weight: normal;
`
