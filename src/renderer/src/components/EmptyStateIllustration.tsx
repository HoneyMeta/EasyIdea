import authorsEmpty from '@renderer/assets/images/empty-states/authors-empty.webp'
import datahubEmpty from '@renderer/assets/images/empty-states/datahub-empty.webp'
import memoryEmpty from '@renderer/assets/images/empty-states/memory-empty.webp'
import referencesEmpty from '@renderer/assets/images/empty-states/references-empty.webp'
import reportEmpty from '@renderer/assets/images/empty-states/report-empty.webp'
import writingEmpty from '@renderer/assets/images/empty-states/writing-empty.webp'
import type { FC } from 'react'
import styled from 'styled-components'

const ILLUSTRATIONS = {
  authors: authorsEmpty,
  datahub: datahubEmpty,
  memory: memoryEmpty,
  references: referencesEmpty,
  report: reportEmpty,
  writing: writingEmpty
} as const

export type EmptyStateIllustrationName = keyof typeof ILLUSTRATIONS

interface EmptyStateIllustrationProps {
  name: EmptyStateIllustrationName
  /** 显示高度（px），宽度按原图比例 */
  height?: number
  /** 所在容器在深色模式下仍是浅底（如汇报的幻灯片画布）时传 false，不做反相 */
  invertInDark?: boolean
  className?: string
}

/**
 * 空状态插画：线描 + 薄荷色块。纯装饰，对读屏隐藏。
 */
const EmptyStateIllustration: FC<EmptyStateIllustrationProps> = ({
  name,
  height = 120,
  invertInDark = true,
  className
}) => (
  <Illustration
    src={ILLUSTRATIONS[name]}
    alt=""
    aria-hidden
    draggable={false}
    className={className}
    $invertInDark={invertInDark}
    // 内联高度：antd Empty 的 `.ant-empty-image img { height: 100% }` 优先级高于样式类
    style={{ height }}
  />
)

const Illustration = styled.img<{ $invertInDark: boolean }>`
  display: block; width: auto; max-width: 100%;
  object-fit: contain; user-select: none; pointer-events: none;

  /* 原图是浅底上的深灰线条，深色模式下反相并转回色相，薄荷色保持不变 */
  body[theme-mode='dark'] & {
    filter: ${({ $invertInDark }) => ($invertInDark ? 'invert(1) hue-rotate(180deg)' : 'none')};
  }
`

export default EmptyStateIllustration
