/**
 * Per-block throttling of streamed changes. Each block gets its own throttle (150 ms, first and
 * last call of a burst go through), so blocks streaming side by side do not slow each other
 * down. A change that passes is written to Dexie at once and to Redux on the next animation
 * frame, replacing a frame still waiting for the same block.
 */
import store from '@renderer/store'
import type { MessageBlock } from '@renderer/types/newMessage'
import { type DebouncedFunc, throttle } from 'lodash'
import { LRUCache } from 'lru-cache'

import { updateOneBlock } from '../messageBlock'
import { updateSingleBlock } from './messagePersistence'

const THROTTLE_MS = 150

/** Throttles and pending frames are dropped after five idle minutes, at most 100 of each kept. */
const cacheOptions = { max: 100, ttl: 5 * 60 * 1000, updateAgeOnGet: true }

type BlockThrottle = DebouncedFunc<(changes: Partial<MessageBlock>) => Promise<void>>

const throttles = new LRUCache<string, BlockThrottle>(cacheOptions)
const pendingFrames = new LRUCache<string, number>(cacheOptions)

function dropPendingFrame(blockId: string) {
  const frame = pendingFrames.get(blockId)
  if (!frame) return
  cancelAnimationFrame(frame)
  pendingFrames.delete(blockId)
}

function throttleFor(id: string): BlockThrottle {
  let blockThrottle = throttles.get(id)
  if (!blockThrottle) {
    blockThrottle = throttle(async (changes: Partial<MessageBlock>) => {
      dropPendingFrame(id)
      const frame = requestAnimationFrame(() => {
        store.dispatch(updateOneBlock({ id, changes }))
        pendingFrames.delete(id)
      })
      pendingFrames.set(id, frame)
      await updateSingleBlock(id, changes)
    }, THROTTLE_MS)
    throttles.set(id, blockThrottle)
  }
  return blockThrottle
}

/** Queues `changes` for block `id`. */
export const throttledBlockUpdate = (id: string, changes: any) => {
  void throttleFor(id)(changes)
}

/** Forgets block `id`'s throttle: a queued change and a waiting frame are dropped. */
export function cancelThrottledBlockUpdate(id: string) {
  dropPendingFrame(id)
  const blockThrottle = throttles.get(id)
  if (!blockThrottle) return
  blockThrottle.cancel()
  throttles.delete(id)
}
