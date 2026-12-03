/**
 * Lazily runs an async factory once and shares its promise: every `get`
 * returns the same promise, and the arguments of the first call are the ones
 * used. A rejected promise is kept as well.
 */
export class AsyncInitializer<T> {
  private pending?: Promise<T>

  constructor(private readonly create: (...args: any[]) => Promise<T>) {}

  /** Async so that a factory throwing synchronously still yields a rejected promise. */
  async get(...factoryArgs: any[]): Promise<T> {
    this.pending ??= this.create(...factoryArgs)
    return this.pending
  }
}
