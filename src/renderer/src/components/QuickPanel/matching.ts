/**
 * How the quick panel narrows its rows to what was typed after the trigger symbol: a row matches
 * when its text contains the term, or holds the term's characters in order (by pinyin for Chinese
 * text); matches are ranked from exact to merely fuzzy.
 */
import * as tinyPinyin from 'tiny-pinyin'

import type { QuickPanelListItem } from './types'

const HAN = /[一-龥]/

/** The text a row is searched by: its filter text, then its label and description when they are text. */
function haystackOf(item: QuickPanelListItem): string {
  const parts = [item.filterText ?? '']
  if (typeof item.label === 'string') parts.push(item.label)
  if (typeof item.description === 'string') parts.push(item.description)
  return parts.join('')
}

const pinyinOf = new WeakMap<QuickPanelListItem, string>()

/** Lower-case pinyin of a row's text, worked out once per row object. */
function pinyin(item: QuickPanelListItem, text: string): string {
  let spelled = pinyinOf.get(item)
  if (spelled === undefined) {
    spelled = tinyPinyin.convertToPinyin(text, '', true).toLowerCase()
    pinyinOf.set(item, spelled)
  }
  return spelled
}

/** A pattern matching the term's characters in order, with anything between them. */
function inOrder(term: string): RegExp {
  const escaped = Array.from(term, (char) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.join('.*'), 'i')
}

function matches(item: QuickPanelListItem, term: string, pattern: RegExp): boolean {
  const text = haystackOf(item)
  if (text.toLowerCase().includes(term)) return true
  if (HAN.test(text) && tinyPinyin.isSupported()) {
    try {
      return pattern.test(pinyin(item, text))
    } catch {
      return true
    }
  }
  return pattern.test(text.toLowerCase())
}

/** Higher is better: the whole text, then the label, equal to the term; then prefixes; then position. */
function rank(item: QuickPanelListItem, term: string): number {
  const text = haystackOf(item).toLowerCase()
  const label = typeof item.label === 'string' ? item.label.toLowerCase() : null
  if (text === term) return 1000
  if (label === term) return 900
  if (text.startsWith(term)) return 800
  if (label?.startsWith(term)) return 700
  const at = text.indexOf(term)
  return at >= 0 ? 600 - at : 100
}

/** The rows matching `term` (already without its symbol), best first; all rows when it is empty. */
export function narrowRows(rows: QuickPanelListItem[], term: string): QuickPanelListItem[] {
  if (!term) return rows
  const needle = term.toLowerCase()
  const pattern = inOrder(needle)
  return rows
    .filter((row) => matches(row, needle, pattern))
    .map((row, order) => ({ row, order, score: rank(row, needle) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map(({ row }) => row)
}
