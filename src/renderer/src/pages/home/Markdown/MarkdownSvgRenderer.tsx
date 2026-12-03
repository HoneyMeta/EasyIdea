/**
 * The `svg` element of rendered answers, with a right-click "preview" that opens the SVG as a PNG
 * (four times its size, on the background colour it is shown on).
 *
 * SVGs that rehypeScalableSvg could not size (units in width/height) arrive marked with
 * `data-needs-measurement`: once mounted they are measured and made adaptive in the DOM, and from
 * then on their original width and height are no longer passed, so React does not undo that.
 */
import { Eye } from '@phosphor-icons/react'
import { ImagePreviewService } from '@renderer/services/ImagePreviewService'
import { makeSvgSizeAdaptive } from '@renderer/utils/image'
import { Dropdown } from 'antd'
import { omit } from 'lodash'
import type { SVGProps } from 'react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

type Props = SVGProps<SVGSVGElement> & { 'data-needs-measurement'?: 'true'; node?: unknown }

const PAGE_COLOUR = { dark: 'rgb(15, 23, 42)', light: 'rgb(255, 255, 255)' }

const isTransparent = (colour: string) =>
  ['', 'transparent', 'rgba(0, 0, 0, 0)'].includes(
    String(colour || '')
      .trim()
      .toLowerCase()
  )

/** The first painted background behind the element, else the theme's page colour. */
function backgroundBehind(element: Element | null): string {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const colour = window.getComputedStyle(node).backgroundColor
    if (!isTransparent(colour)) return colour
  }
  return document.body.getAttribute('theme-mode') === 'dark' ? PAGE_COLOUR.dark : PAGE_COLOUR.light
}

export default function MarkdownSvgRenderer(props: Props) {
  const { t } = useTranslation()
  const svg = useRef<SVGSVGElement | null>(null)
  const adapted = useRef(false)
  const needsMeasurement = props['data-needs-measurement'] === 'true'

  useEffect(() => {
    const element = svg.current
    if (!needsMeasurement || adapted.current || !element) return
    makeSvgSizeAdaptive(element)
    adapted.current = true
  }, [needsMeasurement])

  const preview = () => {
    const element = svg.current
    if (element)
      ImagePreviewService.show(element, { format: 'png', scale: 4, backgroundColor: backgroundBehind(element) })
  }

  const { width, height, ...rest } = omit(props, ['data-needs-measurement', 'node'])
  const sizing = adapted.current ? {} : { width, height }
  const menu = { items: [{ key: 'preview', label: t('common.preview'), icon: <Eye size="1rem" />, onClick: preview }] }

  return (
    <Dropdown menu={menu} trigger={['contextMenu']}>
      <svg ref={svg} {...rest} {...sizing} />
    </Dropdown>
  )
}
