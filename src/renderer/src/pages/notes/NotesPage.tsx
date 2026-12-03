/**
 * My Notes (/notes, "研究笔记" on the projects home): every reading note in one place. Global notes and
 * project notes are written here; reference notes come from the reference reader and can be read
 * one by one or all together as the reference's overall note. The middle pane edits the open note,
 * the right pane is the AI panel working on it.
 */
import { Trash } from '@phosphor-icons/react'
import AffineNoteEditor from '@renderer/components/Notes/AffineNoteEditor'
import { db } from '@renderer/databases'
import ModuleChatPanel, { type ModuleChatPanelHandle } from '@renderer/pages/project/shared/ModuleChatPanel'
import { buildReadingNoteAssetDirectory } from '@renderer/services/NoteAssetStorageService'
import { ReadingNotesService } from '@renderer/services/ReadingNotesService'
import type { Project, Reference } from '@renderer/types/easyidea'
import type { ReadingNote, ReadingNoteBlockLink } from '@renderer/types/readingNote'
import type { MenuProps } from 'antd'
import { Button, Empty, message, Modal, Spin } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { MouseEvent, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import {
  blockLinksOf,
  buildNotesTree,
  chatProjectId,
  chatScopeKey,
  clickSelection,
  formatNoteTime,
  markdownChanged,
  notesContextPrompt,
  type NotesTarget,
  notesToDelete,
  pruneSelection,
  referenceOverviewMarkdown,
  settleTarget
} from './readingNotesModel'
import ReadingNotesTree, { type NewNoteChoice } from './ReadingNotesTree'
import ReferenceOverview from './ReferenceOverview'
import * as S from './styles'

/** Editor changes are written once typing pauses for this long. */
const SAVE_DELAY_MS = 500

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

type PendingSave = { noteId: string; timer: number; write: () => void }

/**
 * Writes editor changes to the note after a pause in typing. A change of another note, or leaving
 * the page, writes the waiting change at once instead of dropping it.
 */
function useNoteSaver(onError: (error: unknown) => void) {
  const pending = useRef<PendingSave | null>(null)

  const flush = useCallback(() => {
    const waiting = pending.current
    if (!waiting) return
    pending.current = null
    window.clearTimeout(waiting.timer)
    waiting.write()
  }, [])

  const schedule = useCallback(
    (noteId: string, markdown: string, affineSnapshotJson: string) => {
      if (pending.current?.noteId === noteId) window.clearTimeout(pending.current.timer)
      else flush()
      const write = () =>
        void ReadingNotesService.update(noteId, { markdown, affineSnapshotJson, source: 'user' }).catch(onError)
      pending.current = { noteId, write, timer: window.setTimeout(flush, SAVE_DELAY_MS) }
    },
    [flush, onError]
  )

  useEffect(() => flush, [flush])
  return schedule
}

function useToggleSet() {
  const [members, setMembers] = useState<ReadonlySet<string>>(new Set())
  const toggle = useCallback(
    (key: string) =>
      setMembers((current) => {
        const next = new Set(current)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    []
  )
  return [members, toggle] as const
}

function ReadingNotesWorkspace() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const chat = useRef<ModuleChatPanelHandle>(null)

  const projects = useLiveQuery(() => db.projects.toArray(), [], [] as Project[])
  const references = useLiveQuery(() => db.references.toArray(), [], [] as Reference[])
  const notes = useLiveQuery(() => ReadingNotesService.list(), [], [] as ReadingNote[])

  const [target, setTarget] = useState<NotesTarget | null>(null)
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [treeFolded, setTreeFolded] = useState(false)
  const [chatFolded, setChatFolded] = useState(false)
  // groups start open; the set holds the ones the user closed
  const [closedGroups, toggleGroup] = useToggleSet()

  const tree = useMemo(() => buildNotesTree(notes, projects, references), [notes, projects, references])
  const openNote = target?.kind === 'note' ? (notes.find((note) => note.id === target.noteId) ?? null) : null
  const overviewReference =
    target?.kind === 'overview' ? (references.find((reference) => reference.id === target.referenceId) ?? null) : null
  const overviewNotes = useMemo(
    () =>
      target?.kind === 'overview'
        ? notes.filter((note) => note.scope === 'reference' && note.referenceId === target.referenceId)
        : [],
    [notes, target]
  )
  const noteProject = openNote?.projectId ? projects.find((project) => project.id === openNote.projectId) : undefined
  const imageFolder = noteProject?.dataPath
    ? buildReadingNoteAssetDirectory({ projectDataPath: noteProject.dataPath, noteId: openNote?.id })
    : ''
  const panelProjectId = chatProjectId(openNote, target, projects)

  const title =
    openNote?.title ||
    (overviewReference
      ? t('notesPage.referenceOverallTitle', { title: overviewReference.title || t('notesPage.referenceFallback') })
      : t('notesPage.myNotes'))
  const markdown = openNote ? openNote.markdown : overviewReference ? referenceOverviewMarkdown(overviewNotes, t) : ''

  useEffect(() => {
    const settled = settleTarget(target, notes)
    if (settled !== target) setTarget(settled)
  }, [notes, target])
  useEffect(() => setSelection((current) => pruneSelection(current, notes)), [notes])

  const scheduleSave = useNoteSaver(
    useCallback((error: unknown) => message.error(errorText(error, t('notesPage.saveNoteFailed'))), [t])
  )

  const create = useCallback(
    async (choice: NewNoteChoice) => {
      try {
        const note = await ReadingNotesService.create({
          scope: choice.scope,
          projectId: choice.scope === 'project' ? choice.projectId : undefined,
          title: choice.scope === 'global' ? t('notesPage.newGlobalNote') : t('notesPage.newProjectNote'),
          markdown: '',
          source: 'user'
        })
        setTarget({ kind: 'note', noteId: note.id })
        message.success(t('notesPage.createNoteSuccess'))
      } catch (error) {
        message.error(errorText(error, t('notesPage.createNoteFailed')))
      }
    },
    [t]
  )

  const saveEdit = useCallback(
    (edited: string, snapshotJson: string) => {
      if (openNote && markdownChanged(edited, openNote.markdown)) scheduleSave(openNote.id, edited, snapshotJson)
    },
    [openNote, scheduleSave]
  )

  const remove = useCallback(
    async (noteIds: string[]) => {
      await Promise.all(noteIds.map((id) => ReadingNotesService.delete(id)))
      setTarget((current) => (current?.kind === 'note' && noteIds.includes(current.noteId) ? null : current))
      setSelection((current) => new Set([...current].filter((id) => !noteIds.includes(id))))
      message.success(
        noteIds.length > 1 ? t('notesPage.deletedNotesCount', { num: noteIds.length }) : t('notesPage.deletedNote')
      )
    },
    [t]
  )

  const askToRemove = useCallback(
    (noteIds: string[]) => {
      const ids = [...new Set(noteIds)].filter(Boolean)
      if (ids.length === 0) return
      Modal.confirm({
        title:
          ids.length > 1
            ? t('notesPage.deleteNotesConfirmTitle', { num: ids.length })
            : t('notesPage.deleteNoteConfirmTitle'),
        content: t('notesPage.deleteNoteConfirmContent'),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { danger: true },
        onOk: () => remove(ids)
      })
    },
    [remove, t]
  )

  const onNoteClick = useCallback((note: ReadingNote, event: MouseEvent<HTMLElement>) => {
    setTarget({ kind: 'note', noteId: note.id })
    setSelection((current) => clickSelection(current, note.id, event.ctrlKey || event.metaKey))
  }, [])

  // right-clicking outside the selection makes that note the only selected (and open) one
  const onNoteContextMenu = useCallback(
    (note: ReadingNote) => {
      if (selection.has(note.id)) return
      setTarget({ kind: 'note', noteId: note.id })
      setSelection(new Set([note.id]))
    },
    [selection]
  )

  const noteMenu = useCallback(
    (note: ReadingNote): MenuProps => {
      const ids = notesToDelete(selection, note.id)
      return {
        items: [
          {
            key: 'delete',
            danger: true,
            icon: <Trash size={14} />,
            label:
              ids.length > 1
                ? t('notesPage.deleteNotesContextLabel', { num: ids.length })
                : t('notesPage.deleteNoteContextLabel')
          }
        ],
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation()
          if (key === 'delete') askToRemove(ids)
        }
      }
    },
    [askToRemove, selection, t]
  )

  const openOverview = useCallback((reference: Reference, project: Project) => {
    setSelection(new Set())
    setTarget({ kind: 'overview', referenceId: reference.id, projectId: project.id })
  }, [])

  const openExcerpt = useCallback(
    (link: ReadingNoteBlockLink) => {
      const projectId = references.find((reference) => reference.id === link.referenceId)?.projectId || panelProjectId
      if (!projectId || !link.referenceId) {
        message.warning(t('notesPage.locateSourceFailed'))
        return
      }
      navigate(`/project/${projectId}/references/view/${link.referenceId}`)
    },
    [navigate, panelProjectId, references, t]
  )

  const sendToChat = useCallback(
    (text: string) => {
      const excerpt = String(text || '').trim()
      if (!excerpt) return
      chat.current?.appendToInput(`\n\n${t('notesPage.noteFragmentPrefix')}\n${excerpt}`)
      message.success(t('notesPage.addedToChatInput'))
    },
    [t]
  )

  const contextPrompt = useCallback(
    () => notesContextPrompt({ title, note: openNote, referenceId: overviewReference?.id, markdown }, t),
    [markdown, openNote, overviewReference?.id, t, title]
  )

  const quickPhrases = useMemo(
    () => [
      { label: t('notesPage.quickOrganizeLabel'), prompt: t('notesPage.quickOrganizePrompt') },
      { label: t('notesPage.quickExtractLabel'), prompt: t('notesPage.quickExtractPrompt') },
      { label: t('notesPage.quickReviewLabel'), prompt: t('notesPage.quickReviewPrompt') }
    ],
    [t]
  )

  const scopeLabel = openNote
    ? t(
        openNote.scope === 'global'
          ? 'notesPage.scopeGlobal'
          : openNote.scope === 'project'
            ? 'notesPage.scopeProject'
            : 'notesPage.scopeReference'
      )
    : ''
  const meta = openNote
    ? [scopeLabel, formatNoteTime(openNote.updatedAt, t('notesPage.justNow'))]
        .concat(selection.size > 1 ? [t('notesPage.selectedNotesCount', { num: selection.size })] : [])
        .join(' · ')
    : overviewReference
      ? t('notesPage.overviewMeta')
      : t('notesPage.editorMetaEmpty')

  let editor: ReactNode
  if (target?.kind === 'overview') {
    editor = <ReferenceOverview notes={overviewNotes} onOpenExcerpt={openExcerpt} />
  } else if (target) {
    editor = (
      <AffineNoteEditor
        editorKey={target.noteId}
        noteId={target.noteId}
        markdown={markdown}
        snapshotJson={openNote?.affineSnapshotJson}
        blockLinks={blockLinksOf(openNote)}
        sourcePanelPlacement="top"
        readonly={false}
        emptyDescription={t('notesPage.editorEmptyDescription')}
        imageAssetDirectory={imageFolder}
        onChange={saveEdit}
        onNavigateBlock={openExcerpt}
        onSelectionMenuAction={(_action, text) => sendToChat(text)}
      />
    )
  } else {
    editor = (
      <S.Blank>
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('notesPage.emptyDescription')} />
        <Button type="primary" onClick={() => void create({ scope: 'global' })}>
          {t('notesPage.createGlobalNote')}
        </Button>
      </S.Blank>
    )
  }

  if (!projects || !references || !notes) {
    return (
      <S.Loading>
        <Spin />
      </S.Loading>
    )
  }

  return (
    <S.Shell $treeCollapsed={treeFolded}>
      <ReadingNotesTree
        tree={tree}
        noteCount={notes.length}
        projects={projects}
        target={target}
        selection={selection}
        folded={treeFolded}
        onFoldedChange={setTreeFolded}
        isOpen={(groupKey) => !closedGroups.has(groupKey)}
        onToggleGroup={toggleGroup}
        onCreate={(choice) => void create(choice)}
        onNoteClick={onNoteClick}
        onNoteContextMenu={onNoteContextMenu}
        noteMenu={noteMenu}
        onOverviewClick={openOverview}
      />
      <S.Workbench $chatCollapsed={chatFolded}>
        <S.EditorPane>
          <S.EditorBar>
            <div>
              <S.EditorTitle>{title}</S.EditorTitle>
              <S.EditorMeta>{meta}</S.EditorMeta>
            </div>
          </S.EditorBar>
          {editor}
        </S.EditorPane>
        <S.ChatPane $collapsed={chatFolded}>
          <ModuleChatPanel
            ref={chat}
            projectId={panelProjectId}
            moduleType="references"
            collapsed={chatFolded}
            onCollapsedChange={setChatFolded}
            sessionScopeKey={chatScopeKey(target)}
            sessionScopeLabel={title}
            selectedContext={target ? [{ id: title, label: title, type: 'custom' }] : []}
            selectedContextTitle={t('notesPage.currentNote')}
            contextPromptBuilder={contextPrompt}
            quickPhrases={quickPhrases}
          />
        </S.ChatPane>
      </S.Workbench>
    </S.Shell>
  )
}

const NotesPage = () => (
  <S.Page id="notes-page">
    <ReadingNotesWorkspace />
  </S.Page>
)

export default NotesPage
