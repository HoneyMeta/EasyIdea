/**
 * Which typed messages are worth recording as questions: not slash commands on their own, not
 * one-click canned prompts, not trivial replies such as "继续" or "thanks". Also the key that finds a
 * recorded message again in a conversation. Everything here is pure.
 */
import { QUESTION_TEXT_LIMIT } from '@renderer/types/mindMap'

/** Replies that carry no question, compared after lower-casing and dropping punctuation and spaces. */
const TRIVIAL_REPLIES = new Set(
  [
    '继续',
    '继续吧',
    '请继续',
    '接着',
    '接着说',
    '然后呢',
    '好',
    '好的',
    '好滴',
    '好吧',
    '行',
    '可以',
    '对',
    '是',
    '是的',
    '嗯',
    '嗯嗯',
    '哦',
    '收到',
    '明白',
    '明白了',
    '知道了',
    '谢谢',
    '谢谢你',
    '多谢',
    '感谢',
    '没问题',
    '开始',
    '确认',
    '同意',
    '不用了',
    '你好',
    '您好',
    '在吗',
    '测试',
    'ok',
    'okay',
    'k',
    'yes',
    'yep',
    'no',
    'sure',
    'thanks',
    'thank you',
    'thx',
    'ty',
    'continue',
    'go on',
    'go ahead',
    'next',
    'got it',
    'hi',
    'hello',
    'test'
  ].map((reply) => squash(reply))
)

/** Lower-cased, without spaces, punctuation, symbols and emoji. */
function squash(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}\p{Extended_Pictographic}]+/gu, '')
}

/** Whitespace collapsed and trimmed: the form texts are compared in. */
export const normaliseText = (text: string) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .trim()

/** True for a message with nothing to file: empty, very short, or a stock reply. */
export function isTrivialQuestion(text: string): boolean {
  const squashed = squash(text)
  if (!squashed) return true
  if (TRIVIAL_REPLIES.has(squashed)) return true
  const hasCjk = /[㐀-鿿豈-﫿぀-ヿ가-힯]/.test(squashed)
  return hasCjk ? squashed.length < 3 : squashed.length < 4
}

/** True for input that is only a slash command such as "/compact" (with optional arguments-free form). */
export const isSlashCommandOnly = (text: string) => /^\/[\p{L}\p{N}_:-]+$/u.test(normaliseText(text))

/** True when `text` is one of the canned prompts (quick phrases), spacing ignored. */
export function isCannedPrompt(text: string, cannedPrompts: readonly string[] = []): boolean {
  const wanted = normaliseText(text)
  return cannedPrompts.some((prompt) => normaliseText(prompt) === wanted)
}

export type QuestionVerdict = 'record' | 'empty' | 'slash-command' | 'canned' | 'trivial'

/** Whether a typed message should be recorded, and why not. */
export function judgeQuestion(text: string, cannedPrompts: readonly string[] = []): QuestionVerdict {
  const value = normaliseText(text)
  if (!value) return 'empty'
  if (isSlashCommandOnly(value)) return 'slash-command'
  if (isCannedPrompt(value, cannedPrompts)) return 'canned'
  if (isTrivialQuestion(value)) return 'trivial'
  return 'record'
}

/** The text as stored: trimmed and cut to QUESTION_TEXT_LIMIT characters. */
export const capQuestionText = (text: string) =>
  String(text || '')
    .trim()
    .slice(0, QUESTION_TEXT_LIMIT)

/**
 * A short key of a message text (FNV-1a over the whitespace-normalised text), used to find the
 * recorded question of a chat message without storing an index over the full text.
 */
export function questionTextKey(text: string): string {
  const value = normaliseText(text)
  let hash = 0x811c9dc5
  for (let at = 0; at < value.length; at += 1) {
    hash ^= value.charCodeAt(at)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${value.length.toString(36)}-${hash.toString(36)}`
}
