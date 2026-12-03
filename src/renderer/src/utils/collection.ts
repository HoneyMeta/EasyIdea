/**
 * Set-like operations on arrays. Items are compared by identity (primitives),
 * by a key (a one-argument selector) or by an equality function (two arguments).
 */
type Primitive = string | number | boolean | null | undefined
type KeyOrEquals<T> = ((item: T) => any) | ((a: T, b: T) => boolean)

/** Call shapes shared by both operations. */
interface ArraySetOperation {
  <T extends Primitive>(first: T[], second: T[]): T[]
  <T extends object, K>(first: T[], second: T[], keyOf: (item: T) => K): T[]
  <T extends object>(first: T[], second: T[], same: (a: T, b: T) => boolean): T[]
}

const isKeySelector = <T>(rule: KeyOrEquals<T>): rule is (item: T) => any => rule.length === 1

/** Items of `arr1` that have no match in `arr2`, in `arr1` order. */
export const getDifference = (<T>(left: T[], right: T[], rule?: KeyOrEquals<T>): T[] => {
  if (!rule) {
    const present = new Set(right)
    return left.filter((item) => !present.has(item))
  }
  if (isKeySelector(rule)) {
    const keys = new Set(right.map(rule))
    return left.filter((item) => !keys.has(rule(item)))
  }
  return left.filter((item) => !right.some((other) => rule(item, other)))
}) as ArraySetOperation

/**
 * `arr1` followed by the items of `arr2` it does not already contain.
 * With a key selector, the first item per key wins and duplicates inside
 * `arr1` are dropped too; with an equality function `arr1` is kept whole.
 */
export const getUnion = (<T>(left: T[], right: T[], rule?: KeyOrEquals<T>): T[] => {
  if (!rule) return [...new Set([...left, ...right])]
  if (isKeySelector(rule)) {
    const keys = new Set<unknown>()
    return [...left, ...right].filter((item) => {
      const key = rule(item)
      if (keys.has(key)) return false
      keys.add(key)
      return true
    })
  }
  const merged = [...left]
  for (const candidate of right) {
    if (!merged.some((kept) => rule(kept, candidate))) merged.push(candidate)
  }
  return merged
}) as ArraySetOperation
