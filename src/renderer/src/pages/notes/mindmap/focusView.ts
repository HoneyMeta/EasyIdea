/**
 * Where to look when a node is focused (the notice link, a search hit): on the node, but with its root still
 * in view when the way from the root to the node fits, so that it stays clear which topic the node belongs to.
 */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

const MIN_READABLE_ZOOM = 0.7
const FOCUS_ZOOM = 0.9
/** screen pixels kept free beside the root and the node */
const EDGE = 24

/** The point to centre on and the zoom, for a view of `viewWidth` screen pixels now at `zoom`. */
export function focusView(node: Box, root: Box | undefined, viewWidth: number, zoom: number) {
  const centre = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const wanted = Math.max(zoom, FOCUS_ZOOM)
  if (!root || viewWidth <= 0) return { ...centre, zoom: wanted }

  const path = Math.max(node.x + node.width, root.x + root.width) - root.x
  const fitting = Math.min(wanted, (viewWidth - EDGE * 2) / path)
  if (fitting < MIN_READABLE_ZOOM) return { ...centre, zoom: wanted }
  // the middle of a view whose left edge is just before the root; further left would only show empty space
  const rootInView = root.x + (viewWidth / 2 - EDGE) / fitting
  return { x: Math.min(centre.x, rootInView), y: centre.y, zoom: fitting }
}
