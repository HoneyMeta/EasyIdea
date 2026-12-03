import { PointerSensor } from '@dnd-kit/core'

/** Popups render into portals outside the list; pressing inside them must not drag the item. */
const POPUP_SELECTOR = ['.ant-dropdown', '.ant-select-dropdown', '.ant-popover', '.ant-tooltip', '.ant-modal'].join(',')

/** Whether a pointer press on `target` may start a drag: not on `data-no-dnd` controls, not in popups. */
export function mayStartDrag(target: EventTarget | null): boolean {
  for (let node = target as HTMLElement | null; node; node = node.parentElement) {
    if (node.dataset?.noDnd || node.closest(POPUP_SELECTOR)) return false
  }
  return true
}

/** A pointer sensor that leaves controls marked `data-no-dnd` (close buttons, menus) clickable. */
export class PopupSafePointerSensor extends PointerSensor {
  static activators: (typeof PointerSensor)['activators'] = [
    { eventName: 'onPointerDown', handler: ({ nativeEvent }) => mayStartDrag(nativeEvent.target) }
  ]
}
