import { describe, expect, it } from 'vitest'

import {
  chooseChatImageOutputMime,
  computeChatImageTargetSize,
  DATAHUB_CHAT_IMAGE_MAX_EDGE,
  DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES,
  estimateDataUrlBytes,
  prepareImageDataUrlForChat,
  shouldPrepareChatImage,
  shouldUseReencodedChatImage
} from '../datahubChatImage'

function buildPngDataUrl(bytes: number): string {
  return `data:image/png;base64,${Buffer.alloc(bytes, 7).toString('base64')}`
}

describe('datahubChatImage', () => {
  it('estimates decoded bytes of a base64 data URL', () => {
    expect(estimateDataUrlBytes(buildPngDataUrl(1000))).toBe(1000)
    expect(estimateDataUrlBytes(buildPngDataUrl(1001))).toBe(1001)
    expect(estimateDataUrlBytes(buildPngDataUrl(1002))).toBe(1002)
    expect(estimateDataUrlBytes('not-a-data-url')).toBe(0)
  })

  it('scales the longest edge down to the max edge and never upscales', () => {
    expect(computeChatImageTargetSize(3200, 1600)).toEqual({ width: 1600, height: 800, scaled: true })
    expect(computeChatImageTargetSize(1024, 2048)).toEqual({ width: 800, height: 1600, scaled: true })
    expect(computeChatImageTargetSize(1200, 900)).toEqual({ width: 1200, height: 900, scaled: false })
    expect(computeChatImageTargetSize(DATAHUB_CHAT_IMAGE_MAX_EDGE, 10)).toMatchObject({ scaled: false })
    expect(computeChatImageTargetSize(4000, 3000, 1000)).toEqual({ width: 1000, height: 750, scaled: true })
  })

  it('keeps PNG for transparent images and uses JPEG otherwise', () => {
    expect(chooseChatImageOutputMime(true)).toBe('image/png')
    expect(chooseChatImageOutputMime(false)).toBe('image/jpeg')
  })

  it('only adopts the re-encoded image when it was resized or got smaller', () => {
    expect(shouldUseReencodedChatImage({ originalBytes: 3_000_000, reencodedBytes: 400_000, scaled: true })).toBe(true)
    expect(shouldUseReencodedChatImage({ originalBytes: 900_000, reencodedBytes: 500_000, scaled: false })).toBe(true)
    expect(shouldUseReencodedChatImage({ originalBytes: 500_000, reencodedBytes: 900_000, scaled: false })).toBe(false)
    expect(shouldUseReencodedChatImage({ originalBytes: 500_000, reencodedBytes: 0, scaled: true })).toBe(false)
  })

  it('skips small images, SVG/GIF and non data URLs', () => {
    expect(shouldPrepareChatImage(buildPngDataUrl(DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES))).toBe(false)
    expect(shouldPrepareChatImage(buildPngDataUrl(DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES + 1))).toBe(true)
    expect(
      shouldPrepareChatImage(
        `data:image/svg+xml;base64,${Buffer.alloc(DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES * 2).toString('base64')}`
      )
    ).toBe(false)
    expect(
      shouldPrepareChatImage(
        `data:image/gif;base64,${Buffer.alloc(DATAHUB_CHAT_IMAGE_PASSTHROUGH_BYTES * 2).toString('base64')}`
      )
    ).toBe(false)
    expect(shouldPrepareChatImage('file:///C:/tmp/final.png')).toBe(false)
  })

  it('returns images that do not need preparation unchanged', async () => {
    const small = buildPngDataUrl(1024)
    await expect(prepareImageDataUrlForChat(small)).resolves.toBe(small)
    await expect(prepareImageDataUrlForChat('')).resolves.toBe('')
  })
})
