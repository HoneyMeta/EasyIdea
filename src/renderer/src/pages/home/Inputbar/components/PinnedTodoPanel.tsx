/**
 * The to-do list pinned above a chat input while an agent works through it. Collapsed, it shows the
 * item in progress (else the next pending one); expanded, every item with its state. The list comes
 * from the OpenCode session when it has one, else from the latest TodoWrite call of the topic that
 * still has open items. It hides once nothing is open or the run is over; closing it clears the
 * session's list or removes the topic's TodoWrite blocks.
 */
import { CaretDown, CaretUp, CheckCircle, Circle, SpinnerGap, X } from '@phosphor-icons/react'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { selectActiveTodoInfo } from '@renderer/store/messageBlock'
import { openCodeSessionRequestsActions, selectSessionTodos } from '@renderer/store/openCodeSessionRequests'
import { removeBlocksThunk } from '@renderer/store/thunk/messageThunk'
import { Typography } from 'antd'
import type { MouseEvent } from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { TodoItem } from '../../Messages/Tools/MessageAgentTools/types'

export type PinnedTodoPanelTodo = Pick<TodoItem, 'activeForm' | 'content' | 'status'>

/** What the panel shows: the list, the item to show when collapsed and the progress counts. */
export interface PinnedTodoPanelViewInfo {
  activeTodo: PinnedTodoPanelTodo | undefined
  completedCount: number
  todos: PinnedTodoPanelTodo[]
  totalCount: number
}

const DEFAULT_FALLBACK = '正在处理当前步骤'

const isDone = (todo: PinnedTodoPanelTodo) => todo.status === 'completed'

const isOpen = (todo: PinnedTodoPanelTodo) => todo.status === 'pending' || todo.status === 'in_progress'

/** An item's text: an item in progress prefers its "-ing" form; empty items get the fallback text. */
export function getTodoDisplayText(todo?: PinnedTodoPanelTodo, t?: (key: string) => string): string {
  const fallback = t ? t('home.pinned_todo.fallback') : DEFAULT_FALLBACK
  if (!todo) return fallback
  const forms = todo.status === 'in_progress' ? [todo.activeForm, todo.content] : [todo.content, todo.activeForm]
  return forms.map((form) => form?.trim()).find(Boolean) || fallback
}

/** The panel's view of a list, or undefined when nothing in it is open. */
export function buildPinnedTodoPanelInfo(
  todos: PinnedTodoPanelTodo[] | undefined
): PinnedTodoPanelViewInfo | undefined {
  if (!todos?.some(isOpen)) return undefined
  return {
    activeTodo: todos.find((todo) => todo.status === 'in_progress') ?? todos.find((todo) => todo.status === 'pending'),
    completedCount: todos.filter(isDone).length,
    todos,
    totalCount: todos.length
  }
}

const STATE_ICONS = {
  completed: [CheckCircle, 'text-green-500'],
  in_progress: [SpinnerGap, 'animate-spin text-blue-500'],
  pending: [Circle, 'text-gray-400']
} as const

function StateIcon({ status }: { status: TodoItem['status'] }) {
  const [Icon, colour] = STATE_ICONS[status] ?? STATE_ICONS.pending
  return <Icon size={14} className={colour} />
}

interface ViewProps {
  activeTodoInfo: PinnedTodoPanelViewInfo | undefined
  onClose?: (event: MouseEvent) => void | Promise<void>
  /** False once the run is over; the panel then hides. */
  runActive?: boolean
}

export function PinnedTodoPanelView({ activeTodoInfo: info, onClose, runActive = true }: ViewProps) {
  const { t } = useTranslation()
  const [folded, setFolded] = useState(true)
  if (!info || !runActive) return null

  const current = info.activeTodo
  const title =
    folded && current ? (
      <>
        <StateIcon status={current.status} />
        <Title>{getTodoDisplayText(current, t)}</Title>
      </>
    ) : (
      <Title>{t('agent.todo.panel.title', { completed: info.completedCount, total: info.totalCount })}</Title>
    )

  return (
    <Panel>
      <Card>
        <HeaderBar onClick={() => setFolded((value) => !value)}>
          <HeaderStart>
            {folded ? <CaretDown size={14} /> : <CaretUp size={14} />}
            {title}
          </HeaderStart>
          <Close aria-label={t('home.pinned_todo.close')} onClick={onClose} role="button">
            <X size={14} />
          </Close>
        </HeaderBar>
        <Items $folded={folded}>
          {info.todos.map((todo, at) => (
            <Item key={`${todo.content}-${at}`} $done={todo.status === 'completed'}>
              <StateIcon status={todo.status} />
              <ItemText $done={todo.status === 'completed'} $current={todo.status === 'in_progress'}>
                {getTodoDisplayText(todo, t)}
              </ItemText>
            </Item>
          ))}
        </Items>
      </Card>
    </Panel>
  )
}

interface PanelProps {
  runActive?: boolean
  /** The OpenCode session whose to-do list to prefer. */
  surfaceSessionKey?: string
  topicId: string
}

export function PinnedTodoPanel({ runActive = true, surfaceSessionKey, topicId }: PanelProps) {
  const dispatch = useAppDispatch()
  const fromBlocks = useAppSelector((state) => selectActiveTodoInfo(state, topicId))
  const sessionList = useAppSelector((state) => selectSessionTodos(state.openCodeSessionRequests, surfaceSessionKey))
  const fromSession = useMemo(() => buildPinnedTodoPanelInfo(sessionList), [sessionList])

  const close = async (event: MouseEvent) => {
    event.stopPropagation()
    if (fromSession && surfaceSessionKey) {
      dispatch(openCodeSessionRequestsActions.todosCleared({ sessionId: surfaceSessionKey }))
      return
    }
    if (!fromBlocks) return
    // every removal is dispatched before the panel can unmount
    const removals = Object.entries(fromBlocks.blockIdsByMessage).map(([owner, ids]) =>
      dispatch(removeBlocksThunk(topicId, owner, ids))
    )
    await Promise.all(removals)
  }

  return <PinnedTodoPanelView activeTodoInfo={fromSession ?? fromBlocks} onClose={close} runActive={runActive} />
}

const Panel = styled.div`
  width: 100%;
`

const Card = styled.div`
  overflow: hidden; border-radius: 17px;
  border: 0.5px solid color-mix(in srgb, var(--color-border) 78%, var(--color-primary) 22%);
  background-color: color-mix(in srgb, var(--color-background) 92%, var(--color-primary) 8%);
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
  body[theme-mode='dark'] & {
    background-color: color-mix(in srgb, var(--color-background-mute) 88%, var(--color-primary) 12%);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.24);
  }
`

const HeaderBar = styled.div`
  display: flex; align-items: center; justify-content: space-between; padding: 8px 12px;
  cursor: pointer; font-size: 12px; color: var(--color-text-1);
`

const HeaderStart = styled.div`
  display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0;
  svg { flex-shrink: 0; }
`

const Close = styled.div`
  display: flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 2px; border-radius: 4px;
  cursor: pointer; color: var(--color-text-3); transition: all 0.15s ease;
  &:hover { color: var(--color-text-1); background-color: var(--color-fill-2); }
`

const Title = styled(Typography.Text)`
  && {
    flex: 1; min-width: 0; font-size: 12px; font-weight: 650; color: var(--color-text-1);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
`

const Items = styled.div<{ $folded: boolean }>`
  max-height: ${({ $folded }) => ($folded ? '0px' : '200px')}; overflow-y: auto; transition: max-height 0.2s ease;
`

const Item = styled.div<{ $done: boolean }>`
  display: flex; align-items: center; gap: 8px; padding: 8px 12px; font-size: 13px;
  border-top: 0.5px solid var(--color-border); color: var(--color-text-1); opacity: ${({ $done }) => ($done ? 0.72 : 1)};
  svg { flex-shrink: 0; }
`

const ItemText = styled.span<{ $done: boolean; $current: boolean }>`
  flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  color: ${({ $done }) => ($done ? 'var(--color-text-3)' : 'var(--color-text-1)')};
  font-weight: ${({ $current }) => ($current ? 650 : 500)};
  text-decoration: ${({ $done }) => ($done ? 'line-through' : 'none')};
`
