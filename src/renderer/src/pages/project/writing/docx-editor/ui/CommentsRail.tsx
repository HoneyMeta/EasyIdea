import { Check, DotsThree, Trash } from '@phosphor-icons/react'
import { Button, Dropdown, Input } from 'antd'
import type { FC, MouseEvent } from 'react'
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

import { AI_AUTHOR, type DocxEditorController, targetIsOpen } from '../controller'
import type { CommentModel, ReviewTargetMeta } from '../engine/types'
import type { SpecialCommentAction } from '../session'
import { TARGET_COLORS } from './styles'
import { useT } from './useEditorState'

export const RAIL_WIDTH = 272
/** Narrowest rail: below this the page is scaled down further instead. */
export const RAIL_MIN_WIDTH = 200

const Rail = styled.div<{ $width: number }>`
  position: absolute; top: 0;
  width: ${({ $width }) => $width}px;
  z-index: 4;
`

const Card = styled.div<{ $active: boolean; $accent?: string; $done?: boolean }>`
  position: absolute; left: 0; width: calc(100% - 8px); box-sizing: border-box;
  border: 1px solid ${({ $active, $accent }) => ($active ? ($accent ?? 'var(--color-primary)') : 'var(--color-border)')};
  border-left: 3px solid ${({ $accent }) => $accent ?? 'var(--color-border)'};
  border-radius: 7px; padding: 7px 8px; background: var(--color-background);
  box-shadow: ${({ $active }) => ($active ? '0 6px 18px rgba(15, 23, 42, 0.16)' : '0 1px 3px rgba(15, 23, 42, 0.08)')};
  font-size: 12px; line-height: 1.5;
  opacity: ${({ $done }) => ($done ? 0.6 : 1)};
  transition: top 0.12s ease; cursor: default;
`

const CardHead = styled.div`
  display: flex; align-items: center; gap: 6px; min-height: 20px;
`

const Title = styled.span<{ $color?: string }>`
  flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-weight: 700;
  color: ${({ $color }) => $color ?? 'var(--color-text)'};
`

const Meta = styled.span`
  /* the date never shrinks: a long author name is ellipsised instead */
  flex: 1 0 auto; white-space: nowrap; color: var(--color-text-3); font-size: 11px;
`

const ScorePill = styled.span<{ $bg: string; $fg: string }>`
  padding: 0 6px; border-radius: 10px;
  background: ${({ $bg }) => $bg};
  color: ${({ $fg }) => $fg};
  font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums;
`

const Text = styled.div`
  margin-top: 3px; white-space: pre-wrap; word-break: break-word; color: var(--color-text-2);
`

const Reply = styled.div`
  margin-top: 6px; padding-top: 5px; border-top: 1px solid var(--color-border);
`

const Actions = styled.div`
  display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px;
`

const ACTION_BUTTON_STYLE = { height: 24, fontSize: 12, paddingInline: 9 }

/** "MM-DD HH:mm" for this year, "YYYY-MM-DD HH:mm" otherwise. */
function shortDate(value: string | undefined): string {
  if (!value) return ''
  const full = value.replace('T', ' ').replace(/:\d{2}(?:\.\d+)?Z?$/, '')
  return full.startsWith(`${new Date().getFullYear()}-`) ? full.slice(5) : full
}

function compact(text: string | undefined, max = 130): string {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > max ? `${value.slice(0, max)}…` : value
}

interface CardItem {
  key: string
  y: number
  comment?: CommentModel
  target?: ReviewTargetMeta
  replies: CommentModel[]
}

interface CommentsRailProps {
  controller: DocxEditorController
  version: string
  /** Converts a document position to a y coordinate in the rail's coordinate space. */
  yOf(pos: number): number | null
  onSpecialAction(action: SpecialCommentAction, target: ReviewTargetMeta): void
  /** Rail width in px (narrowed when the editor is narrow). */
  width?: number
}

const CommentsRail: FC<CommentsRailProps> = ({ controller, version, yOf, onSpecialAction, width = RAIL_WIDTH }) => {
  const T = useT()
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [replying, setReplying] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const refs = useRef(new Map<string, HTMLDivElement>())

  const items = useMemo(() => {
    const ranges = controller.commentRanges()
    const targetsByComment = new Map<string, ReviewTargetMeta>()
    for (const target of controller.targets)
      if (target.commentId && targetIsOpen(target)) targetsByComment.set(target.commentId, target)
    const replies = new Map<string, CommentModel[]>()
    for (const comment of controller.comments) {
      if (comment.parentId) replies.set(comment.parentId, [...(replies.get(comment.parentId) ?? []), comment])
    }
    const out: CardItem[] = []
    for (const comment of controller.comments) {
      if (comment.parentId) continue
      const target = targetsByComment.get(comment.id)
      if (!controller.commentsVisible && !target) continue
      const range = ranges.get(comment.id)
      if (!range) continue
      const y = yOf(range.from)
      if (y === null) continue
      out.push({ key: `c:${comment.id}`, y, comment, target, replies: replies.get(comment.id) ?? [] })
    }
    // targets anchored by runtime anchors only
    for (const target of controller.targets) {
      if (target.commentId || !targetIsOpen(target) || !target.runtimeSelectionId) continue
      const range = controller.anchorRange(target.runtimeSelectionId)
      if (!range) continue
      const y = yOf(range.from)
      if (y === null) continue
      out.push({ key: `t:${target.id}`, y, target, replies: [] })
    }
    out.sort((a, b) => a.y - b.y)
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, version, yOf])

  // stack cards without overlap
  const positions = new Map<string, number>()
  let bottom = 0
  for (const item of items) {
    const top = Math.max(item.y, bottom + 6)
    positions.set(item.key, top)
    bottom = top + (heights[item.key] ?? 96)
  }

  useLayoutEffect(() => {
    let changed = false
    const next: Record<string, number> = {}
    for (const item of items) {
      const height = refs.current.get(item.key)?.offsetHeight ?? 96
      next[item.key] = height
      if (heights[item.key] !== height) changed = true
    }
    if (changed) setHeights(next)
  }, [items, heights])

  const activeComment = controller.activeCommentId
  const activeTarget = controller.activeTargetId

  const renderTarget = (target: ReviewTargetMeta) => {
    const pending = target.revisionState === 'pending'
    const colorKind = pending ? 'proposal' : target.kind === 'proposal' ? 'proposal' : target.kind
    const colors = TARGET_COLORS[colorKind as keyof typeof TARGET_COLORS] ?? TARGET_COLORS.polish
    const title = pending
      ? T('cards.proposal')
      : target.status === 'rewriting'
        ? T('cards.generating')
        : target.kind === 'ai_rate'
          ? T('cards.aiRate')
          : target.kind === 'plagiarism'
            ? T('cards.plagiarism')
            : T('cards.polish')
    const score =
      typeof target.score === 'number' && target.score > 0 ? `${Math.round(target.score)}%` : pending ? 'OK' : null
    const body = pending
      ? `${T('cards.original')}: ${compact(target.text || target.sourceExcerpt, 130)}`
      : compact(target.proposalSummary || target.sourceExcerpt || target.text, 130)
    const act = (action: SpecialCommentAction) => (event: MouseEvent) => {
      event.stopPropagation()
      onSpecialAction(action, target)
    }
    return {
      colors,
      node: (
        <>
          <CardHead>
            <Title $color={colors.text}>{title}</Title>
            <Meta />
            {score && (
              <ScorePill $bg={colors.bg} $fg={colors.text}>
                {score}
              </ScorePill>
            )}
          </CardHead>
          {body && <Text>{body}</Text>}
          {pending && target.proposalText && (
            <Text style={{ color: colors.text }}>{compact(target.proposalText, 160)}</Text>
          )}
          <Actions>
            {pending ? (
              <>
                <Button size="small" type="primary" style={ACTION_BUTTON_STYLE} onClick={act('accept')}>
                  {T('cards.accept')}
                </Button>
                <Button size="small" style={ACTION_BUTTON_STYLE} onClick={act('reject')}>
                  {T('cards.reject')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="small"
                  type="primary"
                  style={ACTION_BUTTON_STYLE}
                  disabled={target.status === 'rewriting'}
                  onClick={act('reduce')}>
                  {T('cards.reduce')}
                </Button>
                <Button
                  size="small"
                  style={ACTION_BUTTON_STYLE}
                  disabled={target.status === 'rewriting'}
                  onClick={act('polish')}>
                  {T('cards.polishAction')}
                </Button>
                <Button size="small" style={ACTION_BUTTON_STYLE} onClick={act('ignore')}>
                  {T('cards.ignore')}
                </Button>
              </>
            )}
          </Actions>
        </>
      )
    }
  }

  const renderComment = (item: CardItem, comment: CommentModel) => {
    const date = shortDate(comment.date)
    const menu = {
      items: [
        { key: 'edit', label: T('comments.edit') },
        { key: 'resolve', label: comment.done ? T('comments.reopen') : T('comments.resolve') },
        { key: 'delete', label: T('comments.delete'), danger: true }
      ],
      onClick: ({ key }: { key: string }) => {
        if (key === 'edit') {
          setEditing(comment.id)
          setDraft(comment.text)
        } else if (key === 'resolve') controller.resolveComment(comment.id, !comment.done)
        else controller.deleteComment(comment.id)
      }
    }
    return (
      <>
        <CardHead>
          <Title>{comment.author || T('comments.anonymous')}</Title>
          <Meta>{date}</Meta>
          <Button
            type="text"
            size="small"
            icon={<Check size={13} />}
            title={comment.done ? T('comments.reopen') : T('comments.resolve')}
            onClick={() => controller.resolveComment(comment.id, !comment.done)}
          />
          <Dropdown menu={menu} trigger={['click']}>
            <Button type="text" size="small" icon={<DotsThree size={14} />} />
          </Dropdown>
        </CardHead>
        {editing === comment.id ? (
          <Input.TextArea
            autoSize={{ minRows: 2, maxRows: 6 }}
            value={draft}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (draft.trim() && draft !== comment.text) controller.editComment(comment.id, draft.trim())
              setEditing(null)
            }}
          />
        ) : (
          <Text>{comment.text}</Text>
        )}
        {item.replies.map((reply) => (
          <Reply key={reply.id}>
            <CardHead>
              <Title>{reply.author}</Title>
              <Meta>{shortDate(reply.date)}</Meta>
              <Button
                type="text"
                size="small"
                icon={<Trash size={12} />}
                onClick={() => controller.deleteComment(reply.id)}
              />
            </CardHead>
            <Text>{reply.text}</Text>
          </Reply>
        ))}
        {replying === comment.id ? (
          <div style={{ marginTop: 6 }}>
            <Input.TextArea
              autoSize={{ minRows: 1, maxRows: 5 }}
              autoFocus
              value={draft}
              placeholder={T('comments.replyPlaceholder')}
              onChange={(event) => setDraft(event.target.value)}
              onPressEnter={(event) => {
                if (!event.shiftKey) {
                  event.preventDefault()
                  if (draft.trim()) controller.replyComment(comment.id, draft.trim())
                  setDraft('')
                  setReplying(null)
                }
              }}
            />
            <Actions>
              <Button
                size="small"
                type="primary"
                style={ACTION_BUTTON_STYLE}
                onClick={() => {
                  if (draft.trim()) controller.replyComment(comment.id, draft.trim())
                  setDraft('')
                  setReplying(null)
                }}>
                {T('comments.reply')}
              </Button>
              <Button size="small" style={ACTION_BUTTON_STYLE} onClick={() => setReplying(null)}>
                {T('common.cancel')}
              </Button>
            </Actions>
          </div>
        ) : (
          <Actions>
            <Button
              size="small"
              type="text"
              style={ACTION_BUTTON_STYLE}
              onClick={() => {
                setReplying(comment.id)
                setDraft('')
              }}>
              {T('comments.reply')}
            </Button>
          </Actions>
        )}
      </>
    )
  }

  return (
    <Rail $width={width}>
      {items.map((item) => {
        const target = item.target
        const isActive = (item.comment && item.comment.id === activeComment) || (target && target.id === activeTarget)
        const rendered = target ? renderTarget(target) : null
        return (
          <Card
            key={item.key}
            ref={(el) => {
              if (el) refs.current.set(item.key, el)
              else refs.current.delete(item.key)
            }}
            $active={Boolean(isActive)}
            $accent={rendered?.colors.line ?? (item.comment?.author === AI_AUTHOR ? '#22c55e' : '#facc15')}
            $done={Boolean(item.comment?.done)}
            style={{ top: positions.get(item.key) ?? item.y }}
            onClick={() => {
              if (item.comment) controller.setActiveComment(item.comment.id)
              if (target) controller.selectTarget(target.id)
            }}>
            {rendered ? rendered.node : item.comment ? renderComment(item, item.comment) : null}
          </Card>
        )
      })}
    </Rail>
  )
}

export default memo(CommentsRail)
