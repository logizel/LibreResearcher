import type { IpcEvents, IpcInvoke } from './ipc'

/** What the preload puts on `window.libre`. Screens normally use the helpers in `@libre/ui`. */
export interface LibreApi {
  invoke<K extends keyof IpcInvoke>(
    channel: K,
    ...args: Parameters<IpcInvoke[K]>
  ): ReturnType<IpcInvoke[K]>
  /** Returns a function that stops listening. */
  on<K extends keyof IpcEvents>(channel: K, cb: (payload: IpcEvents[K]) => void): () => void
}
