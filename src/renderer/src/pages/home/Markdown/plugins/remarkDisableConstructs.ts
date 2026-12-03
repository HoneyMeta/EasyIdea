/**
 * A remark plugin that switches micromark constructs off by name, e.g. `['codeIndented']` so that
 * four leading spaces stay a paragraph instead of becoming a code block. It appends one micromark
 * extension `{ disable: { null: names } }` to the processor's list; an empty list adds nothing.
 */
import type { Plugin, Processor } from 'unified'

export default function remarkDisableConstructs(names: string[] = []): Plugin<[], any, any> {
  return function (this: Processor) {
    if (names.length === 0) return
    const data = this.data() as { micromarkExtensions?: unknown[] }
    data.micromarkExtensions ??= []
    data.micromarkExtensions.push({ disable: { null: names } })
  }
}
