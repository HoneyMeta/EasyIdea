/**
 * Look of the My Notes page. The page has its own palette (cool slate greys with a blue accent),
 * kept in `--notes-*` variables on the shell and remapped to the theme colours in dark mode.
 * Declarations are grouped per line: layout, box, colours, text.
 */
import { MODULE_CHAT_COLLAPSED_WIDTH } from '@renderer/pages/project/shared/ModuleChatPanel'
import { Button } from 'antd'
import styled, { css } from 'styled-components'

const lightPalette = css`
  --notes-surface: #f8fafc; --notes-panel: #ffffff; --notes-panel-soft: #f8fafc;
  --notes-panel-hover: #f1f5f9; --notes-panel-muted: #e8eef7;
  --notes-border: #e2e8f0; --notes-border-strong: #dbe3ee; --notes-border-hover: #cbd5e1;
  --notes-text: #0f172a; --notes-text-secondary: #334155; --notes-text-muted: #475569;
  --notes-text-subtle: #64748b; --notes-text-empty: #94a3b8;
  --notes-active-bg: #eff6ff; --notes-active-border: #bfdbfe; --notes-active-text: #1d4ed8; --notes-selected-line: #2563eb;
  --notes-shadow: rgba(15, 23, 42, 0.06); --notes-shadow-soft: rgba(15, 23, 42, 0.04);
  --notes-sidebar-shadow: rgba(148, 163, 184, 0.14);
  --notes-tree-line: rgba(100, 116, 139, 0.32); --notes-tree-line-dashed: rgba(100, 116, 139, 0.38);
`

const darkPalette = css`
  --notes-surface: var(--color-background);
  --notes-panel: color-mix(in srgb, var(--color-background-soft) 74%, var(--color-background) 26%);
  --notes-panel-soft: var(--color-background-soft);
  --notes-panel-hover: color-mix(in srgb, var(--color-background-mute) 78%, var(--color-background-soft) 22%);
  --notes-panel-muted: color-mix(in srgb, var(--color-background-mute) 68%, var(--color-background-soft) 32%);
  --notes-border: var(--color-border); --notes-border-strong: var(--color-border);
  --notes-border-hover: color-mix(in srgb, var(--color-border) 72%, var(--color-text-3) 28%);
  --notes-text: var(--color-text); --notes-text-secondary: var(--color-text-secondary);
  --notes-text-muted: var(--color-text-2); --notes-text-subtle: var(--color-text-3); --notes-text-empty: var(--color-text-3);
  --notes-active-bg: color-mix(in srgb, var(--color-primary-mute) 58%, var(--color-background-soft) 42%);
  --notes-active-border: color-mix(in srgb, var(--color-primary) 52%, var(--color-border) 48%);
  --notes-active-text: var(--color-primary); --notes-selected-line: var(--color-primary);
  --notes-shadow: rgba(0, 0, 0, 0.28); --notes-shadow-soft: rgba(0, 0, 0, 0.22);
  --notes-sidebar-shadow: rgba(255, 255, 255, 0.04);
  --notes-tree-line: var(--color-border); --notes-tree-line-dashed: var(--color-border-soft);
`

/** One line of text that ends in an ellipsis when it does not fit. */
const oneLine = css`
  min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
`

const notesMarkdown = css`
  .katex-display { max-width: 100%; overflow-x: auto; overflow-y: hidden; }
`

export const Page = styled.div`
  display: flex; flex: 1; flex-direction: column; width: 100%; min-height: 0;
`

export const Loading = styled.div`
  display: flex; flex: 1; justify-content: center; align-items: center;
`

export const Shell = styled.div<{ $treeCollapsed: boolean }>`
  ${lightPalette}
  display: grid; flex: 1; min-width: 0; min-height: 0;
  grid-template-columns: ${({ $treeCollapsed }) => ($treeCollapsed ? '52px' : 'minmax(280px, 340px)')} minmax(0, 1fr);
  background: var(--notes-surface);
  body[theme-mode='dark'] & { ${darkPalette} }
`

// ------------------------------------------------------------------ the tree

export const TreePanel = styled.aside`
  display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden;
  border-right: 1px solid var(--notes-border); box-shadow: inset -1px 0 0 var(--notes-sidebar-shadow);
  background: linear-gradient(180deg, var(--notes-panel) 0%, var(--notes-panel-soft) 100%);
  &[data-collapsed='true'] { align-items: center; }
`

export const TreeBar = styled.div`
  display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 10px 12px 8px;
  border-bottom: 1px solid var(--notes-border);
`

export const TreeHeading = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0;
  strong { color: var(--notes-text); font-size: 14px; line-height: 1.25; }
  span { color: var(--notes-text-subtle); font-size: 11px; }
`

export const CreateButton = styled(Button)`
  border-color: var(--notes-border-strong); background: var(--notes-panel); color: var(--notes-text);
  box-shadow: 0 1px 2px var(--notes-shadow);
  &:hover, &:focus {
    border-color: var(--notes-active-border) !important; background: var(--notes-active-bg) !important;
    color: var(--notes-active-text) !important;
  }
`

export const FoldButton = styled.button`
  display: inline-flex; flex: 0 0 auto; justify-content: center; align-items: center; width: 28px; height: 28px;
  border: 1px solid var(--notes-border-strong); border-radius: 8px; background: var(--notes-panel);
  color: var(--notes-text-muted); cursor: pointer;
  &:hover { border-color: var(--notes-border-hover); color: var(--notes-text); box-shadow: 0 6px 16px var(--notes-shadow); }
`

export const FoldedRail = styled.div`
  display: flex; flex: 1; justify-content: center; align-items: center; writing-mode: vertical-rl;
  color: var(--notes-text-subtle); font-size: 12px; font-weight: 700; letter-spacing: 0;
`

export const TreeScroller = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 10px; min-height: 0; overflow: auto; padding: 12px 12px 18px;
`

export const TreeSection = styled.section`
  display: flex; flex-direction: column; gap: 4px;
`

export const SectionHead = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 2px;
  color: var(--notes-text-secondary); font-size: 13px; font-weight: 700;
`

/** A row that opens or closes a group of the tree. */
export const GroupToggle = styled.button`
  display: inline-flex; flex: 1; align-items: center; gap: 6px; min-width: 0; padding: 7px 8px;
  border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer;
  span { ${oneLine} }
  &:hover { background: var(--notes-panel-hover); }
`

export const ProjectToggle = styled(GroupToggle)`
  margin-top: 2px; border: 1px solid var(--notes-border); border-radius: 10px; background: var(--notes-panel);
  box-shadow: 0 1px 2px var(--notes-shadow-soft);
`

export const ReferenceToggle = styled(GroupToggle)`
  color: var(--notes-text-muted); font-size: 12px; font-weight: 650;
`

export const Count = styled.em`
  display: inline-flex; flex: 0 0 auto; justify-content: center; align-items: center; min-width: 20px; height: 20px; padding: 0 6px;
  border-radius: 999px; background: var(--notes-panel-muted);
  color: var(--notes-text-muted); font-size: 11px; font-style: normal; font-weight: 700;
`

export const Stack = styled.div<{ $gap: number }>`
  display: flex; flex-direction: column; gap: ${({ $gap }) => $gap}px;
`

/** Children of a project (solid guide line) or of a reference (dashed). */
export const Branch = styled(Stack)<{ $dashed?: boolean }>`
  margin-left: 12px; padding-left: 12px;
  border-left: 1px ${({ $dashed }) => ($dashed ? 'dashed var(--notes-tree-line-dashed)' : 'solid var(--notes-tree-line)')};
`

export const NoteRow = styled.button<{ $active: boolean; $selected: boolean; $depth: number }>`
  display: flex; flex-direction: column; gap: 3px; width: 100%; min-width: 0;
  padding: 8px 10px 8px ${({ $depth }) => 10 + 2 * Math.max(0, $depth - 1)}px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--notes-active-border)' : 'transparent')}; border-radius: 10px;
  background: ${({ $active }) => ($active ? 'var(--notes-active-bg)' : 'transparent')};
  box-shadow: ${({ $selected }) => ($selected ? 'inset 3px 0 0 var(--notes-selected-line)' : 'none')};
  color: var(--notes-text); text-align: left; cursor: pointer;
  span { ${oneLine} font-size: 12px; font-weight: 600; line-height: 1.35; }
  &:hover { background: var(--notes-panel-hover); }
`

export const OverviewRow = styled.button<{ $active: boolean }>`
  display: flex; align-items: center; width: 100%; min-width: 0; padding: 7px 10px 7px 12px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--notes-active-border)' : 'transparent')}; border-radius: 10px;
  background: ${({ $active }) => ($active ? 'var(--notes-active-bg)' : 'var(--notes-panel-soft)')};
  color: ${({ $active }) => ($active ? 'var(--notes-text)' : 'var(--notes-text-muted)')}; text-align: left; cursor: pointer;
  span { ${oneLine} font-size: 12px; font-weight: 650; }
  &:hover { border-color: var(--notes-border-hover); color: var(--notes-text); }
`

export const TreeHint = styled.div`
  padding: 9px 10px; color: var(--notes-text-empty); font-size: 12px; line-height: 1.6;
`

// ------------------------------------------------------- editor and chat

export const Workbench = styled.main<{ $chatCollapsed: boolean }>`
  display: grid; min-width: 0; min-height: 0;
  grid-template-columns: minmax(0, 1fr)
    ${({ $chatCollapsed }) => ($chatCollapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'minmax(300px, 36%)')};
`

export const EditorPane = styled.section`
  display: flex; flex-direction: column; min-width: 0; min-height: 0;
  border-right: 1px solid var(--color-border); background: var(--color-background);
`

export const EditorBar = styled.div`
  display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 44px; padding: 7px 14px;
  border-bottom: 1px solid var(--color-border);
`

export const EditorTitle = styled.div`
  color: var(--color-text); font-size: 14px; font-weight: 700; line-height: 1.25;
`

export const EditorMeta = styled.div`
  margin-top: 1px; color: var(--color-text-3); font-size: 11px;
`

export const Blank = styled.div`
  display: flex; flex: 1; flex-direction: column; justify-content: center; align-items: center; gap: 12px;
`

export const ChatPane = styled.aside<{ $collapsed: boolean }>`
  display: flex; min-width: 0; min-height: 0; overflow: hidden;
  width: ${({ $collapsed }) => ($collapsed ? `${MODULE_CHAT_COLLAPSED_WIDTH}px` : 'auto')};
  background: var(--color-background);
`

// ------------------------------------------------- reference overview

export const OverviewScroller = styled.div`
  display: flex; flex: 1; flex-direction: column; gap: 14px; min-height: 0; overflow: auto; padding: 18px 56px 48px;
  background: var(--notes-surface);
`

export const OverviewCard = styled.article`
  display: flex; flex-direction: column; gap: 12px; max-width: 880px; padding: 18px 20px 22px;
  border: 1px solid var(--notes-border); border-radius: 14px; background: var(--notes-panel);
  box-shadow: 0 10px 28px var(--notes-shadow);
`

export const OverviewCardHead = styled.header`
  display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
`

export const OverviewCardTitle = styled.h2`
  margin: 0; color: var(--notes-text); font-size: 18px; line-height: 1.35;
`

export const OverviewCardMeta = styled.div`
  margin-top: 4px; color: var(--notes-text-subtle); font-size: 12px;
`

export const ExcerptGroup = styled.section`
  display: flex; flex-direction: column; gap: 8px;
`

export const ExcerptToggle = styled.button`
  display: inline-flex; align-items: center; gap: 6px; width: fit-content; max-width: 100%; padding: 5px 8px;
  border: 0; border-radius: 8px; background: var(--notes-panel-hover);
  color: var(--notes-text-secondary); font-size: 12px; font-weight: 700; cursor: pointer;
  &:hover { background: var(--notes-panel-muted); }
`

export const ExcerptList = styled.div`
  display: grid; gap: 8px;
`

export const ExcerptButton = styled.button`
  display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 10px 12px;
  border: 1px solid var(--notes-border-strong); border-radius: 10px; background: var(--notes-panel-soft);
  color: var(--notes-text); text-align: left; cursor: pointer;
  &:hover { border-color: var(--notes-active-border); background: var(--notes-active-bg); }
`

export const ExcerptWhere = styled.div`
  color: var(--notes-active-text); font-size: 11px; font-weight: 700;
`

export const ExcerptText = styled.div`
  max-height: 132px; overflow: auto; color: var(--notes-text-muted); font-size: 12px; line-height: 1.7;
  p { margin: 0 0 4px; }
  p:last-child { margin-bottom: 0; }
  ${notesMarkdown}
`

export const OverviewBody = styled.div`
  color: var(--notes-text); font-size: 15px; line-height: 1.85;
  h1, h2, h3 { margin: 18px 0 8px; color: var(--notes-text); line-height: 1.35; }
  h1:first-child, h2:first-child, h3:first-child, p:first-child { margin-top: 0; }
  p { margin: 0 0 12px; }
  ul, ol { margin: 0 0 12px 22px; padding: 0; }
  code { padding: 2px 5px; border-radius: 5px; background: var(--notes-panel-hover); }
  blockquote {
    margin: 12px 0; padding: 8px 12px; border-left: 3px solid var(--notes-border-hover);
    background: var(--notes-panel-soft); color: var(--notes-text-muted);
  }
  ${notesMarkdown}
`
