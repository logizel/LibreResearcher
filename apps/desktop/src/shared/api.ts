import type { IpcEvents, IpcInvoke } from '@libre/contracts'

/** What the preload puts on `window.libre`. */
export interface LibreApi {
  invoke<K extends keyof IpcInvoke>(
    channel: K,
    ...args: Parameters<IpcInvoke[K]>
  ): ReturnType<IpcInvoke[K]>
  /** Returns a function that stops listening. */
  on<K extends keyof IpcEvents>(channel: K, cb: (payload: IpcEvents[K]) => void): () => void
}

/** How main answers: errors travel as plain messages, without stack traces. */
export type IpcReply = { ok: true; value: unknown } | { ok: false; error: string }
