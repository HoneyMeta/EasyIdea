import { extractOpenCodeToolDiffEntries } from '@renderer/utils/opencodeToolMetadata'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

function limitDiff(diff: string, t: (key: string, options?: Record<string, unknown>) => string, maxLines = 24): string {
  const lines = diff.split('\n')
  if (lines.length <= maxLines) {
    return diff
  }
  return `${lines.slice(0, maxLines).join('\n')}
${t('home.tool_file_changes.more_lines', { num: lines.length - maxLines })}`
}

export default function ToolFileChangesNotice({
  input,
  output,
  providerMetadata,
  toolName
}: {
  input?: Record<string, unknown> | string
  output?: unknown
  providerMetadata?: Record<string, unknown>
  toolName?: string
}) {
  const { t } = useTranslation()
  const entries = useMemo(
    () => extractOpenCodeToolDiffEntries({ input, output, providerMetadata, toolName }),
    [input, output, providerMetadata, toolName]
  )

  if (entries.length === 0) {
    return null
  }

  return (
    <div className="mb-2 rounded-md border border-border bg-background px-3 py-2" data-testid="tool-file-changes">
      <div className="mb-2 font-medium text-foreground text-xs">{t('home.tool_file_changes.title')}</div>
      <div className="space-y-2">
        {entries.map((entry) => (
          <div key={entry.id} className="rounded-sm bg-foreground-50 px-2 py-1 dark:bg-foreground-100">
            <div className="font-medium text-foreground text-xs">{entry.title}</div>
            <div className="break-all text-foreground-700 text-xs dark:text-foreground-500">{entry.path}</div>
            {entry.diff ? (
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap rounded bg-black/5 p-2 text-[11px] leading-5 dark:bg-white/5">
                {limitDiff(entry.diff, t)}
              </pre>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  )
}
