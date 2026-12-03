/**
 * Cards of the tools that run something: a shell command (Bash), a sub-agent (Task) and a skill.
 */
import type { TFunction } from 'i18next'
import ReactMarkdown from 'react-markdown'

import { truncateOutput } from '../shared/truncateOutput'
import ToolHeader from '../ToolHeader'
import { CLASSES, CutNote, OutputSection, PendingSection, Section, SkeletonValue } from './parts'
import type { ShellArgs, SkillArgs, SubAgentArgs, TextPart, ToolView } from './types'

/** Longest command line shown in the header when the call has no description. */
const SUMMARY_LIMIT = 80

/** The first line of the command, cut to the header's length. */
function commandSummary(command?: string): string {
  const firstLine = (command ?? '').trim().split(/\r?\n/, 1)[0] ?? ''
  return firstLine.length > SUMMARY_LIMIT ? `${firstLine.slice(0, SUMMARY_LIMIT)}…` : firstLine
}

const wrappedCode = (text: string) => <code className={CLASSES.wrappedCode}>{text}</code>

/** Shell command: its description in the header (OpenCode 1.18+ sends none: the command's first line). */
export function bashView(args: ShellArgs | undefined, output: string | undefined, t: TFunction): ToolView {
  const summary = args?.description?.trim() || commandSummary(args?.command)
  return {
    key: 'Bash',
    label: <ToolHeader toolName="Bash" params={<SkeletonValue value={summary} width="150px" />} />,
    children: (
      <div className={CLASSES.stack}>
        {args?.command && (
          <Section label={t('message.tools.sections.command')} boxClass={CLASSES.inputBox}>
            {wrappedCode(args.command)}
          </Section>
        )}
        <OutputSection label={t('message.tools.sections.output')} result={truncateOutput(output)} />
      </div>
    )
  }
}

/** Sub-agent: its description in the header, the prompt and the agent's answers (markdown) inside. */
export function taskView(args: SubAgentArgs | undefined, output: TextPart[] | undefined, t: TFunction): ToolView {
  const answers = Array.isArray(output) ? output : []
  const answer = truncateOutput(answers.map((part) => part.text).join('\n\n'))
  return {
    key: 'Task',
    label: <ToolHeader toolName="Task" params={<SkeletonValue value={args?.description} width="150px" />} />,
    children: (
      <div className={CLASSES.stack}>
        {args?.prompt && (
          <Section label={t('message.tools.sections.prompt')} boxClass={`${CLASSES.inputBox} text-sm`}>
            <ReactMarkdown>{args.prompt}</ReactMarkdown>
          </Section>
        )}
        {answers.length > 0 ? (
          <Section label={t('message.tools.sections.output')} boxClass={CLASSES.answerBox}>
            <ReactMarkdown>{answer.data}</ReactMarkdown>
            <CutNote result={answer} />
          </Section>
        ) : (
          <PendingSection />
        )}
      </div>
    )
  }
}

/** Skill: the skill's name in the header, its arguments and output inside. */
export function skillView(args: SkillArgs | undefined, output: string | undefined, t: TFunction): ToolView {
  return {
    key: 'Skill',
    label: <ToolHeader toolName="Skill" params={<SkeletonValue value={args?.skill} width="150px" />} />,
    children: (
      <div className={CLASSES.stack}>
        {args?.args && (
          <Section label={t('message.tools.sections.args')} boxClass={CLASSES.inputBox}>
            {wrappedCode(args.args)}
          </Section>
        )}
        <OutputSection label={t('message.tools.sections.output')} result={truncateOutput(output)} />
      </div>
    )
  }
}
