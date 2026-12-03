import { isSerializable } from '@renderer/types/serialize'

type NotSerializablePolicy = 'error' | 'omit' | 'serialize'

/**
 * JSON-encodes `value`.
 *
 * Plain JSON data is stringified directly. For anything else `onError`
 * decides: `'error'` throws, `'omit'` returns null and `'serialize'` (the
 * default) makes a best-effort copy, see {@link lenientStringify}.
 * `pretty` (default true) indents with two spaces.
 */
export const safeSerialize = (
  input: unknown,
  { onError: policy = 'serialize', pretty = true }: { onError?: NotSerializablePolicy; pretty?: boolean } = {}
): string | null => {
  const indent = pretty ? 2 : undefined

  if (isSerializable(input)) {
    try {
      return JSON.stringify(input, null, indent)
    } catch (error) {
      // Only reachable for pathological input such as extreme nesting.
      if (policy !== 'error') return null
      throw new Error(`Failed to stringify serializable value: ${error instanceof Error ? error.message : error}`)
    }
  }

  if (policy === 'error') throw new TypeError('Value is not serializable and cannot be safely serialized.')
  return policy === 'omit' ? null : lenientStringify(input, indent)
}

/**
 * Debug-grade JSON: cycles become `"[Circular]"`, functions
 * `"[Function: name]"`, symbols `"Symbol(desc)"`, regexps
 * `{RegExp: "/x/"}`, Maps objects, Sets arrays and `undefined`
 * `"[undefined]"` (including a top-level undefined).
 */
function lenientStringify(value: unknown, indent?: number): string {
  const visited = new WeakSet<object>()
  const replace = (_key: string, current: any): unknown => {
    if (typeof current === 'object' && current !== null) {
      if (visited.has(current)) return '[Circular]'
      visited.add(current)
    }
    if (current === undefined) return '[undefined]'
    if (typeof current === 'function') return `[Function: ${current.name || 'anonymous'}]`
    if (typeof current === 'symbol') return `Symbol(${String(current.description)})`
    if (current instanceof Date) return current.toISOString()
    if (current instanceof RegExp) return `{RegExp: "${current.toString()}"}`
    if (current instanceof Map) return Object.fromEntries(current.entries())
    if (current instanceof Set) return Array.from(current)
    return current
  }
  return JSON.stringify(value, replace, indent)
}
