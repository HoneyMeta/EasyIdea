/** Generated images and found videos. */
import { loggerService } from '@logger'
import type { GenerateImageResponse } from '@renderer/types'
import type { ImageMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockStatus as Status, MessageBlockType as Kind } from '@renderer/types/newMessage'
import { createImageBlock, createVideoBlock } from '@renderer/utils/messageUtils/create'

import type { ReplyContext } from './context'

const log = loggerService.withContext('StreamMedia')

/** Shown until a generated image has a real url. */
const NO_IMAGE_YET = 'placeholder_image_url'

const imageFields = (image: GenerateImageResponse) => ({
  url: image.images?.[0] || NO_IMAGE_YET,
  metadata: { generateImageResponse: image }
})

export function createImageHandlers(ctx: ReplyContext) {
  let openId: string | null = null

  return {
    async onImageCreated() {
      if (ctx.blocks.hasInitialPlaceholder) {
        openId = ctx.blocks.initialPlaceholderBlockId!
        ctx.blocks.smartBlockUpdate(openId, { type: Kind.IMAGE, status: Status.PENDING }, Kind.IMAGE)
      } else if (!openId) {
        const block = createImageBlock(ctx.messageId, { status: Status.PENDING })
        openId = block.id
        await ctx.blocks.handleBlockTransition(block, Kind.IMAGE)
      }
    },

    onImageDelta(image: GenerateImageResponse) {
      const fields = imageFields(image)
      if (!openId) return
      const partial: Partial<ImageMessageBlock> = { ...fields, status: Status.STREAMING }
      ctx.blocks.smartBlockUpdate(openId, partial, Kind.IMAGE, true)
    },

    /** A finished image; without data it only closes the open image block. */
    async onImageGenerated(image?: GenerateImageResponse) {
      if (openId) {
        if (image) {
          ctx.blocks.smartBlockUpdate(openId, { ...imageFields(image), status: Status.SUCCESS }, Kind.IMAGE, true)
        } else {
          ctx.blocks.smartBlockUpdate(openId, { status: Status.SUCCESS }, Kind.IMAGE)
        }
        openId = null
        return
      }
      if (!image) {
        log.error('An image finished without an open image block or image data')
        return
      }
      const block = createImageBlock(ctx.messageId, { status: Status.SUCCESS, ...imageFields(image) })
      await ctx.blocks.handleBlockTransition(block, Kind.IMAGE)
    }
  }
}

type FoundVideo = { type: 'url' | 'path'; content: string }

export function createVideoHandlers(ctx: ReplyContext) {
  return {
    async onVideoSearched(video?: FoundVideo, metadata?: Record<string, any>) {
      if (!video) {
        log.warn('A video result arrived without a video')
        return
      }
      log.debug('onVideoSearched', { video, metadata })
      const isLink = video.type === 'url'
      const where = { url: isLink ? video.content : undefined, filePath: isLink ? undefined : video.content }
      if (!isLink && video.type !== 'path') where.filePath = undefined
      const block = createVideoBlock(ctx.messageId, { status: Status.SUCCESS, ...where, metadata: metadata ?? {} })
      await ctx.blocks.handleBlockTransition(block, Kind.VIDEO)
    }
  }
}
