/**
 * Cards of the tools that look things up: Grep and Glob in the project, WebSearch and WebFetch on the
 * web. The header shows what was asked and how many lines, files or results came back.
 */
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'

import { countLines, truncateOutput } from '../shared/truncateOutput'
import ToolHeader from '../ToolHeader'
import { PlainOutput } from './parts'
import type { GlobArgs, GrepArgs, ToolView, WebFetchArgs, WebSearchArgs } from './types'

type Unit = 'line' | 'file' | 'result'

/** "n lines/files/results" for the output (message.tools.units.*); nothing without output. */
const countOf = (output: string | undefined, unit: Unit, t: TFunction) =>
  output ? t(`message.tools.units.${unit}`, { count: countLines(output) }) : undefined

/** A lookup card: header with the query and the count, the raw output inside. */
function lookupView(name: string, query: ReactNode, output: string | undefined, stats?: string): ToolView {
  return {
    key: name,
    label: <ToolHeader toolName={name} params={query} stats={stats} />,
    children: <PlainOutput result={truncateOutput(output)} />
  }
}

export function grepView(args: GrepArgs | undefined, output: string | undefined, t: TFunction): ToolView {
  const mode = args?.output_mode
  const query = (
    <>
      {args?.pattern}
      {mode && <span className="ml-1">({mode})</span>}
    </>
  )
  return lookupView('Grep', query, output, countOf(output, 'line', t))
}

export const globView = (args: GlobArgs | undefined, output: string | undefined, t: TFunction) =>
  lookupView('Glob', args?.pattern, output, countOf(output, 'file', t))

export const webSearchView = (args: WebSearchArgs | undefined, output: string | undefined, t: TFunction) =>
  lookupView('WebSearch', args?.query, output, countOf(output, 'result', t))

export const webFetchView = (args: WebFetchArgs | undefined, output: string | undefined) =>
  lookupView('WebFetch', args?.url, output)
