import { pathToFileURL } from 'node:url'
import { type FeatureModule, SECRET_VAULT_PREFIX } from '@libre/contracts'
import type { MessagePortMain } from 'electron'
import { workerModules } from '../modules.worker'
import type { MainToWorker, WorkerInit, WorkerToMain } from '../shared/protocol'
import { createExit } from './createExit'
import { createMigrationResolver } from './migrations'
import { createWorkerSession } from './session'

// Runs in an Electron utility process. Says it is ready, then gets its settings and a private port.

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function run(init: WorkerInit, port: MessagePortMain): Promise<void> {
  const log = (message: string) => console.error(`[worker] ${message}`)
  const send = (message: WorkerToMain) => port.postMessage(message)
  const waitingForKey = new Map<
    number,
    { resolve(key: string | null): void; reject(e: Error): void }
  >()
  let nextId = 1

  function requestKey(keyName: string): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const id = nextId++
      waitingForKey.set(id, { resolve, reject })
      send({ kind: 'getKey', id, keyName })
    })
  }

  // A separate file, so the test module is not part of the worker that gets packaged.
  const testModules: FeatureModule[] =
    init.testModule && !init.packaged
      ? [(await import(pathToFileURL(init.testModule.file).href)).testModule]
      : []

  const session = createWorkerSession({
    modules: [...workerModules, ...testModules],
    migrationsFor: createMigrationResolver({
      ...init,
      testMigrations: init.testModule?.migrations,
    }),
    dataDir: init.dataDir,
    fakePorts: init.fakePorts,
    fakeModels: init.fakeModels,
    requestKey,
    requestSecret: (id) => requestKey(SECRET_VAULT_PREFIX + id),
    emit: (channel, payload) => send({ kind: 'event', channel, payload } as WorkerToMain),
    log,
  })

  async function onMessage(message: MainToWorker): Promise<void> {
    switch (message.kind) {
      case 'request': {
        const { id } = message
        try {
          const value = await session.handle(message.channel, message.arg as never)
          send({ kind: 'response', id, ok: true, value })
        } catch (e) {
          send({ kind: 'response', id, ok: false, error: messageOf(e) })
        }
        return
      }
      case 'configure':
        return session.configure(message.settings)
      case 'key': {
        const waiting = waitingForKey.get(message.id)
        waitingForKey.delete(message.id)
        if (message.error === undefined) waiting?.resolve(message.key)
        else waiting?.reject(new Error(message.error))
        return
      }
      case 'close':
        return exit()
    }
  }

  const exit = createExit(session.close, () => process.exit(0), log)

  port.on('message', (e) => void onMessage(e.data as MainToWorker))
  // Main is gone, so nobody can use this worker any more.
  port.on('close', () => void exit())
  port.start()
}

process.parentPort.once('message', (e) => {
  const port = e.ports[0]
  if (port) void run(e.data as WorkerInit, port)
})
process.parentPort.postMessage('ready')
