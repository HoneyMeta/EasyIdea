import { Skeleton } from 'antd'

/** A text-high placeholder bar, shown while a tool call's arguments are still streaming. */
export function SkeletonSpan({ width = '60px' }: { width?: string }) {
  return (
    <Skeleton.Input active size="small" style={{ width, minWidth: width, height: '1em', verticalAlign: 'middle' }} />
  )
}

SkeletonSpan.displayName = 'SkeletonSpan'
