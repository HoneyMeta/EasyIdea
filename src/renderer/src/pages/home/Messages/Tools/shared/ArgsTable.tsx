/**
 * Key/value tables for a tool call's arguments or result: one row per field (an array is one
 * "arguments" row), values as text (objects as JSON). While arguments stream in, a placeholder row
 * stands for the fields still to come.
 */
import { SkeletonSpan } from '@renderer/components/Skeleton/InlineSkeleton'
import styled from 'styled-components'

export type Fields = Record<string, unknown> | unknown[]

export function formatArgValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return value
    case 'number':
    case 'boolean':
      return String(value)
    case 'undefined':
      return ''
    default:
      return value === null ? 'null' : JSON.stringify(value)
  }
}

export const argRows = (fields: Fields): Array<[string, unknown]> =>
  Array.isArray(fields) ? [['arguments', fields]] : Object.entries(fields)

const PLACEHOLDER_WIDTHS = { name: '60px', value: '120px' }

/** The rows of a table, with a placeholder row at the end while more fields are expected. */
export function ArgRows({ rows, streaming = false }: { rows: Array<[string, unknown]>; streaming?: boolean }) {
  return (
    <FieldTable>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <FieldName>{name}</FieldName>
            <FieldValue>{formatArgValue(value)}</FieldValue>
          </tr>
        ))}
        {streaming && (
          <tr>
            <FieldName>
              <SkeletonSpan width={PLACEHOLDER_WIDTHS.name} />
            </FieldName>
            <FieldValue>
              <SkeletonSpan width={PLACEHOLDER_WIDTHS.value} />
            </FieldValue>
          </tr>
        )}
      </tbody>
    </FieldTable>
  )
}

/** A titled table of fields; nothing for empty fields unless more are streaming in. */
export function ToolArgsTable(props: { args?: Fields | null; title?: string; isStreaming?: boolean }) {
  if (!props.args) return null
  const rows = argRows(props.args)
  if (rows.length === 0 && !props.isStreaming) return null
  return (
    <FieldsBlock>
      {props.title && <FieldsTitle>{props.title}</FieldsTitle>}
      <ArgRows rows={rows} streaming={props.isStreaming} />
    </FieldsBlock>
  )
}

export const FieldsBlock = styled.div`
  padding: 8px 12px; font-family: var(--font-family-mono, monospace); font-size: 12px; line-height: 1.5;
`

export const FieldsTitle = styled.div`
  margin-bottom: 8px; font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--color-text-3);
`

const FieldTable = styled.table`
  width: 100%; max-width: 100%; min-width: 0; border-collapse: collapse; table-layout: fixed;
`

const FieldName = styled.td`
  width: 132px; max-width: 36%; padding: 4px 8px 4px 0; vertical-align: top;
  color: var(--color-primary); font-weight: 500;
  white-space: normal; overflow-wrap: anywhere; word-break: break-word;
`

const FieldValue = styled.td`
  min-width: 0; padding: 4px 0; color: var(--color-text);
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;
`

/** The result part of a card, under the arguments. */
export const ResultBlock = styled.div`
  padding: 8px 12px; border-top: 1px solid var(--color-border);
`
