import { v4 } from 'uuid'

/** A random RFC 4122 v4 id. */
export const uuid = (): string => v4()
