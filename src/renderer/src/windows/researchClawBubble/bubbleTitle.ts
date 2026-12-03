import i18n from '@renderer/i18n'

/** What the floating ball or pet shows the AI doing; 'jumping' is the short celebration after a task. */
export type PetActivityState = 'idle' | 'running' | 'review' | 'waiting' | 'failed' | 'jumping'

/** The tooltip's note on what the AI is doing (appended to the left/right-click hint). */
const ACTIVITY_HINT_KEYS: Partial<Record<PetActivityState, string>> = {
  running: 'desktopPet.bubble.activity.running',
  review: 'desktopPet.bubble.activity.review',
  waiting: 'desktopPet.bubble.activity.waiting',
  failed: 'desktopPet.bubble.activity.failed'
}

/** The bubble's tooltip in the UI language: how to open ResearchClaw, where it is, what the AI does. */
export function bubbleTitle(activityState: PetActivityState, currentStayLabel?: string | null): string {
  const activityKey = ACTIVITY_HINT_KEYS[activityState]
  const activity = activityKey ? i18n.t(activityKey) : ''
  return currentStayLabel
    ? i18n.t('desktopPet.bubble.titleWithStay', { place: currentStayLabel, activity })
    : i18n.t('desktopPet.bubble.title', { activity })
}
