/** What a code block shows. */
export type ViewMode =
  /** the code only */
  | 'source'
  /** the diagram preview only (diagram languages open on it) */
  | 'special'
  /** both, side by side */
  | 'split'
