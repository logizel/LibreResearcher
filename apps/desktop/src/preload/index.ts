import { contextBridge, type IpcRendererEvent, ipcRenderer } from 'electron'
import type { IpcReply, LibreApi } from '../shared/api'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '../shared/channels'

// The page can reach only these channels. Main checks every request again.
const invokable = new Set<string>(INVOKE_CHANNELS)
const listenable = new Set<string>(EVENT_CHANNELS)

const api: LibreApi = {
  invoke: (async (channel: string, arg?: unknown) => {
    if (!invokable.has(channel)) throw new Error(`Unknown channel "${channel}"`)
    const reply: IpcReply = await ipcRenderer.invoke(channel, arg)
    if (!reply.ok) throw new Error(reply.error)
    return reply.value
  }) as LibreApi['invoke'],
  on(channel, cb) {
    if (!listenable.has(channel)) throw new Error(`Unknown event "${channel}"`)
    const listener = (_event: IpcRendererEvent, payload: unknown) => cb(payload as never)
    ipcRenderer.on(channel, listener)
    return () => {
      ipcRenderer.off(channel, listener)
    }
  },
}

contextBridge.exposeInMainWorld('libre', api)
