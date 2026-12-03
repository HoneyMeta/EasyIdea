/**
 * Texts the Research Claw window shows, in the UI language. Some of the same words also go into what
 * the window sends to the AI (the scope, mode and skill lines of its context); those keep their own
 * wording in ResearchClawMiniView and are not taken from here.
 */
import i18n from '@renderer/i18n'
import type { ProjectModuleKey } from '@renderer/types'

import type { ResearchClawMode, ResearchClawSkillMode } from './researchClawMode'

type LabelKeys = { label: string; description: string }
type Label = { label: string; description: string }

const translate = (keys: LabelKeys): Label => ({ label: i18n.t(keys.label), description: i18n.t(keys.description) })

const MODE_KEYS: Record<ResearchClawMode, LabelKeys> = {
  chat: { label: 'openclaw.miniview.mode.chat.label', description: 'openclaw.miniview.mode.chat.description' },
  plan: { label: 'openclaw.miniview.mode.plan.label', description: 'openclaw.miniview.mode.plan.description' },
  full_process: {
    label: 'openclaw.miniview.mode.full_process.label',
    description: 'openclaw.miniview.mode.full_process.description'
  }
}

/** The modes of the switch under the composer, in their order. */
export const RESEARCH_CLAW_MODES = Object.keys(MODE_KEYS) as ResearchClawMode[]

/** Name and tooltip of a mode in the switch under the composer. */
export function getResearchClawModeText(mode: ResearchClawMode): Label {
  return translate(MODE_KEYS[mode])
}

const SKILL_MODE_KEYS: Record<ResearchClawSkillMode, LabelKeys> = {
  none: {
    label: 'openclaw.miniview.skill_mode.none.label',
    description: 'openclaw.miniview.skill_mode.none.description'
  },
  full_process_research: {
    label: 'openclaw.miniview.skill_mode.full_process_research.label',
    description: 'openclaw.miniview.skill_mode.full_process_research.description'
  }
}

/** The entries of the full-workflow menu in the window header, in their order. */
export function getResearchClawSkillModeOptions(): Array<Label & { key: ResearchClawSkillMode }> {
  return (Object.keys(SKILL_MODE_KEYS) as ResearchClawSkillMode[]).map((key) => ({
    key,
    ...translate(SKILL_MODE_KEYS[key])
  }))
}

/** The name of the selected full-workflow skill ("None" or "Full-workflow research"). */
export function getResearchClawSkillModeLabel(mode: ResearchClawSkillMode): string {
  return i18n.t(SKILL_MODE_KEYS[mode].label)
}

/**
 * The name of a session group or bound scope that is not a project: Global, System, or the group of
 * sessions whose project was deleted. Undefined for project and folder groups, which show their name.
 */
export function getResearchClawScopeLabel(scope: string): string | undefined {
  if (scope === 'global') return i18n.t('openclaw.scope.global')
  if (scope === 'system') return i18n.t('openclaw.scope.system')
  if (scope === 'deleted') return i18n.t('openclaw.scope.deleted')
  return undefined
}

const QUICK_NAV_MODULE_KEYS: Array<LabelKeys & { moduleKey: ProjectModuleKey }> = (
  ['idea', 'coding', 'writing', 'report', 'references', 'datahub'] as const
).map((moduleKey) => ({
  moduleKey,
  label: `openclaw.miniview.quick_nav_modules.${moduleKey}.label`,
  description: `openclaw.miniview.quick_nav_modules.${moduleKey}.description`
}))

/** The modules the quick navigation offers for a project. */
export function getResearchClawQuickNavModules(): Array<Label & { moduleKey: ProjectModuleKey }> {
  return QUICK_NAV_MODULE_KEYS.map(({ moduleKey, ...keys }) => ({ moduleKey, ...translate(keys) }))
}

/** Tooltip of the "Current location" chip, for the global, system or current-page scope. */
export function getResearchClawStayTooltip(options: {
  scope: 'global' | 'system' | 'currentStay'
  /** Where the user is in the main window ('' when unknown). */
  currentStayLabel: string
  route?: string
}): string {
  const { scope, currentStayLabel } = options
  const switchBack = currentStayLabel
    ? i18n.t('openclaw.miniview.stay_tooltip.switch_back', { label: currentStayLabel })
    : ''
  const lines =
    scope === 'global'
      ? [
          i18n.t('openclaw.miniview.stay_tooltip.location', { label: i18n.t('openclaw.scope.global') }),
          i18n.t('openclaw.miniview.stay_tooltip.global_hint'),
          switchBack
        ]
      : scope === 'system'
        ? [
            i18n.t('openclaw.miniview.stay_tooltip.location', { label: i18n.t('openclaw.scope.system') }),
            i18n.t('openclaw.miniview.stay_tooltip.system_hint'),
            switchBack
          ]
        : [
            i18n.t('openclaw.miniview.stay_tooltip.location', { label: currentStayLabel }),
            i18n.t('openclaw.miniview.stay_tooltip.open_hint'),
            options.route || ''
          ]
  return lines.filter(Boolean).join('\n')
}

/**
 * The greeting shown in an empty Research Claw conversation. `projects` (names) and `latex` are what
 * the window found; without `projects` (they could not be read) the middle sentences are left out.
 */
export function getResearchClawWelcomeMessage(options: {
  name: string
  projects?: string[]
  latex?: { name: string; version: string } | null
}): string {
  const sentences = [
    i18n.t('openclaw.miniview.welcome.greeting', {
      name: options.name.trim() || i18n.t('openclaw.miniview.welcome.default_name')
    })
  ]
  if (options.projects) {
    sentences.push(
      options.latex
        ? i18n.t('openclaw.miniview.welcome.latex_found', { name: options.latex.name, version: options.latex.version })
        : i18n.t('openclaw.miniview.welcome.latex_missing')
    )
    const names = options.projects.map((project) => project || i18n.t('openclaw.miniview.welcome.unnamed_project'))
    sentences.push(
      names.length > 0
        ? i18n.t('openclaw.miniview.welcome.projects', {
            list: names.join(i18n.t('openclaw.miniview.welcome.list_separator'))
          })
        : i18n.t('openclaw.miniview.welcome.no_projects')
    )
  }
  sentences.push(i18n.t('openclaw.miniview.welcome.closing'))
  // Chinese sentences follow each other directly; the other languages put a space between them
  return sentences.join(i18n.language?.startsWith('zh') ? '' : ' ')
}
