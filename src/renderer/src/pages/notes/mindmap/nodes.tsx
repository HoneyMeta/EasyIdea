/**
 * The node views of the mind map canvas: roots, topics, question leaves and the coloured band
 * behind each tree. What changes often (selection, editing, search hits, the drop target) comes from
 * MindMapViewContext, so the xyflow node data stays stable.
 */
import { ArrowSquareOut, LockSimple } from '@phosphor-icons/react'
import { db } from '@renderer/databases'
import type { MindMapNodeRecord, MindMapQuestionRecord } from '@renderer/types/mindMap'
import { Handle, type Node, type NodeProps, Position } from '@xyflow/react'
import { Tooltip } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { KeyboardEvent, MouseEvent } from 'react'
import { createContext, memo, useContext, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import * as S from './styles'

export interface MindMapView {
  selectedId: string | null
  editingId: string | null
  matches: ReadonlySet<string>
  dropTargetId: string | null
  showLocks: boolean
  /** the map is being drawn into a picture: no selection, search marks or buttons */
  exporting: boolean
  select: (id: string) => void
  startEdit: (id: string) => void
  commitTitle: (id: string, title: string) => void
  cancelEdit: () => void
  toggleFold: (id: string) => void
  openQuestion: (node: MindMapNodeRecord, anchor: HTMLElement) => void
}

export const MindMapViewContext = createContext<MindMapView | null>(null)

const useView = () => {
  const view = useContext(MindMapViewContext)
  if (!view) throw new Error('MindMapViewContext is missing')
  return view
}

export type MindNodeData = {
  record: MindMapNodeRecord
  tree: number
  depth: number
  /** children hidden by folding */
  hidden: number
  childCount: number
}

export type AreaNodeData = { tree: number }

export type MindFlowNode = Node<MindNodeData, 'mindNode'>
export type AreaFlowNode = Node<AreaNodeData, 'mindArea'>

/** The question text, when and where it was asked. */
export function QuestionDetails({ question }: { question: MindMapQuestionRecord | undefined }) {
  const { t } = useTranslation()
  if (!question) return null
  const where =
    question.source === 'claw'
      ? t('mindMap.source.claw')
      : question.source === 'notes'
        ? t('mindMap.source.notes')
        : question.moduleKey
          ? t('moduleChat.session.module.' + question.moduleKey, { defaultValue: question.moduleKey })
          : t('mindMap.source.module')
  return (
    <>
      <p>{question.text}</p>
      <small>
        {[new Date(question.createdAt).toLocaleString(), where, question.projectName].filter(Boolean).join(' · ')}
      </small>
    </>
  )
}

export const useQuestion = (questionId: string | undefined) =>
  useLiveQuery(() => (questionId ? db.mind_map_questions.get(questionId) : undefined), [questionId])

function QuestionTipContent({ questionId }: { questionId?: string }) {
  const question = useQuestion(questionId)
  return (
    <S.QuestionTip>
      <QuestionDetails question={question} />
    </S.QuestionTip>
  )
}

function TitleEditor({ id, title }: { id: string; title: string }) {
  const view = useView()
  const input = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const finish = (commit: boolean) => {
    if (done.current) return
    done.current = true
    if (commit) view.commitTitle(id, input.current?.value ?? title)
    else view.cancelEdit()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      finish(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      finish(false)
    }
  }
  return (
    <S.TitleInput
      ref={input}
      className="nodrag nopan"
      defaultValue={title}
      aria-label={title}
      onKeyDown={onKeyDown}
      onBlur={() => finish(true)}
      onMouseDown={(event) => event.stopPropagation()}
    />
  )
}

function Fold({ data }: { data: MindNodeData }) {
  const view = useView()
  const { t } = useTranslation()
  const folded = data.hidden > 0
  // a picture keeps the count of what a folded topic hides, but not the button to fold it
  if (data.childCount === 0 || (view.exporting && !folded)) return null
  return (
    <Tooltip title={folded ? t('mindMap.editor.expand') : t('mindMap.editor.collapse')} mouseEnterDelay={0.6}>
      <S.FoldButton
        type="button"
        className="nodrag nopan"
        $colour={S.treeColour(data.tree)}
        onClick={(event: MouseEvent) => {
          event.stopPropagation()
          view.toggleFold(data.record.id)
        }}>
        {folded ? data.hidden : '−'}
      </S.FoldButton>
    </Tooltip>
  )
}

const handles = (
  <>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </>
)

export const MindNode = memo(function MindNode({ data }: NodeProps<MindFlowNode>) {
  const view = useView()
  const { t } = useTranslation()
  const { record } = data
  const colour = S.treeColour(data.tree)
  const flags = {
    $colour: colour,
    $selected: !view.exporting && view.selectedId === record.id,
    $match: !view.exporting && view.matches.has(record.id),
    $drop: view.dropTargetId === record.id
  }
  const editing = view.editingId === record.id
  const title = editing ? (
    <TitleEditor id={record.id} title={record.title} />
  ) : (
    <span className="title">{record.title}</span>
  )
  const onDoubleClick = (event: MouseEvent) => {
    event.stopPropagation()
    view.startEdit(record.id)
  }

  if (record.kind === 'question') {
    return (
      <S.QuestionBox {...flags} onDoubleClick={onDoubleClick} data-node-id={record.id}>
        {handles}
        {editing ? (
          title
        ) : (
          <Tooltip
            title={<QuestionTipContent questionId={record.questionId} />}
            mouseEnterDelay={0.5}
            placement="bottom">
            {title}
          </Tooltip>
        )}
        {!editing && !view.exporting && record.questionId ? (
          <Tooltip title={t('mindMap.question.open')} mouseEnterDelay={0.6}>
            <S.NodeIconButton
              type="button"
              className="jump nodrag nopan"
              aria-label={t('mindMap.question.open')}
              onClick={(event) => {
                event.stopPropagation()
                view.openQuestion(record, event.currentTarget)
              }}>
              <ArrowSquareOut size={13} />
            </S.NodeIconButton>
          </Tooltip>
        ) : null}
      </S.QuestionBox>
    )
  }

  const Box = data.depth === 0 ? S.RootBox : S.TopicBox
  return (
    <Box {...flags} onDoubleClick={onDoubleClick} data-node-id={record.id}>
      {handles}
      {title}
      {view.showLocks && !view.exporting && record.locked && !editing ? (
        <Tooltip title={t('mindMap.editor.lockedHint')} mouseEnterDelay={0.6}>
          <S.LockMark>
            <LockSimple size={11} weight="bold" />
          </S.LockMark>
        </Tooltip>
      ) : null}
      <Fold data={data} />
    </Box>
  )
})

export const AreaNode = memo(function AreaNode({ data }: NodeProps<AreaFlowNode>) {
  return <S.AreaBox $colour={S.treeColour(data.tree)} />
})

export const nodeTypes = { mindNode: MindNode, mindArea: AreaNode }
