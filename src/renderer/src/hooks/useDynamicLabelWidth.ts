import { useMemo } from 'react'

const FALLBACK_WIDTH = '170px'

/** Width in px of the widest label, measured in a hidden span with the page's font size. */
function widestLabel(labels: string[]): number {
  const probe = document.createElement('span')
  probe.style.cssText = 'visibility: hidden; position: absolute; white-space: nowrap;'
  probe.style.fontSize = getComputedStyle(document.body).fontSize ?? '14px'
  document.body.appendChild(probe)
  let widest = 0
  for (const label of labels) {
    probe.textContent = label
    widest = Math.max(widest, probe.offsetWidth)
  }
  probe.remove()
  return widest
}

/**
 * A CSS width for an antd Form label column that fits the longest of the (translated) `labels`
 * in the page's font size, plus `extraPadding` pixels.
 */
export function useDynamicLabelWidth(labels: string[], extraPadding = 40): string {
  return useMemo(
    () =>
      typeof window === 'undefined' || !labels?.length ? FALLBACK_WIDTH : `${widestLabel(labels) + extraPadding}px`,
    [labels, extraPadding]
  )
}
