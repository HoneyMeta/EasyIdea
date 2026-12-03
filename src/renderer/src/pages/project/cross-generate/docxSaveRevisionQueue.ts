const docxSaveRevisionQueues = new Map<string, Promise<void>>()

export function getDocxSaveRevisionQueueKey(filePath: string): string {
  return String(filePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase()
}

export async function enqueueDocxSaveRevisionForFile<T>(filePath: string, operation: () => Promise<T> | T): Promise<T> {
  const queueKey = getDocxSaveRevisionQueueKey(filePath)
  if (!queueKey) {
    return await operation()
  }

  const previous = docxSaveRevisionQueues.get(queueKey) || Promise.resolve()
  const run = previous.catch(() => undefined).then(operation)
  const tail = run.then(
    () => undefined,
    () => undefined
  )
  docxSaveRevisionQueues.set(queueKey, tail)

  try {
    return await run
  } finally {
    if (docxSaveRevisionQueues.get(queueKey) === tail) {
      docxSaveRevisionQueues.delete(queueKey)
    }
  }
}

export function __resetDocxSaveRevisionQueuesForTest(): void {
  docxSaveRevisionQueues.clear()
}
