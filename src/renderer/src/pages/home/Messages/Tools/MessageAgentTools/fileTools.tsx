/**
 * Cards of the tools that read or change files: Read, Write, Edit and MultiEdit.
 */
import CodeViewer from '@renderer/components/CodeViewer'
import { getLanguageByFilePath } from '@renderer/utils/code-language'
import { formatFileSize } from '@renderer/utils/file'
import type { TFunction } from 'i18next'
import ReactMarkdown from 'react-markdown'

import { truncateOutput } from '../shared/truncateOutput'
import ToolHeader from '../ToolHeader'
import { CutNote, EditListing, PendingSection, SkeletonValue } from './parts'
import type { EditArgs, MultiEditArgs, ReadArgs, ReadResult, ToolView, WriteArgs } from './types'

/** OpenCode appends <system-reminder> notes to file contents; they are not part of the file. */
const withoutReminders = (text: string) => text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')

/** The text that was read: the text parts of a part list joined, or the string itself. */
function readText(result?: ReadResult): string | null {
  if (!result) return null
  if (typeof result === 'string') return withoutReminders(result)
  return result
    .filter((part) => part.type === 'text')
    .map((part) => withoutReminders(part.text))
    .join('')
}

/** "n lines, size" of what was read. */
const readStats = (text: string, t: TFunction) =>
  `${t('message.tools.units.line', { count: text.split('\n').length })}, ${formatFileSize(new Blob([text]).size)}`

/** File read: the file name, line count and size in the header, the contents (markdown) inside. */
export function readView(args: ReadArgs | undefined, result: ReadResult | undefined, t: TFunction): ToolView {
  const text = readText(result)
  const shown = truncateOutput(text)
  return {
    key: 'Read',
    label: (
      <ToolHeader
        toolName="Read"
        params={<SkeletonValue value={args?.file_path?.split('/').pop()} width="120px" />}
        stats={text ? readStats(text, t) : undefined}
      />
    ),
    children: shown.data ? (
      <div>
        <ReactMarkdown>{shown.data}</ReactMarkdown>
        <CutNote result={shown} />
      </div>
    ) : (
      <PendingSection />
    )
  }
}

/** File write: the path in the header, the written content with line numbers inside. */
export const writeView = (args?: WriteArgs): ToolView => ({
  key: 'Write',
  label: <ToolHeader toolName="Write" params={<SkeletonValue value={args?.file_path} width="200px" />} />,
  children: args ? (
    <CodeViewer
      value={args.content ?? ''}
      language={getLanguageByFilePath(args.file_path ?? '')}
      maxHeight={240}
      expanded={false}
      options={LINE_NUMBERS}
    />
  ) : (
    <PendingSection />
  )
})

const LINE_NUMBERS = { lineNumbers: true }

/** Edit: the path in the header, the replaced and the new text inside, then what the tool said. */
export const editView = (args?: EditArgs, output?: string): ToolView => ({
  key: 'Edit',
  label: <ToolHeader toolName="Edit" params={args?.file_path} />,
  children: (
    <>
      <EditListing text={args?.old_string ?? ''} side="old" />
      <EditListing text={args?.new_string ?? ''} side="new" />
      {output}
    </>
  )
})

/** Several edits of one file, each as old and new text. */
export function multiEditView(args?: MultiEditArgs): ToolView {
  const replacements = Array.isArray(args?.edits) ? args.edits : []
  return {
    key: 'MultiEdit',
    label: <ToolHeader toolName="MultiEdit" params={args?.file_path} />,
    children: (
      <div>
        {replacements.map((replacement, at) => (
          <div key={at}>
            <EditListing text={replacement.old_string ?? ''} side="old" />
            <EditListing text={replacement.new_string ?? ''} side="new" />
          </div>
        ))}
      </div>
    )
  }
}
