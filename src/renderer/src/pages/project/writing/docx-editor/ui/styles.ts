import styled, { css } from 'styled-components'

/** Review-target kind colours (SPEC §3): ai_rate orange, plagiarism yellow, proposal green, polish blue. */
export const TARGET_COLORS = {
  ai_rate: { bg: '#ffedd5', border: '#fdba74', text: '#9a3412', mark: 'rgba(249, 115, 22, 0.22)', line: '#f97316' },
  plagiarism: { bg: '#fef9c3', border: '#facc15', text: '#854d0e', mark: 'rgba(250, 204, 21, 0.3)', line: '#eab308' },
  proposal: { bg: '#dcfce7', border: '#86efac', text: '#166534', mark: 'rgba(34, 197, 94, 0.18)', line: '#22c55e' },
  polish: { bg: '#dbeafe', border: '#93c5fd', text: '#1e40af', mark: 'rgba(59, 130, 246, 0.16)', line: '#3b82f6' }
} as const

export const EditorRoot = styled.div`
  position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0;
  background: var(--color-background); color: var(--color-text); font-size: 12px;
`

export const Body = styled.div`
  position: relative; display: flex; flex: 1; min-height: 0;
`

export const SidePane = styled.div<{ $width: number }>`
  flex: 0 0 ${({ $width }) => $width}px;
  width: ${({ $width }) => $width}px;
  min-width: 0; display: flex; flex-direction: column; border-right: 1px solid var(--color-border);
  background: var(--color-background-soft);
`

export const RightPane = styled(SidePane)`
  border-right: 0; border-left: 1px solid var(--color-border);
`

export const PaneHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 32px;
  padding: 4px 8px; border-bottom: 1px solid var(--color-border); font-weight: 600; font-size: 12px;
`

export const PaneBody = styled.div`
  flex: 1; min-height: 0; overflow: auto; padding: 6px;
`

export const Scroller = styled.div<{ $mode: string }>`
  position: relative; flex: 1; min-width: 0; overflow: auto; overflow-anchor: none;
  background: color-mix(in srgb, var(--color-text) 6%, var(--color-background-soft)); outline: none;

  ${({ $mode }) =>
    $mode === 'final' &&
    css`
      .docx-del,
      .docx-p[data-mark-del] .docx-del {
        display: none;
      }
      .docx-ins {
        text-decoration: none !important;
        color: inherit !important;
      }
    `}
  ${({ $mode }) =>
    $mode === 'original' &&
    css`
      .docx-ins {
        display: none;
      }
      .docx-del {
        text-decoration: none !important;
        color: inherit !important;
      }
    `}
`

export const ZoomBox = styled.div`
  position: relative; margin: 0 auto; padding: 20px 0 40px;
`

export const Stage = styled.div`
  position: relative; transform-origin: 0 0;

  /* the app's base layer sets font-weight: normal on every element, which breaks inheritance from
     a bold run span to the colour / size spans nested inside it: document content inherits */
  & *,
  & *::before,
  & *::after {
    font-weight: inherit;
  }`

export const PageSheet = styled.div`
  position: absolute; background: #fff;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.08), 0 2px 10px rgba(15, 23, 42, 0.12); color: #000;
`

export const PageHeaderFooter = styled.div<{ $editable?: boolean }>`
  position: absolute; overflow: hidden; color: #000;
  cursor: ${({ $editable }) => ($editable ? 'text' : 'default')};
  border: 1px dashed transparent;
  &:hover {
    border-color: ${({ $editable }) => ($editable ? 'rgba(37, 99, 235, 0.35)' : 'transparent')};
  }
  .docx-p { margin: 0; }
`

export const FootnoteArea = styled.div`
  position: absolute; font-size: 12px; color: #000;
  &::before { content: ''; display: block; width: 33%; border-top: 1px solid #000; margin-bottom: 2px; }
  .docx-footnote-line { line-height: 1.35; }
  sup { margin-right: 2px; }
`

export const GapBand = styled.div`
  position: absolute; left: -2000px; right: -2000px; pointer-events: none;
  background: color-mix(in srgb, var(--color-text) 6%, var(--color-background-soft)); z-index: 3;
`

export const EditorHost = styled.div`
  position: absolute; z-index: 2;

  /* the app's base layer sets font-weight: normal on every element, which breaks inheritance from
     a bold run span to the colour / size spans nested inside it: document content inherits */
  & *,
  & *::before,
  & *::after { font-weight: inherit; }

  .ProseMirror {
    position: relative;
    /* paragraph spacing is margins (they collapse like Word's): keep the first/last inside */
    display: flow-root; outline: none; white-space: pre-wrap; word-wrap: break-word;
    font-variant-ligatures: none; color: #000; caret-color: #000; counter-reset: docx-fn docx-en;
    tab-size: 4em; line-break: strict;
    /* CJK / Latin spacing comes from the autospace plugin (Word's rules, not the browser's); Word
       does not compress CJK punctuation unless the document asks for it */
    text-autospace: no-autospace; text-spacing-trim: space-all;
  }
  .docx-autospace { margin-left: 0.25em; }

  /* ProseMirror's zero-size helper after a trailing inline node (picture, equation, field) must stay
     inline. The app's base layer makes every img display:block, which turned it into an extra empty
     line under each such paragraph (pages ran long: a 4-page proposal paginated as 5). */
  .ProseMirror img.ProseMirror-separator { display: inline !important; border: none !important; margin: 0 !important; }
  .ProseMirror[contenteditable='false'] { caret-color: transparent; }
  .docx-p { margin: 0; min-height: 1em; }
  /* an empty paragraph keeps one line (PM's trailing <br> already provides it in the editor) */
  p[data-drop-cap] {
    /* column narrowing pads blocks on the right: a floating letter must stay narrow */
    padding-right: 4px !important; padding-bottom: 0;
  }
  /* w:textAlignment center: small characters (bullets, superscripts) sit on the line's middle */
  p[data-text-align-v='center'] > .docx-num-label { vertical-align: middle; }
  .docx-p-empty:not(:has(br))::after { content: '\\200b'; }
  .docx-p[data-mark-ins] { box-shadow: inset 2px 0 0 var(--rev-color, #2563eb); }
  .docx-p[data-mark-del]::after { content: '¶'; color: #dc2626; text-decoration: line-through; }
  .docx-num-label { display: inline-block; text-indent: 0; white-space: pre; user-select: none; }
  .docx-tab { white-space: pre; }
  .docx-break-page,
  .docx-break-column { display: block; height: 0; border-top: 1px dashed rgba(100, 116, 139, 0.5); margin: 2px 0; }
  .docx-field { background: rgba(148, 163, 184, 0.18); border-radius: 2px; }
  .docx-field[data-field='PAGE'],
  .docx-field[data-field='NUMPAGES'] { background: rgba(148, 163, 184, 0.3); }
  .docx-drawing { display: inline-block; vertical-align: bottom; line-height: 0; max-width: 100%; }
  .docx-drawing img { width: 100%; height: 100%; object-fit: fill; pointer-events: none; }
  .docx-drawing-placeholder {
    display: inline-flex; align-items: center; justify-content: center; line-height: 1.2; font-size: 11px;
    color: #64748b; background: rgba(148, 163, 184, 0.08); border: 1px dashed rgba(148, 163, 184, 0.45);
    border-radius: 2px; overflow: hidden;
  }
  /* floating drawings out of the flow: placed by the controller after pagination */
  .docx-drawing-anchored { position: absolute; z-index: 1; max-width: none; }
  /* an anchor paragraph holding only out-of-flow drawings still takes its line, as in Word */
  p:has(> .docx-drawing-anchored) { min-height: 1.2em; }
  .docx-drawing-behind { z-index: -1; }
  .docx-drawing-block { display: block; }
  .docx-drawing-float-left { float: left; margin: 2px 10px 2px 0; }
  .docx-drawing-float-right { float: right; margin: 2px 0 2px 10px; }
  /* shapes with their own text (read-only) */
  .docx-shape {
    display: inline-flex; flex-direction: column; box-sizing: border-box; padding: 4px 8px; overflow: hidden;
    line-height: 1.3; white-space: pre-wrap; word-break: break-word; vertical-align: bottom; cursor: default;
  }
  .docx-shape.docx-drawing-block { display: flex; }
  .docx-textbox-p {
    display: block;
  }  .docx-drawing.docx-drawing-invisible {
    outline: none;
  }
  /* floating drawings are only outlined while hovered (selection has its own outline) */
  .docx-drawing-floating:hover { outline: 1px dotted rgba(100, 116, 139, 0.55); }
  .ProseMirror-selectednode.docx-drawing,
  .ProseMirror-selectednode.docx-math,
  .ProseMirror-selectednode.docx-field { outline: 2px solid #2563eb; outline-offset: 1px; }
  /* the math font on the equation itself, not on its wrapper: the wrapper's line box would follow
     Cambria Math's very tall line metrics and make the text line taller than Word's */
  .docx-math math,
  .docx-math.docx-math-linear { font-family: 'Cambria Math', 'STIX Two Math', 'Latin Modern Math', serif; }
  .docx-math-display { display: block; width: 100%; text-align: center; }
  /* Word sets equations at the run's font size (Cambria Math 12 pt in a 12 pt paragraph) */
  .docx-math math { font-size: 1em; }

  .docx-math-linear { font-style: italic; }
  .docx-note-ref { font-size: 0.65em; vertical-align: super; line-height: 0; color: #1d4ed8; cursor: default; }
  .docx-note-ref[data-atom='footnoteRef']::before { counter-increment: docx-fn; content: counter(docx-fn); }
  .docx-note-ref[data-custom-mark]::before { counter-increment: none; content: none; }
  .docx-note-ref[data-atom='endnoteRef']::before { counter-increment: docx-en; content: counter(docx-en, lower-roman); }
  .docx-note-ref { font-size: 0; }
  .docx-note-ref::before { font-size: 9px; }
  .docx-opaque-inline { color: #64748b; background: #f1f5f9; border-radius: 2px; font-size: 0.85em; }
  .docx-opaque-marker { display: block; height: 0; margin: 0; overflow: hidden; }
  span.docx-opaque-marker { display: inline; }
  .docx-opaque-block {
    padding: 6px 8px; margin: 4px 0; color: #64748b; background: #f8fafc; border: 1px dashed #cbd5e1;
    border-radius: 4px; font-size: 12px;
  }
  .docx-marker { display: inline; }
  .docx-link { color: inherit; text-decoration: inherit; cursor: text; }
  .docx-ins {
    text-decoration: underline; text-decoration-color: var(--rev-color, #2563eb);
    color: var(--rev-color, #2563eb);
  }
  .docx-del {
    text-decoration: line-through; text-decoration-color: var(--rev-color, #dc2626);
    color: var(--rev-color, #dc2626);
  }
  .docx-fmt-change { border-bottom: 1px dotted #7c3aed; }
  .docx-comment-range { background: rgba(250, 204, 21, 0.22); border-bottom: 1px solid rgba(234, 179, 8, 0.7); }
  .docx-comment-range.is-active { background: rgba(250, 204, 21, 0.42); }
  ${Object.entries(TARGET_COLORS)
    .map(
      ([kind, color]) => `
  .docx-target-${kind} { background: ${color.mark}; border-bottom: 2px solid ${color.line}; }
  .docx-target-${kind}.is-active { box-shadow: 0 0 0 1px ${color.line}; }`
    )
    .join('\n')}
  .docx-find-hit { background: rgba(253, 224, 71, 0.6); }
  .docx-find-hit.is-current { background: rgba(249, 115, 22, 0.55); }
  .docx-page-gap { display: block; user-select: none; pointer-events: none; }
  .docx-page-gap-inline { display: block; text-indent: 0; }
  .docx-page-gap { position: relative; }
  /* repeated table header rows at the top of a continued cell */
  .docx-header-repeat { position: absolute; left: 0; right: 0; bottom: 0; overflow: hidden; }
  .docx-header-repeat-cell { box-sizing: border-box; overflow: hidden; }
  table.docx-table { border-collapse: collapse; table-layout: fixed; margin: 0; }
  table.docx-table td {
    border-top: var(--bt, none); border-bottom: var(--bb, none); border-left: var(--bl, none);
    border-right: var(--br, none);
    /* Word's default cell margins (Normal Table): 108 twips left and right */
    padding: 0 7.2px; vertical-align: top; position: relative; word-break: break-word;
  }
  /* autofit tables: column minimums keep words whole (Word's autofit does); a squeezed table (see
     tableAutofit.ts) wraps them, drops the cell side margins and lets pictures overflow, as Word */
  table.docx-table[data-autofit]:not([data-squeezed]) td,
  table.docx-table[data-autofit]:not([data-squeezed]) td * { overflow-wrap: normal; word-break: normal; }
  table.docx-table[data-squeezed] > tbody > tr > td { padding-left: 0; padding-right: 0; }
  table.docx-table[data-squeezed] .docx-drawing { max-width: none; }
  table.docx-table > tbody > tr:first-child > td { border-top: var(--bt-edge, none); }
  table.docx-table > tbody > tr:last-child > td { border-bottom: var(--bb-edge, none); }
  table.docx-table > tbody > tr > td:first-child { border-left: var(--bl-edge, none); }
  table.docx-table > tbody > tr > td:last-child { border-right: var(--br-edge, none); }
  table.docx-table td.selectedCell::after {
    content: ''; position: absolute; inset: 0; background: rgba(37, 99, 235, 0.15); pointer-events: none;
  }
  .docx-row-ins { background: rgba(37, 99, 235, 0.06); }
  .docx-row-del { background: rgba(220, 38, 38, 0.06); text-decoration: line-through; }
  .ProseMirror-gapcursor { display: none; pointer-events: none; position: absolute; }
  .ProseMirror-gapcursor::after {
    content: ''; display: block; position: absolute; top: -2px; width: 20px; border-top: 1px solid black;
    animation: docx-cursor-blink 1.1s steps(2, start) infinite;
  }
  .ProseMirror-focused .ProseMirror-gapcursor { display: block; }
  @keyframes docx-cursor-blink {
    to { visibility: hidden; }
  }
`

export const Overlay = styled.div`
  position: absolute; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center;
  background: color-mix(in srgb, var(--color-background) 55%, transparent); backdrop-filter: blur(1px);
`

export const OverlayPanel = styled.div`
  max-width: min(440px, calc(100% - 32px)); border: 1px solid var(--color-border); border-radius: 8px;
  padding: 16px; background: var(--color-background); box-shadow: 0 14px 34px rgba(15, 23, 42, 0.18);
  font-size: 12px; line-height: 1.6;
`
