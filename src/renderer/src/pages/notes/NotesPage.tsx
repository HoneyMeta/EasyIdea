/**
 * My Notes (/notes, "研究笔记" on the projects home): every reading note in one place. Global notes and
 * project notes are written here; reference notes come from the reference reader and can be read
 * one by one or all together as the reference's overall note. The middle pane edits the open note,
 * the right pane is the AI panel working on it.
 */
import { Trash } from '@phosphor-icons/react'
import AffineNoteEditor from '@renderer/components/Notes/AffineNoteEditor'
import { db } from '@renderer/databases'
import ModuleChatPanel, {
  type ModuleChatPanelHandle,
  type ModuleEmptyStateContent
} from '@renderer/pages/project/shared/ModuleChatPanel'
import { ensureDailyMap } from '@renderer/services/mindMap/store'
import { buildReadingNoteAssetDirectory } from '@renderer/services/NoteAssetStorageService'
import { ReadingNotesService } from '@renderer/services/ReadingNotesService'
import type { Project, Reference } from '@renderer/types/easyidea'
import { DAILY_MIND_MAP_ID } from '@renderer/types/mindMap'
import type { ReadingNote, ReadingNoteBlockLink } from '@renderer/types/readingNote'
import type { MenuProps } from 'antd'
import { Button, Empty, message, Modal, Spin } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { MouseEvent, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { mindMapContextPrompt } from './mindmap/mindMapContext'
import MindMapTreeGroup, { mapTitle } from './mindmap/MindMapTreeGroup'
import MindMapWorkspace from './mindmap/MindMapWorkspace'
import { useMindMaps } from './mindmap/useMindMapData'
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
  settleTarget,
  targetFromSearch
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

  const maps = useMindMaps()
  const [searchParams, setSearchParams] = useSearchParams()
  const [target, setTarget] = useState<NotesTarget | null>(() => targetFromSearch(searchParams)?.target ?? null)
  // a node of a mind map to show (from a "filed to" notice); the nonce makes the same node showable again
  const [focusRequest, setFocusRequest] = useState<{ mapId: string; nodeId: string; nonce: number }>()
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
  const openMap = target?.kind === 'mindmap' ? maps?.find((map) => map.id === target.mapId) : undefined

  const title =
    (openMap && mapTitle(openMap, t('mindMap.daily.title'), t('mindMap.sidebar.untitled'))) ||
    openNote?.title ||
    (overviewReference
      ? t('notesPage.referenceOverallTitle', { title: overviewReference.title || t('notesPage.referenceFallback') })
      : t('notesPage.myNotes'))
  const markdown = openNote ? openNote.markdown : overviewReference ? referenceOverviewMarkdown(overviewNotes, t) : ''

  // `?mindmap=…&node=…` or `?note=…`: open it, then drop the parameters from the address
  const requestedNote = useRef<string | null>(null)
  useEffect(() => {
    const asked = targetFromSearch(searchParams)
    if (!asked) return
    setTarget(asked.target)
    requestedNote.current = asked.target.kind === 'note' ? asked.target.noteId : null
    if (asked.nodeId && asked.target.kind === 'mindmap') {
      setFocusRequest({ mapId: asked.target.mapId, nodeId: asked.nodeId, nonce: Date.now() })
    }
    setSearchParams({}, { replace: true })
  }, [searchParams, setSearchParams])
  useEffect(() => {
    // a note asked for in the address waits for the note list to load before it can be found missing
    if (target?.kind === 'note' && target.noteId === requestedNote.current) {
      if (notes.length === 0) return
      requestedNote.current = null
    }
    const settled = settleTarget(target, notes)
    if (settled !== target) setTarget(settled)
  }, [notes, target])
  useEffect(() => setSelection((current) => pruneSelection(current, notes)), [notes])

  useEffect(() => {
    void ensureDailyMap()
  }, [])
  // a map that was deleted (or never existed) gives way to the daily map
  useEffect(() => {
    if (target?.kind === 'mindmap' && maps?.length && !maps.some((map) => map.id === target.mapId)) {
      setTarget({ kind: 'mindmap', mapId: DAILY_MIND_MAP_ID })
    }
  }, [maps, target])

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

  const openMapId = openMap?.id
  const contextPrompt = useCallback(
    () =>
      openMapId
        ? mindMapContextPrompt(openMapId, title, t)
        : notesContextPrompt({ title, note: openNote, referenceId: overviewReference?.id, markdown }, t),
    [markdown, openMapId, openNote, overviewReference?.id, t, title]
  )

  const quickPhrases = useMemo(
    () =>
      openMapId
        ? [
            { label: t('mindMap.quick.studyPathLabel'), prompt: t('mindMap.quick.studyPathPrompt') },
            { label: t('mindMap.quick.summaryLabel'), prompt: t('mindMap.quick.summaryPrompt') },
            { label: t('mindMap.quick.gapsLabel'), prompt: t('mindMap.quick.gapsPrompt') }
          ]
        : [
            { label: t('notesPage.quickOrganizeLabel'), prompt: t('notesPage.quickOrganizePrompt') },
            { label: t('notesPage.quickExtractLabel'), prompt: t('notesPage.quickExtractPrompt') },
            { label: t('notesPage.quickReviewLabel'), prompt: t('notesPage.quickReviewPrompt') }
          ],
    [openMapId, t]
  )
  // the empty AI panel talks about the open map or about notes (the panel's default text is about references)
  const emptyState = useMemo<ModuleEmptyStateContent>(
    () =>
      openMapId
        ? {
            badge: t('mindMap.chatEmpty.badge'),
            title: t('mindMap.chatEmpty.title'),
            description: t('mindMap.chatEmpty.description'),
            tips: [t('mindMap.chatEmpty.tipAsk'), t('mindMap.chatEmpty.tipQuick')]
          }
        : {
            badge: t('notesPage.chatEmpty.badge'),
            title: openNote ? t('notesPage.chatEmpty.titleOpen') : t('notesPage.chatEmpty.title'),
            description: t('notesPage.chatEmpty.description'),
            tips: [t('notesPage.chatEmpty.tipSelect'), t('mindMap.chatEmpty.tipQuick')]
          },
    [openMapId, openNote, t]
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
  const meta = openMap
    ? [t(openMap.kind === 'daily' ? 'mindMap.meta.daily' : 'mindMap.meta.user'), t('mindMap.meta.keys')].join(' · ')
    : openNote
      ? [scopeLabel, formatNoteTime(openNote.updatedAt, t('notesPage.justNow'))]
          .concat(selection.size > 1 ? [t('notesPage.selectedNotesCount', { num: selection.size })] : [])
          .join(' · ')
      : overviewReference
        ? t('notesPage.overviewMeta')
        : t('notesPage.editorMetaEmpty')

  let editor: ReactNode
  if (target?.kind === 'mindmap') {
    editor = openMap ? (
      <MindMapWorkspace
        key={openMap.id}
        map={openMap}
        title={title}
        focusRequest={focusRequest?.mapId === openMap.id ? focusRequest : undefined}
      />
    ) : (
      <S.Blank>
        <Spin />
      </S.Blank>
    )
  } else if (target?.kind === 'overview') {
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
        mindMaps={
          <MindMapTreeGroup
            maps={maps ?? []}
            activeMapId={target?.kind === 'mindmap' ? target.mapId : null}
            open={!closedGroups.has('mindmaps')}
            onToggle={() => toggleGroup('mindmaps')}
            onOpen={(mapId) => {
              setSelection(new Set())
              setTarget({ kind: 'mindmap', mapId })
            }}
            onDeleted={(mapId) =>
              setTarget((current) =>
                current?.kind === 'mindmap' && current.mapId === mapId
                  ? { kind: 'mindmap', mapId: DAILY_MIND_MAP_ID }
                  : current
              )
            }
          />
        }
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
            selectedContextTitle={openMap ? t('mindMap.context.current') : t('notesPage.currentNote')}
            emptyState={emptyState}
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
