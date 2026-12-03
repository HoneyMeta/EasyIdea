/**
 * The "overall note" of a reference: every reading note of it as a card, each with its source
 * excerpts (collapsible, each one opens the reference at that place) and its text.
 */
import { CaretDown, CaretRight } from '@phosphor-icons/react'
import { renderReadingNoteMarkdownHtml } from '@renderer/components/Notes/readingNoteMarkdown'
import type { ReadingNote, ReadingNoteBlockLink } from '@renderer/types/readingNote'
import { Empty } from 'antd'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { blockLinksOf, formatNoteTime } from './readingNotesModel'
import * as S from './styles'

interface Props {
  notes: readonly ReadingNote[]
  onOpenExcerpt: (link: ReadingNoteBlockLink) => void
}

export default function ReferenceOverview({ notes, onOpenExcerpt }: Props) {
  const { t } = useTranslation()
  // excerpt lists start open; ids of the notes whose list was closed
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())

  const toggle = (noteId: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (!next.delete(noteId)) next.add(noteId)
      return next
    })

  if (notes.length === 0) {
    return (
      <S.Blank>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('notesPage.overviewEmpty')} />
      </S.Blank>
    )
  }

  return (
    <S.OverviewScroller>
      {notes.map((note, index) => {
        const links = blockLinksOf(note)
        const open = !closed.has(note.id)
        const author = note.source === 'ai' ? t('notesPage.authorAi') : t('notesPage.authorMe')
        return (
          <S.OverviewCard key={note.id}>
            <S.OverviewCardHead>
              <div>
                <S.OverviewCardTitle>
                  {index + 1}. {note.title}
                </S.OverviewCardTitle>
                <S.OverviewCardMeta>
                  {[
                    t('notesPage.sourceCount', { num: links.length }),
                    author,
                    formatNoteTime(note.updatedAt, t('notesPage.justNow'))
                  ].join(' · ')}
                </S.OverviewCardMeta>
              </div>
            </S.OverviewCardHead>
            {links.length > 0 && (
              <S.ExcerptGroup>
                <S.ExcerptToggle type="button" onClick={() => toggle(note.id)}>
                  {open ? <CaretDown size={14} /> : <CaretRight size={14} />}
                  <span>{t('notesPage.sourceFragment')}</span>
                  <S.Count>{links.length}</S.Count>
                </S.ExcerptToggle>
                {open && (
                  <S.ExcerptList>
                    {links.map((link, at) => (
                      <S.ExcerptButton
                        key={`${note.id}:${link.referenceId}:${link.blockId}:${at}`}
                        type="button"
                        onClick={() => onOpenExcerpt(link)}>
                        <S.ExcerptWhere>
                          {[
                            `${t('notesPage.sourceFragment')} ${at + 1}`,
                            link.pageNumber ? `P${link.pageNumber}` : '',
                            link.sectionTitle
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </S.ExcerptWhere>
                        <S.ExcerptText
                          dangerouslySetInnerHTML={{
                            __html: renderReadingNoteMarkdownHtml(link.text || t('notesPage.clickLocatePdf'))
                          }}
                        />
                      </S.ExcerptButton>
                    ))}
                  </S.ExcerptList>
                )}
              </S.ExcerptGroup>
            )}
            <S.OverviewBody
              dangerouslySetInnerHTML={{
                __html: renderReadingNoteMarkdownHtml(note.markdown || t('notesPage.noNoteContent'))
              }}
            />
          </S.OverviewCard>
        )
      })}
    </S.OverviewScroller>
  )
}
