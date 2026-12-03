import type { Model } from '@renderer/types'

/** Models from EasyIdea itself, or whose id or name mentions "free". */
export const isFreeModel = ({ provider, id, name }: Model) =>
  provider === 'easyidea' || `${id}${name}`.toLocaleLowerCase().includes('free')
