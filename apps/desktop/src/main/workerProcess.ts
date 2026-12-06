import {
  MessageChannelMain,
  type MessagePortMain,
  type UtilityProcess,
  utilityProcess,
} from 'electron'
import type { WorkerInit, WorkerToMain } from '../shared/protocol'
import type { WorkerConnection } from './workerHost'

export type WorkerChild = Pick<UtilityProcess, 'once' | 'postMessage' | 'kill'>

/** How long to wait for a worker to end after a fatal error. */
const FATAL_EXIT_MS = 1000

/** Starts the worker process and gives it one end of a private port. */
export function spawnWorker(file: string, init: WorkerInit): WorkerConnection {
  const child = utilityProcess.fork(file, [], { serviceName: 'LibreResearcher worker' })
  const { port1, port2 } = new MessageChannelMain()
  return connectWorker(child, { ours: port1, theirs: port2 }, init)
}

export function connectWorker(
  child: WorkerChild,
  ports: { ours: MessagePortMain; theirs: MessagePortMain },
  init: WorkerInit,
): WorkerConnection {
  const { ours } = ports
  // The port keeps messages until the worker has loaded and takes its end.
  child.once('message', () => child.postMessage(init, [ports.theirs]))
  ours.start()
  return {
    post: (message) => ours.postMessage(message),
    onMessage: (cb) => ours.on('message', (e) => cb(e.data as WorkerToMain)),
    onExit(cb) {
      let ended = false
      const end = () => {
        if (ended) return
        ended = true
        ours.close()
        cb()
      }
      child.once('exit', (code) => {
        // A native crash (such as a failed allocation in ONNX Runtime) leaves no other trace.
        if (code !== 0) console.error(`The background worker exited with code ${code}`)
        end()
      })
      child.once('error', (type, location) => {
        // The third argument is a report that lists environment variables, so it is not logged.
        console.error(`The background worker failed: ${type} at ${location}`)
        child.kill()
        // Normally the exit follows. Waiting for it keeps two workers from sharing a database.
        setTimeout(end, FATAL_EXIT_MS)
      })
    },
    kill: () => child.kill(),
  }
}
