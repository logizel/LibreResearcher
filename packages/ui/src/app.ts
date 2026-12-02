import type { IpcInvoke, LibreApi, ModuleId } from '@libre/contracts'

declare global {
  interface Window {
    /** Put there by the app's preload. Use the helpers of `@libre/ui` instead where you can. */
    libre: LibreApi
  }
}

/** Sends a request to the app. Rejects with a plain message if it fails. */
export function invoke<K extends keyof IpcInvoke>(
  channel: K,
  ...args: Parameters<IpcInvoke[K]>
): ReturnType<IpcInvoke[K]> {
  return window.libre.invoke(channel, ...args)
}

/** Calls a query of a feature module once, for example to save something from a form. */
export async function featureCall<T>(module: ModuleId, name: string, input?: unknown): Promise<T> {
  return (await window.libre.invoke('feature:call', { module, name, input })) as T
}
