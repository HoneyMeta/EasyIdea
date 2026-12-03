import { loggerService } from '@logger'

const log = loggerService.withContext('utils/dom')

/** Chromium also accepts `container` to limit which ancestors scroll. */
type ChromiumScrollOptions = ScrollIntoViewOptions & { container?: 'all' | 'nearest' }

const CENTERED: ScrollIntoViewOptions = { behavior: 'smooth', block: 'center', inline: 'nearest' }

/** `element.scrollIntoView`, centred and smooth by default; a missing element is logged and ignored. */
export const scrollIntoView = (target: HTMLElement, options?: ChromiumScrollOptions): void => {
  if (!target) {
    log.warn('[scrollIntoView] Unexpected falsy element. Do nothing as fallback.')
    return
  }
  target.scrollIntoView(options ?? CENTERED)
}

/**
 * Centres `element` vertically inside `scrollContainer` by scrolling only
 * that container. Without a container, or when it cannot scroll, falls back
 * to {@link scrollIntoView}.
 */
export const scrollElementIntoView = (
  target: HTMLElement,
  box?: HTMLElement | null,
  behavior: ScrollBehavior = 'smooth'
): void => {
  const scrollable = !!box && (box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth)
  if (!box || !scrollable) {
    scrollIntoView(target, { ...CENTERED, behavior })
    return
  }
  const rect = target.getBoundingClientRect()
  const offsetInBox = rect.top - box.getBoundingClientRect().top + box.scrollTop
  const top = offsetInBox - Math.max(0, box.clientHeight - rect.height) / 2
  box.scrollTo({ top: Math.max(0, top), behavior })
}
