/**
 * A page outline with a file type written on it (the code block's "download as SVG / PNG" icons).
 */
import type { CSSProperties, SVGProps } from 'react'

type Props = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: string | number }

/** A style object from CSS declarations ('font-size: 8px; ...'), numbers kept as numbers. */
function styleOf(declarations: string): CSSProperties {
  const entries = declarations
    .split(';')
    .map((part) => part.split(':').map((side) => side.trim()))
    .filter(([name]) => name)
    .map(([name, value]) => [
      name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      /^\d+(\.\d+)?$/.test(value) ? Number(value) : value
    ])
  return Object.fromEntries(entries)
}

/** The label's outer text box and its run (as exported from the drawing program). */
const TEXT_SIZE = 'font-size: 7.70985px; line-height: 0.8'
const THIN_LINE = 'stroke-width: 0.289119'
const LABEL_BOX = styleOf(
  `font-style: italic; ${TEXT_SIZE}; font-family: 'Times New Roman'; text-align: center; writing-mode: horizontal-tb;
   direction: ltr; text-anchor: middle; fill: none; stroke: #000000; ${THIN_LINE}; stroke-linejoin: round; stroke-dasharray: none`
)
const LABEL_RUN = styleOf(
  `font-style: normal; font-variant: normal; font-weight: normal; font-stretch: condensed; ${TEXT_SIZE}; font-family: Arial;
   fill: #000000; fill-opacity: 1; ${THIN_LINE}; stroke-dasharray: none`
)

const PAGE = {
  corner: 'm 14,2 v 4 a 2,2 0 0 0 2,2 h 4',
  sheet: 'M 15,2 H 6 A 2,2 0 0 0 4,4 v 16 a 2,2 0 0 0 2,2 h 12 a 2,2 0 0 0 2,-2 V 7 Z'
}
const LABEL_AT = { x: '12.478625', y: '17.170216' }

function labelledPage(label: string) {
  return function FileTypeIcon({ size = '1.1em', ...props }: Props) {
    const outline = {
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: '2',
      strokeLinecap: 'round',
      strokeLinejoin: 'round'
    } as const
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        version="1.1"
        id="svg4"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        {...outline}
        {...props}>
        <defs id="defs4" />
        <path id="path3" d={PAGE.corner} />
        <path id="path4" d={PAGE.sheet} />
        <text id="text4" xmlSpace="preserve" style={LABEL_BOX} {...LABEL_AT} transform="scale(0.96196394,1.03954)">
          <tspan id="tspan4" {...LABEL_AT} style={LABEL_RUN}>
            {label}
          </tspan>
        </text>
      </svg>
    )
  }
}

export const FileSvgIcon = labelledPage('SVG')
export const FilePngIcon = labelledPage('PNG')
