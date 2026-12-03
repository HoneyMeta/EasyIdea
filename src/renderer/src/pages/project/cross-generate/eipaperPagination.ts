export interface EipaperListTargetsPaginationInput {
  count: number
  limit: number
  requestedOffset: number
  status?: string | null
  totalCount: number
}

export interface EipaperListTargetsPaginationState {
  hasMore: boolean
  nextOffset: number | null
  offset: number
  paginationHint: string
  paginationMode: 'offset' | 'restart-from-zero'
  requestedOffset: number
}

export function buildEipaperListTargetsPaginationState(
  input: EipaperListTargetsPaginationInput
): EipaperListTargetsPaginationState {
  const paginationMode = input.status === 'rewriting' ? 'restart-from-zero' : 'offset'
  const offset = paginationMode === 'restart-from-zero' ? 0 : input.requestedOffset
  const nextOffset = paginationMode === 'restart-from-zero' ? 0 : offset + input.count
  const hasMore =
    paginationMode === 'restart-from-zero' ? input.totalCount > input.limit : nextOffset < input.totalCount

  return {
    hasMore,
    nextOffset: hasMore ? nextOffset : null,
    offset,
    paginationHint:
      paginationMode === 'restart-from-zero'
        ? '当前 status=rewriting，保存 proposal 会改变剩余集合。每处理完当前批后，请重新以 offset=0 读取下一批，直到 count=0 或 hasMore=false。'
        : '可按 nextOffset 继续读取下一页。',
    paginationMode,
    requestedOffset: input.requestedOffset
  }
}
