/**
 * Look of the mind map editor. Each tree has its own colour (TREE_COLOURS, by tree position); the
 * rest follows the notes page palette and the app theme variables.
 */
import styled, { css } from 'styled-components'

import { NoteRow } from '../styles'

export const TREE_COLOURS = ['#2563eb', '#16a34a', '#d97706', '#db2777', '#7c3aed', '#0d9488', '#ea580c', '#0891b2']

export const treeColour = (tree: number) => TREE_COLOURS[tree % TREE_COLOURS.length]

export const Workspace = styled.div`
  display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0;
  background: var(--notes-surface, var(--color-background));
`

export const Toolbar = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 7px 12px;
  border-bottom: 1px solid var(--color-border); background: var(--color-background);
  .ant-input-affix-wrapper { width: 200px; }
`

export const ToolbarSpacer = styled.div`
  flex: 1;
`

export const PendingPill = styled.span`
  display: inline-flex; align-items: center; gap: 6px; padding: 2px 4px 2px 10px; border-radius: 999px;
  background: var(--color-background-mute); color: var(--color-text-2); font-size: 12px;
`

export const SettingsCard = styled.div`
  display: flex; flex-direction: column; gap: 12px; width: 300px;
  label { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; cursor: pointer; }
  strong { display: block; color: var(--color-text); font-size: 13px; font-weight: 600; }
  small { display: block; margin-top: 2px; color: var(--color-text-3); font-size: 12px; line-height: 1.5; }
  p { margin: 0; color: var(--color-text-3); font-size: 12px; line-height: 1.6; }
`

export const CanvasFrame = styled.div`
  position: relative; flex: 1; min-height: 0; outline: none;
  .react-flow__node { cursor: default; }
  .react-flow__handle { opacity: 0; pointer-events: none; }
  .react-flow__node.dragging { opacity: 0.85; }
`

export const CanvasHost = styled.div`
  position: relative; display: flex; flex: 1; flex-direction: column; min-height: 0;
`

/** Lies over the empty canvas; only its content takes clicks. */
export const Empty = styled.div`
  position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: center;
  gap: 14px; padding: 32px; text-align: center; pointer-events: none;
  > * { pointer-events: auto; }
  p { max-width: 460px; margin: 0; color: var(--color-text-2); font-size: 13px; line-height: 1.75; }
`

export const ImportBody = styled.div`
  display: flex; flex-direction: column; gap: 12px; min-height: 96px;
  p { margin: 0; color: var(--color-text-2); line-height: 1.7; }
`

const nodeBase = css<{ $colour: string; $selected: boolean; $match: boolean; $drop: boolean }>`
  position: relative; display: flex; align-items: center; gap: 6px; box-sizing: border-box; width: 100%; height: 100%;
  border-radius: 9px; white-space: nowrap;
  outline: ${({ $selected, $drop }) => ($drop ? '2px dashed var(--color-primary)' : $selected ? '2px solid var(--color-primary)' : 'none')};
  outline-offset: 2px;
  box-shadow: ${({ $match }) => ($match ? '0 0 0 3px rgba(250, 204, 21, 0.65)' : 'none')};
  > .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
`

export const RootBox = styled.div<{ $colour: string; $selected: boolean; $match: boolean; $drop: boolean }>`
  ${nodeBase}
  padding: 0 14px; border-radius: 11px; background: ${({ $colour }) => $colour};
  color: #fff; font-size: 15px; font-weight: 700;
`

export const TopicBox = styled.div<{ $colour: string; $selected: boolean; $match: boolean; $drop: boolean }>`
  ${nodeBase}
  padding: 0 12px; border: 1.5px solid ${({ $colour }) => `${$colour}99`};
  background: var(--color-background); color: var(--color-text); font-size: 13px; font-weight: 600;
`

export const QuestionBox = styled.div<{ $colour: string; $selected: boolean; $match: boolean; $drop: boolean }>`
  ${nodeBase}
  padding: 0 6px 0 9px; border-radius: 7px; background: ${({ $colour }) => `${$colour}14`};
  color: var(--color-text-2); font-size: 12px;
  .jump { visibility: hidden; }
  &:hover .jump { visibility: visible; }
`

export const NodeIconButton = styled.button`
  display: inline-flex; flex: 0 0 auto; justify-content: center; align-items: center; width: 20px; height: 20px;
  padding: 0; border: 0; border-radius: 5px; background: transparent; color: inherit; cursor: pointer;
  &:hover { background: rgba(127, 127, 127, 0.18); }
`

export const FoldButton = styled.button<{ $colour: string }>`
  position: absolute; top: 50%; right: -11px; display: inline-flex; justify-content: center; align-items: center;
  min-width: 20px; height: 18px; padding: 0 4px; transform: translateY(-50%);
  border: 1.5px solid ${({ $colour }) => $colour}; border-radius: 999px; background: var(--color-background);
  color: ${({ $colour }) => $colour}; font-size: 10px; font-weight: 700; line-height: 1; cursor: pointer;
  z-index: 2;
`

export const LockMark = styled.span`
  display: inline-flex; flex: 0 0 auto; opacity: 0.55;
`

export const TitleInput = styled.input`
  flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: transparent;
  color: inherit; font: inherit;
`

export const AreaBox = styled.div<{ $colour: string }>`
  width: 100%; height: 100%; border: 1px dashed ${({ $colour }) => `${$colour}40`}; border-radius: 18px;
  background: ${({ $colour }) => `${$colour}0a`}; pointer-events: none;
`

export const QuestionTip = styled.div`
  max-width: 360px;
  p { margin: 0 0 6px; white-space: pre-wrap; word-break: break-word; line-height: 1.6; }
  small { display: block; opacity: 0.75; font-size: 11px; }
`

export const QuestionCard = styled.div`
  display: flex; flex-direction: column; gap: 8px; max-width: 380px;
  p { max-height: 220px; margin: 0; overflow: auto; white-space: pre-wrap; word-break: break-word; line-height: 1.6; }
  small { color: var(--color-text-3); font-size: 12px; }
`

export const ContextAnchor = styled.div`
  position: absolute; width: 1px; height: 1px;
`

// ------------------------------------------------------- notes sidebar

export const MapRow = styled(NoteRow)`
  flex-direction: row; align-items: center; gap: 7px;
  > svg { flex: 0 0 auto; opacity: 0.7; }
`

export const SectionAddButton = styled.button`
  display: inline-flex; flex: 0 0 auto; justify-content: center; align-items: center; width: 24px; height: 24px;
  padding: 0; border: 0; border-radius: 7px; background: transparent; color: var(--notes-text-muted); cursor: pointer;
  &:hover { background: var(--notes-panel-hover); color: var(--notes-text); }
`
