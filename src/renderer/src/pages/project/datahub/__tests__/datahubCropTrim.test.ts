import { describe, expect, it } from 'vitest'

import { trimUniformCropBorders } from '../datahubCropTrim'

/** 构造 RGBA 像素数组：background 填底，content 区域填前景色 */
function buildPixels(
  width: number,
  height: number,
  background: [number, number, number],
  content: { x: number; y: number; width: number; height: number; color: [number, number, number] } | null
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inContent =
        content && x >= content.x && x < content.x + content.width && y >= content.y && y < content.y + content.height
      const [r, g, b] = inContent ? content.color : background
      const offset = (y * width + x) * 4
      data[offset] = r
      data[offset + 1] = g
      data[offset + 2] = b
      data[offset + 3] = 255
    }
  }
  return data
}

describe('trimUniformCropBorders', () => {
  it('trims excess background margins down to content plus padding', () => {
    // 100x100 白底，内容在 (30,40)-(69,59)：模拟 AI 裁剪框高度偏松
    const data = buildPixels(100, 100, [255, 255, 255], {
      x: 30,
      y: 40,
      width: 40,
      height: 20,
      color: [20, 60, 200]
    })
    const trimmed = trimUniformCropBorders(data, 100, 100)
    expect(trimmed).not.toBeNull()
    // 内容边界 ±2px 呼吸边
    expect(trimmed!.left).toBe(28)
    expect(trimmed!.top).toBe(38)
    expect(trimmed!.width).toBe(44)
    expect(trimmed!.height).toBe(24)
  })

  it('keeps the crop when there is no excess margin', () => {
    const data = buildPixels(60, 60, [255, 255, 255], {
      x: 0,
      y: 0,
      width: 60,
      height: 60,
      color: [10, 10, 10]
    })
    expect(trimUniformCropBorders(data, 60, 60)).toBeNull()
  })

  it('gives up when corners are not a uniform background', () => {
    // 左上角黑、其余白：背景不可信，不收边
    const data = buildPixels(50, 50, [255, 255, 255], {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      color: [0, 0, 0]
    })
    expect(trimUniformCropBorders(data, 50, 50)).toBeNull()
  })

  it('works with non-white uniform backgrounds and transparent margins', () => {
    const data = buildPixels(80, 80, [240, 244, 248], {
      x: 10,
      y: 30,
      width: 60,
      height: 20,
      color: [200, 30, 30]
    })
    const trimmed = trimUniformCropBorders(data, 80, 80)
    expect(trimmed).not.toBeNull()
    expect(trimmed!.top).toBe(28)
    expect(trimmed!.height).toBe(24)

    // 全透明视为背景
    const transparent = new Uint8ClampedArray(40 * 40 * 4)
    for (let index = 0; index < 40 * 12; index += 1) {
      const offset = (40 * 14 + index) * 4
      transparent[offset] = 50
      transparent[offset + 1] = 50
      transparent[offset + 2] = 50
      transparent[offset + 3] = 255
    }
    const trimmedTransparent = trimUniformCropBorders(transparent, 40, 40)
    expect(trimmedTransparent).not.toBeNull()
    expect(trimmedTransparent!.top).toBe(12)
  })

  it('gives up on degenerate content instead of over-trimming', () => {
    // 纯背景（无内容）：收边到极小时放弃，保持原裁剪
    const data = buildPixels(50, 50, [255, 255, 255], null)
    expect(trimUniformCropBorders(data, 50, 50)).toBeNull()
  })
})
