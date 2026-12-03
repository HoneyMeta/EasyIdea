/**
 * PetSprite - Codex 桌宠格式 spritesheet 渲染器
 * 逐行播帧；每行的有效帧数在贴图加载后按 alpha 通道扫描一次得出
 * （官方规范允许行内留空帧，例如 idle 只用 6/8 帧）。
 */
import type { FC } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  getPoseFrameDuration,
  PET_FRAME_HEIGHT,
  PET_FRAME_WIDTH,
  PET_POSE_ROWS,
  PET_SHEET_COLUMNS,
  PET_SHEET_ROWS,
  type PetAnimationSpecs,
  type PetPose
} from './petSkins'

type SheetMeta = {
  image: HTMLImageElement
  framesPerRow: number[]
}

const sheetMetaCache = new Map<string, Promise<SheetMeta>>()

function loadSheetMeta(spritesheetUrl: string): Promise<SheetMeta> {
  const cached = sheetMetaCache.get(spritesheetUrl)
  if (cached) {
    return cached
  }

  const promise = new Promise<SheetMeta>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) {
          resolve({ image, framesPerRow: Array(PET_SHEET_ROWS).fill(PET_SHEET_COLUMNS) })
          return
        }
        context.drawImage(image, 0, 0)

        const columnWidth = image.naturalWidth / PET_SHEET_COLUMNS
        const rowHeight = image.naturalHeight / PET_SHEET_ROWS
        const framesPerRow: number[] = []
        for (let row = 0; row < PET_SHEET_ROWS; row += 1) {
          let frames = 0
          for (let column = 0; column < PET_SHEET_COLUMNS; column += 1) {
            // 采样帧中心区域的 alpha，够判断空帧且比全帧扫描快
            const sample = context.getImageData(
              Math.floor(column * columnWidth + columnWidth * 0.2),
              Math.floor(row * rowHeight + rowHeight * 0.2),
              Math.max(1, Math.floor(columnWidth * 0.6)),
              Math.max(1, Math.floor(rowHeight * 0.6))
            ).data
            let opaque = 0
            for (let index = 3; index < sample.length; index += 4) {
              if (sample[index] > 16) {
                opaque += 1
                if (opaque > 40) break
              }
            }
            if (opaque > 40) {
              frames = column + 1
            }
          }
          framesPerRow.push(Math.max(1, frames))
        }
        resolve({ image, framesPerRow })
      } catch (error) {
        reject(error)
      }
    }
    image.onerror = () => reject(new Error(`Failed to load pet spritesheet: ${spritesheetUrl}`))
    image.src = spritesheetUrl
  })

  sheetMetaCache.set(spritesheetUrl, promise)
  promise.catch(() => sheetMetaCache.delete(spritesheetUrl))
  return promise
}

export type PetSpriteProps = {
  spritesheetUrl: string
  pose: PetPose
  /** 渲染宽度（px），高度按帧比例换算 */
  size: number
  /** 皮肤 pet.json 的 animations 规格（per-pose fps 覆盖） */
  animationSpecs?: PetAnimationSpecs
  className?: string
}

const PetSprite: FC<PetSpriteProps> = ({ spritesheetUrl, pose, size, animationSpecs, className }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [meta, setMeta] = useState<SheetMeta | null>(null)
  const poseRef = useRef<PetPose>(pose)
  poseRef.current = pose
  const specsRef = useRef<PetAnimationSpecs | undefined>(animationSpecs)
  specsRef.current = animationSpecs

  const height = useMemo(() => Math.round((size * PET_FRAME_HEIGHT) / PET_FRAME_WIDTH), [size])

  useEffect(() => {
    let cancelled = false
    setMeta(null)
    loadSheetMeta(spritesheetUrl)
      .then((loaded) => {
        if (!cancelled) {
          setMeta(loaded)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMeta(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [spritesheetUrl])

  useEffect(() => {
    if (!meta) {
      return
    }
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) {
      return
    }

    const columnWidth = meta.image.naturalWidth / PET_SHEET_COLUMNS
    const rowHeight = meta.image.naturalHeight / PET_SHEET_ROWS
    let frameHandle = 0
    let lastFrameIndex = -1
    let lastRow = -1

    const renderLoop = (time: number) => {
      const currentPose = poseRef.current
      const row = PET_POSE_ROWS[currentPose] ?? 0
      const frames = meta.framesPerRow[row] || 1
      const frameDuration = getPoseFrameDuration(currentPose, specsRef.current)
      const frameIndex = Math.floor(time / frameDuration) % frames

      if (frameIndex !== lastFrameIndex || row !== lastRow) {
        lastFrameIndex = frameIndex
        lastRow = row
        context.clearRect(0, 0, canvas.width, canvas.height)
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.drawImage(
          meta.image,
          frameIndex * columnWidth,
          row * rowHeight,
          columnWidth,
          rowHeight,
          0,
          0,
          canvas.width,
          canvas.height
        )
      }
      frameHandle = requestAnimationFrame(renderLoop)
    }

    frameHandle = requestAnimationFrame(renderLoop)
    return () => cancelAnimationFrame(frameHandle)
  }, [meta])

  return (
    <canvas
      ref={canvasRef}
      className={className}
      width={size * 2}
      height={height * 2}
      style={{ width: size, height, display: 'block', pointerEvents: 'none' }}
    />
  )
}

export default PetSprite
