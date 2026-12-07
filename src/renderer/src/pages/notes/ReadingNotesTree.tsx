/**
 * Left panel of My Notes: the note count, the "New" menu, the fold button and the tree
 * (Global, then Projects → project notes and references → overall note + reference notes).
 */
import { CaretDown, CaretLeft, CaretRight, Plus } from '@phosphor-icons/react'
import type { Project, Reference } from '@renderer/types/easyidea'
import type { ReadingNote } from '@renderer/types/readingNote'
import type { MenuProps } from 'antd'
import { Dropdown, Tooltip } from 'antd'
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { NotesTarget, NotesTree } from './readingNotesModel'
import * as S from './styles'

export type NewNoteChoice = { scope: 'global' } | { scope: 'project'; projectId: string }

interface Props {
  tree: NotesTree
  noteCount: number
  projects: readonly Project[]
  target: NotesTarget | null
  selection: ReadonlySet<string>
  folded: boolean
  onFoldedChange: (folded: boolean) => void
  isOpen: (groupKey: string) => boolean
  onToggleGroup: (groupKey: string) => void
  onCreate: (choice: NewNoteChoice) => void
  onNoteClick: (note: ReadingNote, event: MouseEvent<HTMLElement>) => void
  onNoteContextMenu: (note: ReadingNote) => void
  noteMenu: (note: ReadingNote) => MenuProps
  onOverviewClick: (reference: Reference, project: Project) => void
  /** the mind map group, shown above the notes */
  mindMaps?: ReactNode
}

const PROJECT_KEY_PREFIX = 'project:'

export default function ReadingNotesTree(props: Props) {
  const { t } = useTranslation()
  const { tree, folded, isOpen, target, selection } = props
  const projectName = (project: Project) => project.name || t('notesPage.untitledProject')
  const referenceTitle = (reference: Reference) => reference.title || t('notesPage.untitledReference')

  const newNoteMenu: MenuProps = {
    items: [
      { key: 'global', label: t('notesPage.menuGlobalNote') },
      { type: 'divider' },
      {
        key: 'project',
        label: t('notesPage.menuProjectNote'),
        children: props.projects.length
          ? props.projects.map((project) => ({ key: PROJECT_KEY_PREFIX + project.id, label: projectName(project) }))
          : [{ key: 'project-empty', label: t('notesPage.menuNoProject'), disabled: true }]
      },
      { type: 'divider' },
      { key: 'reference-help', label: t('notesPage.menuReferenceHelp'), disabled: true }
    ],
    onClick: ({ key }) => {
      if (key === 'global') props.onCreate({ scope: 'global' })
      else if (key.startsWith(PROJECT_KEY_PREFIX))
        props.onCreate({ scope: 'project', projectId: key.slice(PROJECT_KEY_PREFIX.length) })
    }
  }

  const caret = (groupKey: string) => (isOpen(groupKey) ? <CaretDown size={13} /> : <CaretRight size={13} />)

  const noteRow = (note: ReadingNote, depth: number) => (
    <Dropdown key={note.id} trigger={['contextMenu']} menu={props.noteMenu(note)}>
      <S.NoteRow
        type="button"
        $depth={depth}
        $active={target?.kind === 'note' && target.noteId === note.id}
        $selected={selection.has(note.id)}
        onClick={(event) => props.onNoteClick(note, event)}
        onContextMenu={() => props.onNoteContextMenu(note)}>
        <span title={note.title}>{note.title}</span>
      </S.NoteRow>
    </Dropdown>
  )

  return (
    <S.TreePanel data-collapsed={folded ? 'true' : undefined}>
      <S.TreeBar>
        {!folded && (
          <>
            <S.TreeHeading>
              <strong>{t('notesPage.myNotes')}</strong>
              <span>
                {props.noteCount ? t('notesPage.notesCount', { num: props.noteCount }) : t('notesPage.createFirstNote')}
              </span>
            </S.TreeHeading>
            <Dropdown trigger={['click']} placement="bottomRight" menu={newNoteMenu}>
              <S.CreateButton size="small" icon={<Plus size={13} />}>
                {t('notesPage.create')}
              </S.CreateButton>
            </Dropdown>
          </>
        )}
        <Tooltip title={folded ? t('notesPage.expandNoteList') : t('notesPage.collapseNoteList')}>
          <S.FoldButton type="button" onClick={() => props.onFoldedChange(!folded)}>
            {folded ? <CaretRight size={15} /> : <CaretLeft size={15} />}
          </S.FoldButton>
        </Tooltip>
      </S.TreeBar>

      {folded ? (
        <S.FoldedRail>
          <span>{t('notesPage.notesRailLabel')}</span>
        </S.FoldedRail>
      ) : (
        <S.TreeScroller>
          {props.mindMaps}
          <S.TreeSection>
            <S.SectionHead>
              <S.GroupToggle type="button" onClick={() => props.onToggleGroup('global')}>
                {caret('global')}
                <span>{t('notesPage.groupGlobal')}</span>
                <S.Count>{tree.global.length}</S.Count>
              </S.GroupToggle>
            </S.SectionHead>
            {isOpen('global') &&
              (tree.global.length ? (
                tree.global.map((note) => noteRow(note, 1))
              ) : (
                <S.TreeHint>{t('notesPage.globalEmptyHint')}</S.TreeHint>
              ))}
          </S.TreeSection>

          <S.TreeSection>
            <S.SectionHead>
              <S.GroupToggle type="button" onClick={() => props.onToggleGroup('projects')}>
                {caret('projects')}
                <span>{t('notesPage.groupProjects')}</span>
                <S.Count>{tree.projects.length}</S.Count>
              </S.GroupToggle>
            </S.SectionHead>
            {isOpen('projects') &&
              (tree.projects.length ? (
                tree.projects.map((group) => {
                  const groupKey = PROJECT_KEY_PREFIX + group.project.id
                  return (
                    <S.Stack $gap={4} key={group.project.id}>
                      <S.ProjectToggle type="button" onClick={() => props.onToggleGroup(groupKey)}>
                        {caret(groupKey)}
                        <span title={projectName(group.project)}>{projectName(group.project)}</span>
                        <S.Count>{group.total}</S.Count>
                      </S.ProjectToggle>
                      {isOpen(groupKey) && (
                        <S.Branch $gap={3}>
                          {group.notes.map((note) => noteRow(note, 2))}
                          {group.references.map(({ reference, notes }) => {
                            const referenceKey = `reference:${reference.id}`
                            const overviewOpen = target?.kind === 'overview' && target.referenceId === reference.id
                            return (
                              <S.Stack $gap={3} key={reference.id}>
                                <S.ReferenceToggle type="button" onClick={() => props.onToggleGroup(referenceKey)}>
                                  {caret(referenceKey)}
                                  <span title={referenceTitle(reference)}>{referenceTitle(reference)}</span>
                                  <S.Count>{notes.length}</S.Count>
                                </S.ReferenceToggle>
                                {isOpen(referenceKey) && (
                                  <S.Branch $gap={3} $dashed>
                                    <S.OverviewRow
                                      type="button"
                                      $active={overviewOpen}
                                      onClick={() => props.onOverviewClick(reference, group.project)}>
                                      <span>{t('notesPage.overallNote')}</span>
                                    </S.OverviewRow>
                                    {notes.map((note) => noteRow(note, 4))}
                                  </S.Branch>
                                )}
                              </S.Stack>
                            )
                          })}
                        </S.Branch>
                      )}
                    </S.Stack>
                  )
                })
              ) : (
                <S.TreeHint>{t('notesPage.projectsEmptyHint')}</S.TreeHint>
              ))}
          </S.TreeSection>
        </S.TreeScroller>
      )}
    </S.TreePanel>
  )
}
