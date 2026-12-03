/**
 * Building blocks of the model capability checks. The checks read a model's "base id": the part
 * of its id after the last '/', lower-cased, without a :free / (free) / :cloud suffix.
 *
 * Everything here is a function declaration, because the capability modules call these while
 * they load, inside import cycles with each other and with the rest of the app.
 */
import type { Model, ModelType } from '@renderer/types'
import { getLowerBaseModelName, isUserSelectedModelType } from '@renderer/utils'

export function baseId(model: Model): string {
  return getLowerBaseModelName(model.id)
}

/** A test on a base id. */
export type IdRule = (id: string) => boolean

export function containing(...parts: string[]): IdRule {
  return (id) => parts.some((part) => id.includes(part))
}

export function startingWith(...prefixes: string[]): IdRule {
  return (id) => prefixes.some((prefix) => id.startsWith(prefix))
}

export function oneOf(...ids: string[]): IdRule {
  const known = new Set(ids)
  return (id) => known.has(id)
}

export function matching(pattern: RegExp): IdRule {
  return (id) => pattern.test(id)
}

export function both(...rules: IdRule[]): IdRule {
  return (id) => rules.every((rule) => rule(id))
}

export function either(...rules: IdRule[]): IdRule {
  return (id) => rules.some((rule) => rule(id))
}

export function without(rule: IdRule): IdRule {
  return (id) => !rule(id)
}

/** A model check from a rule on its base id; a missing model never passes. */
export function onBaseId(rule: IdRule): (model?: Model | null) => boolean {
  return (model) => !!model && rule(baseId(model))
}

/** The same model, with its name standing in for its id (for checks that also accept names). */
export function nameAsId(model: Model): Model {
  return { ...model, id: model.name }
}

/** A check that passes when it passes for the model's id or for its name. */
export function onIdOrName(check: (model: Model) => boolean): (model?: Model | null) => boolean {
  return (model) => !!model && (check(model) || check(nameAsId(model)))
}

/** The user's own setting for a capability of this model, when they made one. */
export function userChoice(model: Model, type: ModelType): boolean | undefined {
  return isUserSelectedModelType(model, type)
}

/** Doubao models are recognised by provider or id; some of their checks also read the display name. */
export function isDoubaoModel(model: Model): boolean {
  return model.provider === 'doubao' || baseId(model).includes('doubao')
}

/** One case-insensitive pattern that matches when any of `alternatives` does. */
export function anyPattern(alternatives: readonly string[], flags = 'i'): RegExp {
  return new RegExp(alternatives.map((source) => `(?:${source})`).join('|'), flags)
}
