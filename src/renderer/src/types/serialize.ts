type JsonScalar = null | boolean | number | string

/** A JSON value: what may be stored in Redux state or an error block. */
export type Serializable = JsonScalar | { [key: string]: SerializableValue } | SerializableValue[]

// One level of nesting only: a fully recursive definition trips TS2589 (excessively deep instantiation).
type SerializableValue = JsonScalar | { [key: string]: any } | any[]

/** Built-ins that are objects but do not survive a JSON round trip (File/Blob only where they exist). */
const nonJsonClasses = (): unknown[] => [Date, RegExp, Map, Set, Error, globalThis.File, globalThis.Blob]

/**
 * Deep check that `value` is plain JSON data: null, strings, numbers,
 * booleans, arrays and plain objects of those. `undefined`, functions,
 * symbols, bigints and class instances (Date, Map, ...) are not. A cycle is
 * not reported as a problem (JSON.stringify would still fail on it).
 */
export const isSerializable = (input: unknown): boolean => {
  const visited = new Set<object>()

  const check = (node: unknown): boolean => {
    if (node === null) return true
    switch (typeof node) {
      case 'string':
      case 'number':
      case 'boolean':
        return true
      case 'object':
        break
      default:
        return false
    }
    const obj = node as object
    if (visited.has(obj)) return true
    visited.add(obj)
    if (Array.isArray(obj)) return obj.every(check)
    const proto = Object.getPrototypeOf(obj)
    if (proto !== null && proto !== Object.prototype && proto !== Array.prototype) return false
    if (nonJsonClasses().some((cls) => typeof cls === 'function' && obj instanceof cls)) return false
    return Object.values(obj).every(check)
  }

  try {
    return check(input)
  } catch {
    return false
  }
}
