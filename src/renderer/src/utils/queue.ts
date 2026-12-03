/**
 * One task queue per topic. The queues have p-queue's default concurrency (unlimited), so the
 * replies of a multi-model question stream side by side; waitForTopicQueue tells when a topic
 * has nothing left running.
 */
import PQueue from 'p-queue'

type QueueOptions = ConstructorParameters<typeof PQueue>[0]

const queues = new Map<string, PQueue>()

/** The topic's queue, created with `options` on first use. */
export function getTopicQueue(topicId: string, options: QueueOptions = {}): PQueue {
  const known = queues.get(topicId)
  if (known) return known
  const created = new PQueue(options)
  queues.set(topicId, created)
  return created
}

/** Resolves once the topic's queue (if it has one) is idle. */
export async function waitForTopicQueue(topicId: string): Promise<void> {
  const queue = queues.get(topicId)
  if (queue) await queue.onIdle()
}
