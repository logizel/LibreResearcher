import { MessageChannelMain, utilityProcess } from 'electron'
import type { WorkerInit, WorkerToMain } from '../shared/protocol'
import type { WorkerConnection } from './workerHost'

/** Starts the worker process and gives it one end of a private port. */
export function spawnWorker(file: string, init: WorkerInit): WorkerConnection {
  const child = utilityProcess.fork(file, [], { serviceName: 'LibreResearcher worker' })
  const { port1, port2 } = new MessageChannelMain()
  // The port keeps messages until the worker has loaded and takes its end.
  child.once('message', () => child.postMessage(init, [port2]))
  port1.start()
  return {
    post: (message) => port1.postMessage(message),
    onMessage: (cb) => port1.on('message', (e) => cb(e.data as WorkerToMain)),
    onExit: (cb) =>
      child.once('exit', () => {
        port1.close()
        cb()
      }),
    kill: () => child.kill(),
  }
}
