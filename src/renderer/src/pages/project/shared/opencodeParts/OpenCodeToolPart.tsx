import PersistedToolOutputNotice from '@renderer/pages/home/Messages/Tools/MessageAgentTools/PersistedToolOutputNotice'
import ToolFileChangesNotice from '@renderer/pages/home/Messages/Tools/MessageAgentTools/ToolFileChangesNotice'
import { truncateOutput } from '@renderer/pages/home/Messages/Tools/shared/truncateOutput'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import styled from 'styled-components'

import type { OpenCodeToolMessagePart } from '../../plan-mode/openCodeMessageParts'
import GroundedAnswerCard, { parseGroundedAnswerOutput } from './GroundedAnswerCard'
import {
  DiagnosticList,
  DiagnosticRow,
  DiffSection,
  DiffTitle,
  ErrorText,
  LoadedList,
  LoadedPath,
  MetaItem,
  MetaList,
  RichText,
  Section,
  SectionTitle,
  TodoContent,
  TodoItemRow,
  TodoList,
  TodoStatus,
  TruncateNote
} from './OpenCodeBlockTool'
import OpenCodeCompactEventRow from './OpenCodeCompactEventRow'
import OpenCodeDiffView, { DiffChangeBadge, type DiffStats, diffStats } from './OpenCodeDiffView'
import { isSubagentTaskPart } from './subagents/subagentModel'
import SubagentTaskCard from './subagents/SubagentTaskCard'
import {
  extractDiagnostics,
  extractDiffBlocks,
  extractErrorText,
  extractLoadedPaths,
  extractOutputText,
  extractPersistedOutput,
  extractTodoItems,
  getBashCommand,
  getBashExitCode,
  getEasyIdeaDomainToolBaseName,
  getToolInput,
  getToolPath,
  getToolSummary,
  stripAnsi,
  toText
} from './utils'
import WeeklyDigestSavedCard, { parseWeeklyDigestSavedOutput } from './WeeklyDigestSavedCard'

const BASH_TOOLS = new Set(['Bash', 'BashOutput'])

function isBashTool(name?: string): boolean {
  return Boolean(name && BASH_TOOLS.has(name))
}

function sumDiffStats(diffs: string[]): DiffStats {
  return diffs.reduce<DiffStats>(
    (acc, diff) => {
      const stats = diffStats(diff)
      return { additions: acc.additions + stats.additions, deletions: acc.deletions + stats.deletions }
    },
    { additions: 0, deletions: 0 }
  )
}

function BashOutput({ part, text }: { part: OpenCodeToolMessagePart; text: string }) {
  const command = getBashCommand(part)
  const exitCode = getBashExitCode(part)
  const cleaned = stripAnsi(toText(text))
  return (
    <Terminal>
      {command ? <TerminalCommand>$ {command}</TerminalCommand> : null}
      {cleaned ? <TerminalOutput>{cleaned}</TerminalOutput> : null}
      {typeof exitCode === 'number' ? <TerminalExit $error={exitCode !== 0}>exit code {exitCode}</TerminalExit> : null}
    </Terminal>
  )
}

function getToolStatusText(t: TFunction, status: OpenCodeToolMessagePart['status']): string {
  const map: Record<OpenCodeToolMessagePart['status'], string> = {
    done: t('moduleChat.tool.status.done'),
    error: t('moduleChat.tool.status.error'),
    running: t('moduleChat.tool.status.running')
  }
  return map[status]
}

function MarkdownContent({ text, t }: { text: string; t: TFunction }) {
  const truncated = truncateOutput(text)
  return (
    <>
      <RichText>
        <ReactMarkdown>{truncated.data}</ReactMarkdown>
      </RichText>
      {truncated.isTruncated ? (
        <TruncateNote>
          {t('moduleChat.tool.truncatedChars', { num: truncated.originalLength.toLocaleString() })}
        </TruncateNote>
      ) : null}
    </>
  )
}

function buildToolDetails(part: OpenCodeToolMessagePart, t: TFunction) {
  const filePath = getToolPath(part)
  const outputText = extractOutputText(part, 100)
  const errorText = extractErrorText(part)
  const loadedPaths = extractLoadedPaths(part)
  const diffBlocks = extractDiffBlocks(part)
  const diagnostics = extractDiagnostics(part)
  const todoItems = extractTodoItems(part)
  const persistedOutput = extractPersistedOutput(part)
  const webUrl =
    part.toolName === 'WebFetch' && typeof getToolInput(part).url === 'string'
      ? String(getToolInput(part).url).trim()
      : ''

  const hasDetails =
    Boolean(filePath) ||
    Boolean(outputText) ||
    Boolean(errorText) ||
    Boolean(webUrl) ||
    loadedPaths.length > 0 ||
    diffBlocks.length > 0 ||
    diagnostics.length > 0 ||
    todoItems.length > 0 ||
    Boolean(persistedOutput)

  if (!hasDetails) {
    return undefined
  }

  return (
    <>
      <MetaList>
        <MetaItem>{part.toolName || 'Tool'}</MetaItem>
        <MetaItem>{getToolStatusText(t, part.status)}</MetaItem>
        {filePath ? <MetaItem>{filePath}</MetaItem> : null}
      </MetaList>
      <ToolFileChangesNotice
        input={part.input}
        output={part.output}
        providerMetadata={part.providerMetadata}
        toolName={part.toolName}
      />
      {persistedOutput ? <PersistedToolOutputNotice persistedOutput={persistedOutput} /> : null}
      {loadedPaths.length > 0 ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.loaded')}</SectionTitle>
          <LoadedList>
            {loadedPaths.map((path) => (
              <LoadedPath key={path}>{path}</LoadedPath>
            ))}
          </LoadedList>
        </Section>
      ) : null}
      {todoItems.length > 0 ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.todo')}</SectionTitle>
          <TodoList>
            {todoItems.map((item, index) => (
              <TodoItemRow key={`${item.status}-${index}`}>
                <TodoStatus>{item.status}</TodoStatus>
                <TodoContent>{item.content}</TodoContent>
              </TodoItemRow>
            ))}
          </TodoList>
        </Section>
      ) : null}
      {diffBlocks.length > 0 ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.diff')}</SectionTitle>
          {diffBlocks.map((block) => {
            const stats = diffStats(block.diff)
            return (
              <DiffSection key={block.id}>
                <DiffTitleRow>
                  <DiffTitle>{block.title}</DiffTitle>
                  <DiffChangeBadge additions={stats.additions} deletions={stats.deletions} />
                </DiffTitleRow>
                <OpenCodeDiffView diff={block.diff} />
              </DiffSection>
            )
          })}
        </Section>
      ) : null}
      {diagnostics.length > 0 ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.diagnostics')}</SectionTitle>
          <DiagnosticList>
            {diagnostics.map((diagnostic, index) => (
              <DiagnosticRow key={`${diagnostic}-${index}`}>{diagnostic}</DiagnosticRow>
            ))}
          </DiagnosticList>
        </Section>
      ) : null}
      {part.status === 'error' ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.error')}</SectionTitle>
          <ErrorText>{errorText}</ErrorText>
        </Section>
      ) : null}
      {webUrl ? (
        <Section>
          <SectionTitle>
            {part.toolName === 'WebSearch' ? t('moduleChat.tool.section.search') : t('moduleChat.tool.section.link')}
          </SectionTitle>
          <WebLink href={webUrl} target="_blank" rel="noreferrer noopener">
            {webUrl}
          </WebLink>
        </Section>
      ) : null}
      {part.status !== 'error' && outputText ? (
        <Section>
          <SectionTitle>{t('moduleChat.tool.section.output')}</SectionTitle>
          {isBashTool(part.toolName) ? (
            <BashOutput part={part} text={outputText} />
          ) : (
            <MarkdownContent text={outputText} t={t} />
          )}
        </Section>
      ) : null}
    </>
  )
}

export default function OpenCodeToolPart({ part }: { part: OpenCodeToolMessagePart }) {
  // 子 Agent（task 工具）：显示为可点开的卡片，见 subagents/SubagentTaskCard
  if (isSubagentTaskPart(part)) {
    return <SubagentTaskCard part={part} />
  }

  return <OpenCodeGenericToolPart part={part} />
}

function OpenCodeGenericToolPart({ part }: { part: OpenCodeToolMessagePart }) {
  const { t } = useTranslation()
  const details = buildToolDetails(part, t)

  // Surface a +N -M change badge next to the title for edit/write/patch tools, so the
  // size of a change is visible without expanding the row (mirrors Desktop).
  const total = sumDiffStats(extractDiffBlocks(part).map((block) => block.diff))
  const titleBadge =
    total.additions || total.deletions ? (
      <DiffChangeBadge additions={total.additions} deletions={total.deletions} />
    ) : undefined

  const row = (
    <OpenCodeCompactEventRow
      defaultCollapsed
      details={details}
      status={part.status}
      subtitle={getToolStatusText(t, part.status)}
      title={getToolSummary(part) || part.toolName || t('moduleChat.tool.fallbackTitle')}
      titleBadge={titleBadge}
    />
  )

  const domainToolName = getEasyIdeaDomainToolBaseName(part.toolName || '')

  // 本周进展保存后：复制、打开文件、发到一秒报告
  const savedDigest = domainToolName === 'project_weekly_digest_save' ? parseWeeklyDigestSavedOutput(part) : null
  if (savedDigest) {
    return (
      <>
        {row}
        <WeeklyDigestSavedCard payload={savedDigest} />
      </>
    )
  }

  // 文献库问答：答案和可点击的出处直接显示在对话里
  const groundedAnswer = domainToolName === 'references_grounded_answer' ? parseGroundedAnswerOutput(part) : null
  if (groundedAnswer) {
    return (
      <>
        {row}
        <GroundedAnswerCard payload={groundedAnswer} />
      </>
    )
  }

  return row
}

const Terminal = styled.div`
  display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 6px;
  background: var(--color-bg-3); border: 1px solid var(--color-border);
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 11px;
  line-height: 1.5;
`

const TerminalCommand = styled.div`
  color: var(--color-success, #22c55e); white-space: pre-wrap; word-break: break-word;
`

const TerminalOutput = styled.pre`
  margin: 0; max-height: 260px; overflow: auto; white-space: pre-wrap; word-break: break-word;
  color: var(--color-text-1);
`

const TerminalExit = styled.div<{ $error: boolean }>`
  align-self: flex-start; padding: 1px 8px; border-radius: 999px; font-size: 10px;
  color: ${({ $error }) => ($error ? 'var(--color-error)' : 'var(--color-text-3)')};
  background: ${({ $error }) =>
    $error ? 'color-mix(in srgb, var(--color-error) 14%, transparent)' : 'var(--color-bg-2)'};
`

const DiffTitleRow = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
`

const WebLink = styled.a`
  color: var(--color-primary); font-size: 12px; word-break: break-all; text-decoration: none;

  &:hover { text-decoration: underline; }
`
