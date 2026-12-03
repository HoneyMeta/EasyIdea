import type { PinnedTodoPanelViewInfo } from '@renderer/pages/home/Inputbar/components/PinnedTodoPanel'
import type { OpenCodeSessionTodoItem } from '@renderer/store/openCodeSessionRequests'

import type { OpenCodeMessagePart, OpenCodeToolMessagePart } from '../plan-mode/openCodeMessageParts'
import { extractTodoItems } from './opencodeParts/utils'

export interface ModuleChatTodoPanelInfo extends PinnedTodoPanelViewInfo {
  sourcePartId: string
}

type ModuleChatTodoSource = {
  openCodeParts?: OpenCodeMessagePart[]
}

function isTodoWritePart(part: OpenCodeMessagePart): part is OpenCodeToolMessagePart {
  return part.type === 'tool' && part.toolName === 'TodoWrite'
}

function hasIncompleteTodos(todos: PinnedTodoPanelViewInfo['todos']): boolean {
  return todos.some((todo) => todo.status === 'pending' || todo.status === 'in_progress')
}

function buildTodoPanelInfo(todos: PinnedTodoPanelViewInfo['todos']): PinnedTodoPanelViewInfo | undefined {
  if (!hasIncompleteTodos(todos)) {
    return undefined
  }

  return {
    activeTodo: todos.find((todo) => todo.status === 'in_progress') ?? todos.find((todo) => todo.status === 'pending'),
    completedCount: todos.filter((todo) => todo.status === 'completed').length,
    todos,
    totalCount: todos.length
  }
}

export function getModuleChatTodoPanelInfoFromTodos(
  todos: OpenCodeSessionTodoItem[],
  sourcePartId?: string | null
): ModuleChatTodoPanelInfo | undefined {
  const info = buildTodoPanelInfo(todos)
  if (!info || !sourcePartId) {
    return undefined
  }

  return {
    ...info,
    sourcePartId
  }
}

export function getLatestModuleChatTodoPanelInfo(
  messages: ModuleChatTodoSource[]
): ModuleChatTodoPanelInfo | undefined {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const parts = messages[messageIndex]?.openCodeParts || []

    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = parts[partIndex]
      if (!isTodoWritePart(part)) {
        continue
      }

      const todos = extractTodoItems(part)
      if (todos.length === 0 || !hasIncompleteTodos(todos)) {
        return undefined
      }

      return {
        activeTodo:
          todos.find((todo) => todo.status === 'in_progress') ?? todos.find((todo) => todo.status === 'pending'),
        completedCount: todos.filter((todo) => todo.status === 'completed').length,
        sourcePartId: part.toolCallId || part.id,
        todos,
        totalCount: todos.length
      }
    }
  }

  return undefined
}
