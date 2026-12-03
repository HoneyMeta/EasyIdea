import isPropValid from '@emotion/is-prop-valid'
import type { ReactNode } from 'react'
import { StyleSheetManager as StyledSheetManager } from 'styled-components'

/**
 * Which props styled-components passes on: to a DOM element only real HTML attributes, to a
 * component everything except transient `$`-props.
 */
const forwardProp = (prop: string, target: unknown): boolean =>
  typeof target === 'string' ? isPropValid(prop) : !prop.startsWith('$')

const StyleSheetManager = ({ children }: { children: ReactNode }) => (
  <StyledSheetManager shouldForwardProp={forwardProp}>{children}</StyledSheetManager>
)

export default StyleSheetManager
