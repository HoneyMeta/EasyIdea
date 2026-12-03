/**
 * Small line icons drawn like lucide's (24 px grid, 2 px round strokes): the code block's wrap and
 * unwrap toggles, and the loading ring.
 */
import type { SVGProps } from 'react'

type SvgProps = SVGProps<SVGSVGElement>

const LINE = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: '1em',
  height: '1em',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  strokeWidth: 2
} as const

/** A line icon from its paths, with the class names its styles expect. */
function lineIcon(paths: string[], className: string) {
  return function LineIcon(props: SvgProps) {
    return (
      <svg {...LINE} className={className} {...props}>
        {paths.map((path) => (
          <path key={path} d={path} />
        ))}
      </svg>
    )
  }
}

/** Text running round into the next line. */
export const WrapIcon = lineIcon(
  ['M3 6h18M3 12h15a3 3 0 1 1 0 6h-4', 'm16 16-2 2 2 2M3 18h7'],
  'wrap_svg__lucide wrap_svg__lucide-wrap-text wrap_svg__size-4'
)

/** Three lines of text, unwrapped. */
export const UnWrapIcon = lineIcon(
  ['M17 6.1H3M21 12.1H3M15.1 18H3'],
  'unwrap_svg__lucide unwrap_svg__lucide-text unwrap_svg__size-4'
)

/** The arc of the "180 ring" spinner (SVG Spinners by Utkarsh Verma, MIT), turned by `.animation-rotate`. */
const RING_ARC =
  'M12,4a8,8,0,0,1,7.89,6.7A1.53,1.53,0,0,0,21.38,12h0a1.5,1.5,0,0,0,1.48-1.75,11,11,0,0,0-21.72,0A1.5,1.5,0,0,0,2.62,12h0a1.53,1.53,0,0,0,1.49-1.3A8,8,0,0,1,12,4Z'

export function LoadingRing({ size = '1em', className, ...props }: SvgProps & { size?: number | string }) {
  return (
    <svg
      xmlns={LINE.xmlns}
      width={size}
      height={size}
      viewBox={LINE.viewBox}
      {...props}
      className={['animation-rotate', className].filter(Boolean).join(' ')}>
      <path fill="currentColor" d={RING_ARC} />
    </svg>
  )
}
