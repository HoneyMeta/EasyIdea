/**
 * Factories for chat messages and the content blocks that hang off them.
 *
 * Both kinds of object are persisted (Redux state and the Dexie `message_blocks`
 * table), so everything produced here is a plain, serialisable record: ids are
 * UUID v4 strings and timestamps are ISO-8601 strings.
 */
import { loggerService } from '@logger'
import type { Assistant, FileMetadata, Topic } from '@renderer/types'
import { FILE_TYPE } from '@renderer/types'
import type { SerializedError } from '@renderer/types/error'
import type * as B from '@renderer/types/newMessage'
import {
  AssistantMessageStatus,
  MessageBlockStatus,
  MessageBlockType,
  UserMessageStatus
} from '@renderer/types/newMessage'
import { v4 as uuidv4 } from 'uuid'

const log = loggerService.withContext('Utils:MessageUtils')

/** Identity fields every factory assigns itself; callers can never preset them. */
type Identity = 'id' | 'messageId' | 'type'

/** Optional fields a caller may preset on block `Block`, minus identity and the listed payload keys. */
type Preset<Block, Payload extends keyof Block = never> = Partial<Omit<Block, Identity | Payload>>

const timestamp = (): string => new Date().toISOString()

/** Starting status for blocks that arrive complete (translations, citations). */
const COMPLETE = { status: MessageBlockStatus.SUCCESS } as const

/**
 * Builds the fields shared by every block. A new block is `processing` with no
 * error until the caller says otherwise through `preset`.
 */
export const createBaseMessageBlock = <T extends MessageBlockType>(
  ownerId: string,
  kind: T,
  preset: Preset<B.BaseMessageBlock> = {}
): B.BaseMessageBlock & { type: T } => {
  const shell = { id: uuidv4(), messageId: ownerId, type: kind, createdAt: timestamp() }
  return { ...shell, status: MessageBlockStatus.PROCESSING, error: undefined, ...preset }
}

/** Plain answer text. */
export const createMainTextBlock = (
  ownerId: string,
  content: string,
  preset: Preset<B.MainTextMessageBlock, 'content'> = {}
): B.MainTextMessageBlock => ({ ...createBaseMessageBlock(ownerId, MessageBlockType.MAIN_TEXT, preset), content })

/** An image: either a generated/linked `url` or an uploaded image `file`. */
export const createImageBlock = (ownerId: string, preset: Preset<B.ImageMessageBlock> = {}): B.ImageMessageBlock => {
  const { url, file, metadata, ...common } = preset
  if (file && file.type !== FILE_TYPE.IMAGE) log.warn(`Image block created for a file of type "${file.type}"`)
  return { ...createBaseMessageBlock(ownerId, MessageBlockType.IMAGE, common), url, file, metadata }
}

/** Model reasoning. `thinking_millsec` falls back to 0 when absent or falsy. */
export const createThinkingBlock = (
  ownerId: string,
  content = '',
  preset: Preset<B.ThinkingMessageBlock, 'content'> = {}
): B.ThinkingMessageBlock => {
  const shell = createBaseMessageBlock(ownerId, MessageBlockType.THINKING, preset)
  return { ...shell, content, thinking_millsec: preset.thinking_millsec || 0 }
}

/** A finished translation of another block; defaults to `success`. */
export const createTranslationBlock = (
  ownerId: string,
  content: string,
  targetLanguage: string,
  preset: Preset<B.TranslationMessageBlock, 'content' | 'targetLanguage'> = {}
): B.TranslationMessageBlock => {
  const { sourceBlockId, sourceLanguage, ...common } = preset
  const shell = createBaseMessageBlock(ownerId, MessageBlockType.TRANSLATION, { ...COMPLETE, ...common })
  return { ...shell, content, targetLanguage, sourceBlockId, sourceLanguage }
}

/** A non-image attachment. Images belong in {@link createImageBlock}. */
export const createFileBlock = (
  ownerId: string,
  file: FileMetadata,
  preset: Preset<B.FileMessageBlock, 'file'> = {}
): B.FileMessageBlock => {
  if (file.type === FILE_TYPE.IMAGE) log.warn('Image attachments should go through createImageBlock')
  return { ...createBaseMessageBlock(ownerId, MessageBlockType.FILE, preset), file }
}

/** A block that only carries a serialised error; its status is `error` unless overridden. */
export const createErrorBlock = (
  ownerId: string,
  serialized: SerializedError,
  preset: Preset<B.ErrorMessageBlock, 'error'> = {}
): B.ErrorMessageBlock => {
  const failed = { status: MessageBlockStatus.ERROR, error: serialized }
  return createBaseMessageBlock(ownerId, MessageBlockType.ERROR, { ...failed, ...preset }) as B.ErrorMessageBlock
}

/**
 * Picks the starting status of a tool block: a call that already has a result
 * (content) or an error is settled, anything else is still running.
 */
function toolStatus(preset: Preset<B.ToolMessageBlock, 'toolId'>): MessageBlockStatus {
  const settled = preset.content !== undefined || preset.error !== undefined
  if (!settled) return MessageBlockStatus.PROCESSING
  return preset.error ? MessageBlockStatus.ERROR : MessageBlockStatus.SUCCESS
}

/** One tool invocation. An explicit `status` in `preset` wins over the derived one. */
export const createToolBlock = (
  ownerId: string,
  toolId: string,
  preset: Preset<B.ToolMessageBlock, 'toolId'> = {}
): B.ToolMessageBlock => {
  const { toolName, arguments: toolArgs, content, error, metadata, ...common } = preset
  const head = { status: toolStatus(preset), error, metadata }
  const shell = createBaseMessageBlock(ownerId, MessageBlockType.TOOL, { ...head, ...common })
  return { ...shell, toolId, toolName, arguments: toolArgs, content }
}

type CitationPayload = Omit<B.CitationMessageBlock, keyof B.BaseMessageBlock | 'type'>

/** Sources (web search response, memories, ...) behind an answer; defaults to `success`. */
export const createCitationBlock = (
  ownerId: string,
  sources: CitationPayload,
  preset: Partial<Omit<B.CitationMessageBlock, Identity | keyof CitationPayload>> = {}
): B.CitationMessageBlock => {
  const { response, memories, ...common } = { ...sources, ...preset }
  const shell = createBaseMessageBlock(ownerId, MessageBlockType.CITATION, { ...COMPLETE, ...common })
  return { ...shell, response, memories }
}

/** A video, given as a remote `url` or a local `filePath`. */
export const createVideoBlock = (ownerId: string, preset: Preset<B.VideoMessageBlock> = {}): B.VideoMessageBlock => {
  const { url, filePath, ...common } = preset
  return { ...createBaseMessageBlock(ownerId, MessageBlockType.VIDEO, common), url, filePath }
}

type MessageSeed = Omit<B.Message, 'role' | 'topicId' | 'assistantId' | 'createdAt' | 'status'>
type MessageOverrides = Omit<MessageSeed, 'blocks' | 'id'> & Partial<Pick<MessageSeed, 'blocks' | 'id'>>

/**
 * Creates a message record. Blocks are created separately and referenced by id;
 * user messages start as `success`, all others as `pending`.
 */
export const createMessage = (
  role: B.Message['role'],
  topicId: string,
  assistantId: string,
  overrides: MessageOverrides = {}
): B.Message => {
  const { id, blocks, ...rest } = overrides
  const blockIds = (blocks ?? []).map((blockId) => String(blockId))
  if (role !== 'system' && blockIds.length === 0) {
    log.warn('createMessage: message has no blocks yet; create them separately')
  }
  const status = role === 'user' ? UserMessageStatus.SUCCESS : AssistantMessageStatus.PENDING
  return { id: id ?? uuidv4(), role, topicId, assistantId, createdAt: timestamp(), status, blocks: blockIds, ...rest }
}

type AssistantStubOverrides = Partial<
  Omit<B.Message, Identity | 'role' | 'assistantId' | 'topicId' | 'createdAt' | 'status'>
>

/** An empty, pending assistant reply. Content blocks are attached while it streams. */
export const createAssistantMessage = (
  ownerAssistant: Assistant['id'],
  inTopic: Topic['id'],
  overrides: AssistantStubOverrides = {}
): B.Message => {
  const pending = { status: AssistantMessageStatus.PENDING, blocks: [] }
  const stub: B.Message = {
    id: uuidv4(),
    role: 'assistant',
    assistantId: ownerAssistant,
    topicId: inTopic,
    createdAt: timestamp(),
    ...pending
  }
  return { ...stub, ...overrides }
}

/**
 * Prepares an assistant reply for regeneration. The result keeps the reply's
 * identity (id, topic, question link, assistant, agent session, model and
 * creation time) and drops everything produced by the previous run: blocks,
 * mentions, metrics and usage. Any other field is not carried over.
 * Non-assistant messages are returned unchanged.
 */
export const resetAssistantMessage = (
  message: B.Message,
  updates?: Partial<Pick<B.Message, 'status' | 'updatedAt' | 'model' | 'modelId'>>
): B.Message => {
  if (message.role !== 'assistant') {
    log.warn(`resetAssistantMessage ignored message ${message.id} with role "${message.role}"`)
    return message
  }
  const { id, topicId, askId, assistantId, model, modelId, createdAt } = message
  const kept = { id, topicId, askId, assistantId, model, modelId, createdAt }
  const cleared = { blocks: [], mentions: undefined, metrics: undefined, usage: undefined }
  return { ...kept, role: 'assistant', ...cleared, status: AssistantMessageStatus.PENDING, ...updates }
}
