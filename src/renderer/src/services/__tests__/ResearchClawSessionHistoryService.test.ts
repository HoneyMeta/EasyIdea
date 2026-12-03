/**
 * Grouping of the ResearchClaw session list. OpenCode tags every session with its own project id (a hash of
 * the repository, or "global"), which is not an EasyIdea project: the list once showed such a hash as a
 * group name.
 */
import { describe, expect, it } from 'vitest'

import {
  buildResearchClawSessionHistoryGroups,
  type ResearchClawHistoryTopicLike
} from '../ResearchClawSessionHistoryService'
import type { ResearchClawSessionMetadata } from '../ResearchClawSessionMetadataService'

const OPENCODE_PROJECT_HASH = '4b0ea68d7af9a6031a7ffda7ad66e0f8f22f8a3b'
const project = { id: 'p-1', name: 'Casting defects', dataPath: 'F:/data/Projects/casting' }

const topic = (overrides: Partial<ResearchClawHistoryTopicLike>): ResearchClawHistoryTopicLike => ({
  id: 'ses_1',
  name: 'A session',
  updatedAt: '2026-11-29T08:00:00.000Z',
  ...overrides
})

const groupOf = (overrides: Partial<ResearchClawHistoryTopicLike>, projects = [project]) => {
  const { groups } = buildResearchClawSessionHistoryGroups([topic(overrides)], undefined, {
    projects,
    projectsLoaded: true
  })
  return groups.find((group) => group.items.length > 0)
}

describe('buildResearchClawSessionHistoryGroups', () => {
  it('never names a group after OpenCode’s own project hash', () => {
    const group = groupOf({ sessionProjectID: OPENCODE_PROJECT_HASH, sessionDirectory: 'F:/work/thesis-code' })

    expect(group?.label).not.toBe(OPENCODE_PROJECT_HASH)
    expect(group?.label).toBe('thesis-code')
    expect(group?.scope).toBe('directory')
  })

  it('still groups by the EasyIdea project when the session id names one', () => {
    const group = groupOf({ sessionProjectID: project.id, sessionDirectory: project.dataPath })

    expect(group?.label).toBe('Casting defects')
    expect(group?.key).toBe('project:p-1')
  })

  it('uses the bound project name the session carries', () => {
    const group = groupOf({
      sessionProjectID: 'p-gone',
      researchClawMetadata: { boundProjectName: 'Old project' } as ResearchClawSessionMetadata
    })

    expect(group?.label).toBe('Old project')
  })
})
