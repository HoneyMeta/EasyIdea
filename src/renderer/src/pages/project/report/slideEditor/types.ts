/**
 * Slide element and page type definitions
 */

// ============ Enums ============

export const enum ShapePathFormulasKeys {
  ROUND_RECT = 'roundRect',
  ROUND_RECT_DIAGONAL = 'roundRectDiagonal',
  ROUND_RECT_SINGLE = 'roundRectSingle',
  ROUND_RECT_SAMESIDE = 'roundRectSameSide',
  CUT_RECT_DIAGONAL = 'cutRectDiagonal',
  CUT_RECT_SINGLE = 'cutRectSingle',
  CUT_RECT_SAMESIDE = 'cutRectSameSide',
  CUT_ROUND_RECT = 'cutRoundRect',
  MESSAGE = 'message',
  ROUND_MESSAGE = 'roundMessage',
  L = 'L',
  RING_RECT = 'ringRect',
  PLUS = 'plus',
  TRIANGLE = 'triangle',
  PARALLELOGRAM_LEFT = 'parallelogramLeft',
  PARALLELOGRAM_RIGHT = 'parallelogramRight',
  TRAPEZOID = 'trapezoid',
  BULLET = 'bullet',
  INDICATOR = 'indicator',
  DONUT = 'donut',
  DIAGSTRIPE = 'diagStripe'
}

export const enum ElementTypes {
  TEXT = 'text',
  IMAGE = 'image',
  SHAPE = 'shape',
  LINE = 'line',
  CHART = 'chart',
  TABLE = 'table',
  LATEX = 'latex',
  VIDEO = 'video',
  AUDIO = 'audio'
}

// ============ Common Types ============

export type GradientType = 'linear' | 'radial'
export interface GradientColor {
  pos: number
  color: string
}
export interface Gradient {
  type: GradientType
  colors: GradientColor[]
  rotate: number
}
export type LineStyleType = 'solid' | 'dashed' | 'dotted'

export interface SlideElementShadow {
  h: number
  v: number
  blur: number
  color: string
}

export interface SlideElementOutline {
  style?: LineStyleType
  width?: number
  color?: string
}

export type ElementLinkType = 'web' | 'slide'
export interface SlideElementLink {
  type: ElementLinkType
  target: string
}

// ============ Base Element ============

interface SlideBaseElement {
  id: string
  left: number
  top: number
  lock?: boolean
  groupId?: string
  width: number
  height: number
  rotate: number
  link?: SlideElementLink
  name?: string
}

// ============ Text Element ============

export type TextType =
  | 'title'
  | 'subtitle'
  | 'content'
  | 'item'
  | 'itemTitle'
  | 'notes'
  | 'header'
  | 'footer'
  | 'partNumber'
  | 'itemNumber'

export interface SlideTextElement extends SlideBaseElement {
  type: 'text'
  content: string
  defaultFontName: string
  defaultColor: string
  outline?: SlideElementOutline
  fill?: string
  lineHeight?: number
  wordSpace?: number
  opacity?: number
  shadow?: SlideElementShadow
  paragraphSpace?: number
  vertical?: boolean
  textType?: TextType
}

// ============ Image Element ============

export interface ImageOrShapeFlip {
  flipH?: boolean
  flipV?: boolean
}
export type ImageElementFilterKeys =
  | 'blur'
  | 'brightness'
  | 'contrast'
  | 'grayscale'
  | 'saturate'
  | 'hue-rotate'
  | 'opacity'
  | 'sepia'
  | 'invert'
export interface ImageElementFilters {
  blur?: string
  brightness?: string
  contrast?: string
  grayscale?: string
  saturate?: string
  'hue-rotate'?: string
  sepia?: string
  invert?: string
  opacity?: string
}

export type ImageClipDataRange = [[number, number], [number, number]]

export interface ImageElementClip {
  range: ImageClipDataRange
  shape: string
}

export type ImageType = 'pageFigure' | 'itemFigure' | 'background'

export interface SlideImageElement extends SlideBaseElement {
  type: 'image'
  fixedRatio: boolean
  src: string
  outline?: SlideElementOutline
  filters?: ImageElementFilters
  clip?: ImageElementClip
  flipH?: boolean
  flipV?: boolean
  shadow?: SlideElementShadow
  radius?: number
  colorMask?: string
  imageType?: ImageType
}

// ============ Shape Element ============

export type ShapeTextAlign = 'top' | 'middle' | 'bottom'

export interface ShapeText {
  content: string
  defaultFontName: string
  defaultColor: string
  align: ShapeTextAlign
  lineHeight?: number
  wordSpace?: number
  paragraphSpace?: number
  type?: TextType
}
export interface SlideShapeElement extends SlideBaseElement {
  type: 'shape'
  viewBox: [number, number]
  path: string
  fixedRatio: boolean
  fill: string
  gradient?: Gradient
  pattern?: string
  outline?: SlideElementOutline
  opacity?: number
  flipH?: boolean
  flipV?: boolean
  shadow?: SlideElementShadow
  special?: boolean
  text?: ShapeText
  pathFormula?: ShapePathFormulasKeys
  keypoints?: number[]
}

// ============ Line Element ============

export type LinePoint = '' | 'arrow' | 'dot'

export interface SlideLineElement extends Omit<SlideBaseElement, 'height' | 'rotate'> {
  type: 'line'
  start: [number, number]
  end: [number, number]
  style: LineStyleType
  color: string
  points: [LinePoint, LinePoint]
  shadow?: SlideElementShadow
  broken?: [number, number]
  broken2?: [number, number]
  curve?: [number, number]
  cubic?: [[number, number], [number, number]]
}

// ============ Chart Element ============

export type ChartType = 'bar' | 'column' | 'line' | 'pie' | 'ring' | 'area' | 'radar' | 'scatter'

export interface ChartOptions {
  lineSmooth?: boolean
  stack?: boolean
}

export interface ChartData {
  labels: string[]
  legends: string[]
  series: number[][]
}
export interface SlideChartElement extends SlideBaseElement {
  type: 'chart'
  fill?: string
  chartType: ChartType
  data: ChartData
  options?: ChartOptions
  outline?: SlideElementOutline
  themeColors: string[]
  textColor?: string
  lineColor?: string
}

// ============ Table Element ============

export type TextAlign = 'left' | 'center' | 'right' | 'justify'

export interface TableCellStyle {
  bold?: boolean
  em?: boolean
  underline?: boolean
  strikethrough?: boolean
  color?: string
  backcolor?: string
  fontsize?: string
  fontname?: string
  align?: TextAlign
}

export interface TableCell {
  id: string
  colspan: number
  rowspan: number
  text: string
  style?: TableCellStyle
}

export interface TableTheme {
  color: string
  rowHeader: boolean
  rowFooter: boolean
  colHeader: boolean
  colFooter: boolean
}

export interface SlideTableElement extends SlideBaseElement {
  type: 'table'
  outline: SlideElementOutline
  theme?: TableTheme
  colWidths: number[]
  cellMinHeight: number
  data: TableCell[][]
}
// ============ LaTeX Element ============

export interface SlideLatexElement extends SlideBaseElement {
  type: 'latex'
  latex: string
  path?: string
  color: string
  strokeWidth?: number
  viewBox?: [number, number]
  fixedRatio?: boolean
}

// ============ Video Element ============

export interface SlideVideoElement extends SlideBaseElement {
  type: 'video'
  src: string
  autoplay: boolean
  poster?: string
  ext?: string
}

// ============ Audio Element ============

export interface SlideAudioElement extends SlideBaseElement {
  type: 'audio'
  fixedRatio: boolean
  color: string
  loop: boolean
  autoplay: boolean
  src: string
  ext?: string
}

// ============ Union Type ============

export type SlideElement =
  | SlideTextElement
  | SlideImageElement
  | SlideShapeElement
  | SlideLineElement
  | SlideChartElement
  | SlideTableElement
  | SlideLatexElement
  | SlideVideoElement
  | SlideAudioElement

// ============ Animation ============

export type AnimationType = 'in' | 'out' | 'attention'
export type AnimationTrigger = 'click' | 'meantime' | 'auto'

export interface SlideAnimation {
  id: string
  elId: string
  effect: string
  type: AnimationType
  duration: number
  trigger: AnimationTrigger
}

// ============ Background ============

export type SlideBackgroundType = 'solid' | 'image' | 'gradient'
export type SlideBackgroundImageSize = 'cover' | 'contain' | 'repeat'

export interface SlideBackgroundImage {
  src: string
  size: SlideBackgroundImageSize
}

export interface SlideBackground {
  type: SlideBackgroundType
  color?: string
  image?: SlideBackgroundImage
  gradient?: Gradient
}

// ============ Slide Page ============

export type TurningMode =
  | 'no'
  | 'fade'
  | 'slideX'
  | 'slideY'
  | 'random'
  | 'slideX3D'
  | 'slideY3D'
  | 'rotate'
  | 'scaleY'
  | 'scaleX'
  | 'scale'
  | 'scaleReverse'

export interface NoteReply {
  id: string
  content: string
  time: number
  user: string
}

export interface SlideNote {
  id: string
  content: string
  time: number
  user: string
  elId?: string
  replies?: NoteReply[]
}

export interface SectionTag {
  id: string
  title?: string
}

export type SlideType = 'cover' | 'contents' | 'transition' | 'content' | 'end'

export interface Slide {
  id: string
  elements: SlideElement[]
  notes?: SlideNote[]
  remark?: string
  background?: SlideBackground
  animations?: SlideAnimation[]
  turningMode?: TurningMode
  sectionTag?: SectionTag
  type?: SlideType
}

// ============ Theme ============

export interface SlideTheme {
  backgroundColor: string
  themeColors: string[]
  fontColor: string
  fontName: string
  outline: SlideElementOutline
  shadow: SlideElementShadow
}

export interface SlideTemplate {
  name: string
  id: string
  cover: string
  origin?: string
}
