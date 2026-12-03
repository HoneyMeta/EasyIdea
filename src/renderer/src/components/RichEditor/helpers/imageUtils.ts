/** Shrinking large pasted images before they are saved with the note. */

type Encoding = 'jpeg' | 'png' | 'webp'
export type ImageCompressionOptions = Partial<{
  maxWidth: number
  maxHeight: number
  quality: number
  outputFormat: Encoding
}>

/** Images above this size (1 MB by default) are compressed before saving. */
export const shouldCompressImage = (file: File, maxSize = 1024 * 1024): boolean =>
  file.size > maxSize && file.type.startsWith('image/')

/** Width and height scaled down, keeping the aspect ratio, to fit within the limits. */
function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number) {
  const ratio = width / height
  let w = width
  let h = height
  if (w > maxWidth) {
    w = maxWidth
    h = w / ratio
  }
  if (h > maxHeight) {
    h = maxHeight
    w = h * ratio
  }
  return { w, h }
}

/** The image redrawn at most `maxWidth` x `maxHeight` (1200 x 1200) and encoded at `quality` (0.8). */
export function compressImage(file: File, options: ImageCompressionOptions = {}): Promise<Blob> {
  const limits = { maxWidth: 1200, maxHeight: 1200, quality: 0.8, outputFormat: 'jpeg' as Encoding, ...options }
  return new Promise<Blob>((done, fail) => {
    const board = document.createElement('canvas')
    const pen = board.getContext('2d')
    if (!pen) return fail(new Error('无法获取 Canvas 上下文'))
    const picture = new Image()
    picture.onerror = () => fail(new Error('图片加载失败'))
    picture.onload = () => {
      const { w, h } = fitWithin(picture.width, picture.height, limits.maxWidth, limits.maxHeight)
      Object.assign(board, { width: w, height: h })
      pen.drawImage(picture, 0, 0, w, h)
      const finish = (blob: Blob | null) => (blob ? done(blob) : fail(new Error('图片压缩失败')))
      board.toBlob(finish, `image/${limits.outputFormat}`, limits.quality)
    }
    picture.src = URL.createObjectURL(file)
  })
}
