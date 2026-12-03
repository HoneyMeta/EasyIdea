import { newMessagesActions } from '@renderer/store/newMessage'
import { abortCompletion, abortCompletionIfExists } from '@renderer/utils/abortController'

export async function abortAskExecutions(options: {
  askIds: string[]
  topicId?: string | null
  dispatch?: (action: unknown) => void
}) {
  const askIds = Array.from(new Set(options.askIds.filter(Boolean)))

  for (const askId of askIds) {
    abortCompletion(askId)
  }

  if (options.topicId) {
    abortCompletionIfExists(options.topicId)
    options.dispatch?.(newMessagesActions.setTopicLoading({ topicId: options.topicId, loading: false }))
  }
}
