/**
 * Layout boxes styled from props: Box (size, position, margin, padding, border...), and the flex
 * rows and columns built on it (HStack, VStack, Center). The layout props are not passed on to the
 * DOM element.
 */
import type { CSSProperties } from 'react'
import styled from 'styled-components'

type Length = number | string

export interface BoxProps {
  width?: Length
  height?: Length
  w?: Length
  h?: Length
  color?: string
  background?: string
  flex?: string | number
  position?: string
  left?: Length
  top?: Length
  right?: Length
  bottom?: Length
  opacity?: string | number
  borderRadius?: Length
  border?: string
  gap?: Length
  /** Margins: shorthand (m / margin, as CSS) and sides (mt / marginTop, ...). */
  m?: string
  margin?: string
  mt?: Length
  marginTop?: Length
  mb?: Length
  marginBottom?: Length
  ml?: Length
  marginLeft?: Length
  mr?: Length
  marginRight?: Length
  /** Paddings, likewise. */
  p?: string
  padding?: string
  pt?: Length
  paddingTop?: Length
  pb?: Length
  paddingBottom?: Length
  pl?: Length
  paddingLeft?: Length
  pr?: Length
  paddingRight?: Length
}

type Alignment = 'center' | 'flex-start' | 'flex-end' | 'space-between'

export interface StackProps extends BoxProps {
  justifyContent?: Alignment
  alignItems?: Alignment
  flexDirection?: CSSProperties['flexDirection']
}

const LAYOUT_PROPS = new Set<string>([
  ...'width height w h color background flex position left top right bottom opacity borderRadius border gap'.split(' '),
  ...'m margin mt marginTop mb marginBottom ml marginLeft mr marginRight'.split(' '),
  ...'p padding pt paddingTop pb paddingBottom pl paddingLeft pr paddingRight'.split(' '),
  ...'justifyContent alignItems flexDirection'.split(' ')
])

/** A length for CSS: numbers and bare numbers in px, other units and 'auto' as they are; empty stays empty. */
function length(value?: Length): Length | undefined {
  if (!value) return value
  if (typeof value === 'number' || !/(px|vw|vh|%|auto)$/.test(value)) return `${value}px`
  return value
}

/** Each side's value: the short prop, else the long one. */
const side = (short?: Length, long?: Length) => (short || long ? length(short ?? long) : undefined)

function boxStyles(box: BoxProps): string {
  const declarations: Array<[string, Length | undefined]> = [
    ['width', box.width || box.w ? length(box.width ?? box.w) : 'auto'],
    ['height', box.height || box.h ? length(box.height || box.h) : 'auto'],
    ['color', box.color || undefined],
    ['background', box.background || undefined],
    ['flex', box.flex || 'none'],
    ['position', box.position || undefined],
    ...(['left', 'right', 'bottom', 'top'] as const).map((edge): [string, Length] => [
      edge,
      length(box[edge]) || 'auto'
    ]),
    ['gap', box.gap ? length(box.gap) : 0],
    ['opacity', box.opacity ?? 1],
    ['border-radius', length(box.borderRadius) || 0],
    ['box-sizing', 'border-box'],
    ['border', box.border || 'none'],
    ['margin', box.m || box.margin ? (box.m ?? box.margin) : undefined],
    ['margin-top', side(box.mt, box.marginTop)],
    ['margin-bottom', side(box.mb, box.marginBottom)],
    ['margin-left', side(box.ml, box.marginLeft)],
    ['margin-right', side(box.mr, box.marginRight)],
    ['padding', box.p || box.padding ? (box.p ?? box.padding) : undefined],
    ['padding-top', side(box.pt, box.paddingTop)],
    ['padding-bottom', side(box.pb, box.paddingBottom)],
    ['padding-left', side(box.pl, box.paddingLeft)],
    ['padding-right', side(box.pr, box.paddingRight)]
  ]
  return declarations
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([name, value]) => `${name}: ${value};`)
    .join(' ')
}

export const Box = styled.div.withConfig({ shouldForwardProp: (prop) => !LAYOUT_PROPS.has(prop) })<BoxProps>`
  ${boxStyles}
`

/** A flex box; its items start at the top left unless aligned otherwise. */
export const Stack = styled(Box)<StackProps>`
  display: flex; flex-direction: ${({ flexDirection }) => flexDirection ?? 'row'};
  justify-content: ${({ justifyContent }) => justifyContent ?? 'flex-start'};
  align-items: ${({ alignItems }) => alignItems ?? 'flex-start'};
`

export const Center = styled(Stack)`
  justify-content: center; align-items: center;
`

export const HStack = styled(Stack)`
  flex-direction: row;
`

export const VStack = styled(Stack)`
  flex-direction: column;
`
