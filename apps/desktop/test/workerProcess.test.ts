import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectWorker, type WorkerChild } from '../src/main/workerProcess'

vi.mock('electron', () => ({}))

class FakeChild extends EventEmitter {
  posted: unknown[][] = []
  kill = vi.fn(() => true)
  postMessage(...args: unknown[]) {
    this.posted.push(args)
  }
}

const init = {
  packaged: false,
  resourcesPath: '',
  packagesDir: '',
  fakePorts: false,
  fakeModels: false,
  dataDir: '/data',
  testModule: null,
}

function setup() {
  const child = new FakeChild()
  const port = Object.assign(new EventEmitter(), {
    start: vi.fn(),
    close: vi.fn(),
    postMessage: vi.fn(),
  })
  const theirs = {}
  const connection = connectWorker(
    child as unknown as WorkerChild,
    { ours: port, theirs } as never,
    init,
  )
  const onExit = vi.fn()
  connection.onExit(onExit)
  return { child, port, theirs, connection, onExit }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('worker process', () => {
  it('hands over its port once the worker says it is ready', () => {
    const { child, theirs } = setup()
    expect(child.posted).toEqual([])
    child.emit('message', 'ready')
    expect(child.posted).toEqual([[init, [theirs]]])
  })

  it('reports an exit once', () => {
    const { child, port, onExit } = setup()
    child.emit('exit', 1)
    child.emit('exit', 1)
    expect(onExit).toHaveBeenCalledOnce()
    expect(port.close).toHaveBeenCalledOnce()
  })

  it('a fatal error ends the worker and counts as one crash', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { child, onExit } = setup()
    child.emit('error', 'FatalError', 'V8::somewhere', 'report with environment SECRET')
    expect(child.kill).toHaveBeenCalledOnce()
    child.emit('exit', 1)
    vi.runAllTimers()
    expect(onExit).toHaveBeenCalledOnce()
    expect(JSON.stringify(log.mock.calls)).toContain('FatalError')
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET')
  })

  it('still counts as a crash if no exit follows the error', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { child, onExit } = setup()
    child.emit('error', 'FatalError', 'V8::somewhere', '')
    expect(onExit).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(onExit).toHaveBeenCalledOnce()
  })
})
