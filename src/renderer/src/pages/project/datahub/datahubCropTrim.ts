/**
 * 裁剪收边：AI 估算的归一化裁剪框普遍偏松（尤其高度方向常把多余背景截进来），
 * 这里以四角像素为背景参考色，从四边向内裁掉接近背景色的纯边距行/列。
 * 背景不均匀（四角颜色差异大）或收边后所剩过小时放弃，返回 null 表示保持原裁剪。
 */
export function trimUniformCropBorders(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { left: number; top: number; width: number; height: number } | null {
  const original = { left: 0, top: 0, width, height }
  if (width < 8 || height < 8) return null

  const pixelAt = (x: number, y: number) => {
    const offset = (y * width + x) * 4
    return [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]] as const
  }
  const corners = [pixelAt(0, 0), pixelAt(width - 1, 0), pixelAt(0, height - 1), pixelAt(width - 1, height - 1)]
  const background = [0, 1, 2].map((channel) => corners.reduce((sum, c) => sum + c[channel], 0) / 4)
  const CORNER_TOLERANCE = 40
  const cornersUniform = corners.every(
    (corner) =>
      Math.abs(corner[0] - background[0]) + Math.abs(corner[1] - background[1]) + Math.abs(corner[2] - background[2]) <=
      CORNER_TOLERANCE
  )
  if (!cornersUniform) return null

  const PIXEL_TOLERANCE = 48
  const isBackgroundPixel = (x: number, y: number) => {
    const [r, g, b, a] = pixelAt(x, y)
    if (a < 16) return true
    return Math.abs(r - background[0]) + Math.abs(g - background[1]) + Math.abs(b - background[2]) <= PIXEL_TOLERANCE
  }
  // 容忍极少量噪点（压缩伪影/抗锯齿）
  const rowIsEmpty = (y: number) => {
    const allowance = Math.max(2, Math.round(width * 0.004))
    let nonBackground = 0
    for (let x = 0; x < width; x += 1) {
      if (!isBackgroundPixel(x, y) && (nonBackground += 1) > allowance) return false
    }
    return true
  }
  const columnIsEmpty = (x: number, top: number, bottom: number) => {
    const allowance = Math.max(2, Math.round((bottom - top + 1) * 0.004))
    let nonBackground = 0
    for (let y = top; y <= bottom; y += 1) {
      if (!isBackgroundPixel(x, y) && (nonBackground += 1) > allowance) return false
    }
    return true
  }

  let top = 0
  while (top < height - 1 && rowIsEmpty(top)) top += 1
  let bottom = height - 1
  while (bottom > top && rowIsEmpty(bottom)) bottom -= 1
  let left = 0
  while (left < width - 1 && columnIsEmpty(left, top, bottom)) left += 1
  let right = width - 1
  while (right > left && columnIsEmpty(right, top, bottom)) right -= 1

  // 内容四周保留 2px 呼吸边
  const PAD = 2
  left = Math.max(0, left - PAD)
  top = Math.max(0, top - PAD)
  right = Math.min(width - 1, right + PAD)
  bottom = Math.min(height - 1, bottom + PAD)

  const trimmedWidth = right - left + 1
  const trimmedHeight = bottom - top + 1
  if (trimmedWidth < 4 || trimmedHeight < 4) return null
  if (trimmedWidth === original.width && trimmedHeight === original.height) return null
  return { left, top, width: trimmedWidth, height: trimmedHeight }
}
