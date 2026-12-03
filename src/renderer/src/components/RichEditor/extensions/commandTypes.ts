/** The editor commands the note editor's extensions add, for TipTap's typed command chains. */

/** Address and optional title of a link. */
export type LinkTarget = { href: string; title?: string }

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    enhancedLink: {
      setEnhancedLink(attributes: LinkTarget): ReturnType
      toggleEnhancedLink(attributes: LinkTarget): ReturnType
      unsetEnhancedLink(): ReturnType
    }
    enhancedMath: {
      /** a block that opens the formula box; inline formulas when `mathType` is 'inline' */
      insertMathPlaceholder(options?: { mathType?: 'block' | 'inline' }): ReturnType
    }
    imagePlaceholder: {
      /** a block that opens the image uploader */
      insertImagePlaceholder(): ReturnType
    }
  }
}
