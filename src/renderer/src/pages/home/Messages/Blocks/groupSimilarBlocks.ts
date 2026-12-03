/**
 * Groups a message's blocks for display: consecutive images form one gallery, and video blocks of the
 * same file (wherever they are in the message) collapse into one player. Every other block stands
 * alone, in order.
 */
import type { MessageBlock, VideoMessageBlock } from '@renderer/types/newMessage'
import { MessageBlockType } from '@renderer/types/newMessage'

export type BlockGroup = MessageBlock | MessageBlock[]

const isGroupOf = (group: BlockGroup | undefined, type: MessageBlockType): group is MessageBlock[] =>
  Array.isArray(group) && group[0].type === type

export function groupSimilarBlocks(blocks: MessageBlock[]): BlockGroup[] {
  const groups: BlockGroup[] = []
  for (const block of blocks) {
    if (block.type === MessageBlockType.IMAGE) {
      const last = groups.at(-1)
      if (isGroupOf(last, MessageBlockType.IMAGE)) last.push(block)
      else groups.push([block])
    } else if (block.type === MessageBlockType.VIDEO) {
      const file = (block as VideoMessageBlock).filePath
      const sameFile = groups.find(
        (group): group is MessageBlock[] =>
          isGroupOf(group, MessageBlockType.VIDEO) && (group[0] as VideoMessageBlock).filePath === file
      )
      if (sameFile) sameFile.push(block)
      else groups.push([block])
    } else {
      groups.push(block)
    }
  }
  return groups
}
