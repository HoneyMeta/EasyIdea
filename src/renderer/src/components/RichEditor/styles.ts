import styled, { css } from 'styled-components'

/*
 * Declarations are grouped per line by concern (layout, box, colours, text) so a rule reads at a glance.
 */

/** Table cells wrap their text instead of widening the table. */
const wrappingCells = css`
  .ProseMirror table, .tiptap table { table-layout: auto !important; }
  .ProseMirror table th, .ProseMirror table td, .tiptap th, .tiptap td {
    white-space: normal !important; overflow: visible !important; text-overflow: clip !important;
    word-wrap: break-word !important; word-break: break-word !important; overflow-wrap: break-word !important;
  }
  .ProseMirror table th > *, .ProseMirror table td > *, .tiptap td > *, .tiptap th > * {
    white-space: normal !important; overflow: visible !important; text-overflow: clip !important;
  }
`

export const RichEditorWrapper = styled.div<{ $isFullWidth?: boolean; $fontSize?: number }>`
  position: relative; display: flex; flex-direction: column; overflow-y: hidden;
  border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-background);
  ${wrappingCells}
  width: ${({ $isFullWidth }) => ($isFullWidth ? '100%' : '60%')};
  margin: ${({ $isFullWidth }) => ($isFullWidth ? '0' : '0 auto')};
  font-family: var(--font-family);
  ${({ $fontSize }) => ($fontSize ? `--editor-font-size: ${$fontSize}px;` : '')}
`

export const ToolbarWrapper = styled.div`
  display: flex; align-items: center; gap: 4px; padding: 4px 8px;
  border-bottom: 1px solid var(--color-border); background: var(--color-background-soft);
  overflow-x: auto; overflow-y: hidden; white-space: nowrap;
  scrollbar-width: thin; scrollbar-color: var(--color-border) var(--color-background-soft);
  &::-webkit-scrollbar-track { background: var(--color-background-soft); }
  &::-webkit-scrollbar-thumb { border-radius: 3px; background: var(--color-border); }
  &::-webkit-scrollbar-thumb:hover { background: var(--color-text-3); }
`

export const ToolbarButton = styled.button<{ $active?: boolean }>`
  display: flex; flex-shrink: 0; align-items: center; justify-content: center;
  width: 32px; height: 32px; border: none; border-radius: 4px; background: transparent;
  cursor: pointer; transition: all 0.2s ease;
  &:hover:not(:disabled) { background: var(--color-hover); }
  &:disabled { opacity: 0.5; }
  svg { width: 16px; height: 16px; }
`

export const ToolbarDivider = styled.div`
  flex-shrink: 0; width: 1px; height: 20px; margin: 0 4px; background: var(--color-border);
`

/** Read-only text stays selectable. */
const selectable = css`
  user-select: text; -webkit-user-select: text; -moz-user-select: text; -ms-user-select: text;
`

export const EditorContent = styled.div`
  position: relative; flex: 1;

  .plus-button, .drag-handle {
    display: flex; flex-shrink: 0; align-items: center; justify-content: center; z-index: 10;
    height: 1.5rem; border-radius: 0.25rem; cursor: grab;
    &:hover { background: var(--color-hover); }
    svg { width: 1.25rem; height: 1.25rem; color: var(--color-icon); }
  }
  .plus-button { width: 1.5rem; cursor: pointer; transform: translateX(calc(-1 * 1.5rem)); }
  .drag-handle { width: 1rem; transform: translateX(-0.5rem) !important; }

  .ProseMirror {
    position: relative; height: 100%;
    &:not([contenteditable='true']) {
      ${selectable} cursor: text;
      * { ${selectable} }
    }
    .rich-editor-link {
      text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 2px;
      cursor: pointer; transition: all 0.2s ease;
      &:hover {
        margin: -1px -2px; padding: 1px 2px; border-radius: 3px;
        background-color: var(--color-hover); text-decoration-thickness: 2px;
      }
    }
  }
`
