import type { Icon, IconProps } from '@phosphor-icons/react'

/** A Phosphor icon that is 1rem large unless the caller sizes it. */
export const remSized = (Glyph: Icon) =>
  function RemSizedIcon(props: IconProps) {
    return <Glyph size="1rem" {...props} />
  }
