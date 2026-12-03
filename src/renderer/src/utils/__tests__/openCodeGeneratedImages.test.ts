import { MessageBlockStatus, MessageBlockType, type ToolMessageBlock } from '@renderer/types/newMessage'
import { describe, expect, it } from 'vitest'

import {
  extractGeneratedImageSourcesFromOpenCodeParts,
  extractGeneratedImageSourcesFromToolBlocks,
  extractGeneratedImageSourcesFromToolOutput
} from '../openCodeGeneratedImages'

describe('openCodeGeneratedImages', () => {
  it('reads explicit display images from a JSON tool output string', () => {
    const images = extractGeneratedImageSourcesFromToolOutput({
      output: JSON.stringify({
        success: true,
        displayImages: ['file:///F:/works/EasyIdea/project/datahub/item/final.png']
      })
    })

    expect(images).toEqual(['file:///F:/works/EasyIdea/project/datahub/item/final.png'])
  })

  it('converts explicit local display image paths', () => {
    const images = extractGeneratedImageSourcesFromToolOutput({
      output: {
        success: true,
        displayImages: ['F:\\works\\EasyIdea\\project\\datahub\\item\\final.webp']
      }
    })

    expect(images).toEqual(['file:///F:/works/EasyIdea/project/datahub/item/final.webp'])
  })

  it('extracts generated images from completed OpenCode tool parts', () => {
    const images = extractGeneratedImageSourcesFromOpenCodeParts([
      {
        id: 'tool-1',
        type: 'tool',
        toolCallId: 'call-1',
        toolName: 'DatahubImageEdit',
        status: 'done',
        output: {
          displayImages: ['file:///F:/works/EasyIdea/project/datahub/item/edited.png']
        }
      }
    ])

    expect(images).toEqual(['file:///F:/works/EasyIdea/project/datahub/item/edited.png'])
  })

  it('extracts generated images from ordinary message tool blocks', () => {
    const block: ToolMessageBlock = {
      id: 'block-1',
      messageId: 'message-1',
      type: MessageBlockType.TOOL,
      status: MessageBlockStatus.SUCCESS,
      createdAt: '2026-05-14T00:00:00.000Z',
      toolId: 'tool-1',
      toolName: 'datahub_image_generate',
      metadata: {
        rawMcpToolResponse: {
          id: 'response-1',
          toolCallId: 'call-1',
          tool: {
            id: 'datahub_image_generate',
            name: 'datahub_image_generate',
            type: 'builtin'
          },
          arguments: {},
          status: 'done',
          response: {
            displayImages: ['file:///F:/works/EasyIdea/project/datahub/item/final.png']
          }
        }
      }
    }

    expect(extractGeneratedImageSourcesFromToolBlocks([block])).toEqual([
      'file:///F:/works/EasyIdea/project/datahub/item/final.png'
    ])
  })

  it('ignores image-looking assets from non-image tools unless displayImages is explicit', () => {
    const images = extractGeneratedImageSourcesFromToolOutput({
      output: {
        renderedAsset: {
          renderUri: 'file:///F:/works/EasyIdea/project/datahub/item/final.png'
        }
      }
    })

    expect(images).toEqual([])
  })
})
