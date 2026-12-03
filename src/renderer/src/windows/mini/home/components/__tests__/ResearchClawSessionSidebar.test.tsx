import i18n from '@renderer/i18n'
import type { ResearchClawSessionHistoryGroup } from '@renderer/services/ResearchClawSessionHistoryService'
import type { ResearchClawTopicSummary } from '@renderer/services/ResearchClawSharedSession'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import ResearchClawSessionSidebar from '../ResearchClawSessionSidebar'

/** A group as ResearchClawSessionHistoryService builds it, with its stored (Chinese) label. */
function group(
  scope: ResearchClawSessionHistoryGroup<ResearchClawTopicSummary>['scope'],
  label: string,
  canCreateSession = true
): ResearchClawSessionHistoryGroup<ResearchClawTopicSummary> {
  return { canCreateSession, items: [], key: scope, label, scope, updatedAtMs: 0 }
}

function renderSidebar() {
  const noop = vi.fn()
  render(
    <ResearchClawSessionSidebar
      groups={[
        group('deleted', '已删除项目', false),
        group('project', '铸件缺陷检测'),
        group('global', '全局'),
        group('system', '系统')
      ]}
      pinned={[]}
      onCancelDelete={noop}
      onConfirmDelete={noop}
      onCreateSessionInGroup={noop}
      onDeleteSession={noop}
      onImportSessionInGroup={noop}
      onSelectTopic={noop}
      onRenameSession={noop}
      onTogglePin={noop}
    />
  )
}

describe('Research Claw session groups', () => {
  let previousLanguage: string

  beforeAll(() => {
    previousLanguage = i18n.language
  })

  afterEach(() => cleanup())

  afterAll(async () => {
    await i18n.changeLanguage(previousLanguage)
  })

  it('name Global, System and deleted projects in the English UI, and projects by their name', async () => {
    await act(async () => void (await i18n.changeLanguage('en-US')))
    renderSidebar()
    for (const name of ['Deleted projects', 'Global', 'System', '铸件缺陷检测']) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
    for (const name of ['已删除项目', '全局', '系统']) expect(screen.queryByText(name)).toBeNull()
    expect(screen.getByLabelText('Import session into Deleted projects')).toBeInTheDocument()
    expect(screen.getByLabelText('Start a new conversation in 铸件缺陷检测')).toBeInTheDocument()
  })

  it('keep the Chinese names in the Chinese UI', async () => {
    await act(async () => void (await i18n.changeLanguage('zh-CN')))
    renderSidebar()
    for (const name of ['已删除项目', '全局', '系统']) expect(screen.getByText(name)).toBeInTheDocument()
  })
})
