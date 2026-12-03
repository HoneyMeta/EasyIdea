/**
 * Building blocks of the OpenCode tool cards: placeholders while a call's arguments stream in, the
 * note under cut-off output, labelled sections (a command, a prompt, the output) and the old/new
 * listings of an edit. The class names are Tailwind's.
 */
import { DotsThree } from '@phosphor-icons/react'
import { SkeletonSpan } from '@renderer/components/Skeleton/InlineSkeleton'
import { formatFileSize } from '@renderer/utils/file'
import type { ReactNode } from 'react'
import { createContext, use } from 'react'
import { useTranslation } from 'react-i18next'

import type { TruncateResult } from '../shared/truncateOutput'

export const CLASSES = {
  stack: 'flex flex-col gap-3',
  sectionLabel: 'mb-1 font-medium text-muted-foreground text-xs',
  inputBox: 'max-h-40 overflow-y-auto rounded-md bg-muted/50 p-2',
  outputBox: 'max-h-60 overflow-y-auto rounded-md bg-muted/30 p-2',
  answerBox: 'rounded-md bg-muted/30 p-2',
  wrappedCode: 'whitespace-pre-wrap break-all font-mono text-xs',
  outputText: 'whitespace-pre-wrap font-mono text-xs',
  cutNote: 'mt-2 flex items-center gap-1 text-muted-foreground text-xs',
  cutSize: 'rounded bg-muted px-1.5 py-0.5 font-mono',
  editLine: 'flex hover:bg-default-100/50 dark:hover:bg-default-900/50',
  editNumber: 'mr-3 min-w-[2rem] select-none text-right opacity-50'
}

/** True while the call is still running; set by the card around its renderer. */
export const StreamingContext = createContext(false)

interface PlaceholderProps {
  value: ReactNode
  width?: string
  /** Shown instead once the call is over without a value. */
  fallback?: ReactNode
}

/** The value; while the call runs and there is none yet, a placeholder bar of `width`. */
export function SkeletonValue({ value, width = '60px', fallback }: PlaceholderProps) {
  const streaming = use(StreamingContext)
  if (value !== undefined && value !== null && value !== '') return <>{value}</>
  return streaming ? <SkeletonSpan width={width} /> : <>{fallback ?? ''}</>
}

/** A placeholder for a whole section that has no content yet. */
export const PendingSection = () => <SkeletonValue value={null} width="100%" fallback={null} />

/** "… KB" note under output that was cut. */
export function TruncatedIndicator(props: { originalLength: number }) {
  const { t } = useTranslation()
  const size = formatFileSize(props.originalLength)
  return (
    <div className={CLASSES.cutNote}>
      <DotsThree size={14} />
      <span className={CLASSES.cutSize}>{t('message.tools.truncated', { defaultValue: size, size })}</span>
    </div>
  )
}

/** The cut-off note when `result` was cut. */
export const CutNote = ({ result }: { result: TruncateResult }) =>
  result.isTruncated ? <TruncatedIndicator originalLength={result.originalLength} /> : null

/** A labelled box around `children`. */
export function Section(props: { label: string; boxClass: string; children: ReactNode }) {
  return (
    <div>
      <div className={CLASSES.sectionLabel}>{props.label}</div>
      <div className={props.boxClass}>{props.children}</div>
    </div>
  )
}

/** Labelled output in a pre, with the cut-off note; the section placeholder when there is none yet. */
export function OutputSection({ label, result }: { label: string; result: TruncateResult }) {
  if (!result.data) return <PendingSection />
  return (
    <div>
      <div className={CLASSES.sectionLabel}>{label}</div>
      <div className={CLASSES.outputBox}>
        <pre className={CLASSES.outputText}>{result.data}</pre>
      </div>
      <CutNote result={result} />
    </div>
  )
}

/** Plain output text with the cut-off note. */
export const PlainOutput = ({ result }: { result: TruncateResult }) => (
  <div>
    <div>{result.data}</div>
    <CutNote result={result} />
  </div>
)

const SIDES = {
  old: { colour: 'text-danger-600 dark:text-danger-400', marker: '-', strike: 'line-through' },
  new: { colour: 'text-success-600 dark:text-success-400', marker: '+', strike: false }
} as const

/** Numbered lines of an edit's old (struck through, red) or new (green) text. */
export function EditListing({ text, side }: { text: string; side: keyof typeof SIDES }) {
  const { colour, marker, strike } = SIDES[side]
  return (
    <pre className={`${CLASSES.outputText} ${colour}`}>
      {text.split('\n').map((line, at) => (
        <div key={at} className={CLASSES.editLine}>
          <span className={CLASSES.editNumber}>
            {marker}
            {at + 1}
          </span>
          <span className={`flex-1 ${strike}`}>{line || ' '}</span>
        </div>
      ))}
    </pre>
  )
}
