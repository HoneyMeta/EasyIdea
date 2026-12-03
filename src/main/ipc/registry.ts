/**
 * Small helpers for wiring IPC channels to main-process services.
 *
 * Channel names and payloads are the contract with the preload script (`window.api`); these helpers
 * only change how the handlers are declared, never what goes over the wire.
 */
import type { IpcChannel } from '@shared/IpcChannel'
import { BrowserWindow, ipcMain } from 'electron'

type InvokeEvent = Electron.IpcMainInvokeEvent
type AnyFn = (...args: any[]) => unknown

/** Keys of `T` whose values are functions. */
export type MethodKeys<T> = { [K in keyof T]-?: T[K] extends AnyFn ? K : never }[keyof T]

/** A table from channel to method name. */
export type Routes<T> = Partial<Record<IpcChannel, MethodKeys<T>>>

export function handle(channel: IpcChannel, handler: (event: InvokeEvent, ...args: any[]) => unknown): void {
  ipcMain.handle(channel, handler)
}

export function listen(channel: IpcChannel, listener: (event: Electron.IpcMainEvent, ...args: any[]) => void): void {
  ipcMain.on(channel, listener)
}

function call<T>(target: T, method: MethodKeys<T>, args: unknown[]): unknown {
  return (target[method] as AnyFn).apply(target, args)
}

/** Each method is called as `method(event, ...rendererArgs)`. */
export function routeWithEvent<T>(target: T, routes: Routes<T>): void {
  for (const [channel, method] of Object.entries(routes) as [IpcChannel, MethodKeys<T>][]) {
    handle(channel, (event, ...args) => call(target, method, [event, ...args]))
  }
}

/** Each method is called as `method(...rendererArgs)`; the event is dropped. */
export function routeArgs<T>(target: T, routes: Routes<T>): void {
  for (const [channel, method] of Object.entries(routes) as [IpcChannel, MethodKeys<T>][]) {
    handle(channel, (...withEvent) => call(target, method, withEvent.slice(1)))
  }
}

/** Send to every open window (main, ResearchClaw mini window, preview windows, ...). */
export function broadcast(channel: IpcChannel, ...payload: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, ...payload)
  }
}

/** Relay a message from one renderer to all windows. */
export function relayToAllWindows(channel: IpcChannel): void {
  listen(channel, (_event, payload) => broadcast(channel, payload))
}
