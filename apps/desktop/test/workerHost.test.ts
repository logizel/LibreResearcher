import { newId, type Project, ProjectIdSchema, type Settings } from '@libre/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkerHost, type WorkerConnection } from '../src/main/workerHost'
import type { MainToWorker, WorkerToMain } from '../src/shared/protocol'

const project: Project = {
  id: ProjectIdSchema.parse(newId('prj')),
  name: 'P',
  topic: '',
  venue: '',
  yearFrom: 2020,
  yearTo: 2025,
  createdAt: 1,
}
const settings: Settings = { providers: [], assignments: [] }

type Reply = { ok: true; value: unknown } | { ok: false; error: string } | 'hang' | 'crash'

class FakeWorker implements WorkerConnection {
  posted: MainToWorker[] = []
  killed = false
  exited = false
  #message: (m: WorkerToMain) => void = () => {}
  #exit: () => void = () => {}

  constructor(
    private reply: (channel: string, arg: unknown) => Reply,
    private closes = true,
  ) {}

  post(m: MainToWorker): void {
    this.posted.push(m)
    queueMicrotask(() => {
      if (m.kind === 'close' && this.closes) return this.exit()
      if (m.kind !== 'request') return
      const r = this.reply(m.channel, m.arg)
      if (r === 'crash') this.exit()
      else if (r !== 'hang') this.send({ kind: 'response', id: m.id, ...r })
    })
  }
  onMessage(cb: (m: WorkerToMain) => void): void {
    this.#message = cb
  }
  onExit(cb: () => void): void {
    this.#exit = cb
  }
  kill(): void {
    this.killed = true
    this.exit()
  }
  send(m: WorkerToMain): void {
    this.#message(m)
  }
  exit(): void {
    if (this.exited) return
    this.exited = true
    this.#exit()
  }
  kinds(): string[] {
    return this.posted.map((m) => (m.kind === 'request' ? m.channel : m.kind))
  }
}

const answer = (channel: string): Reply =>
  channel === 'jobs:list' ? { ok: true, value: [{ id: 'j1' }] } : { ok: true, value: project }

function setup(
  makeWorker: (n: number) => FakeWorker = () => new FakeWorker(answer),
  checkTarget: (channel: string, dir: string) => void = () => {},
) {
  const workers: FakeWorker[] = []
  const onEvent = vi.fn()
  const onError = vi.fn()
  const getKey = vi.fn((): string | null => 'k')
  const host = createWorkerHost({
    spawn: () => {
      const w = makeWorker(workers.length)
      workers.push(w)
      return w
    },
    getSettings: () => settings,
    getKey,
    onEvent,
    onError,
    checkTarget,
    stopTimeoutMs: 20,
  })
  return { host, workers, onEvent, onError, getKey }
}

/** The payloads of one kind of event, oldest first. */
const eventsOf = (onEvent: { mock: { calls: unknown[][] } }, channel: string) =>
  onEvent.mock.calls.filter(([c]) => c === channel).map(([, payload]) => payload)

const settle = () => new Promise((r) => setTimeout(r, 5))
afterEach(() => {
  vi.restoreAllMocks()
})

describe('worker host', () => {
  it('opens a project, configuring the worker first', async () => {
    const { host, workers } = setup()
    expect(host.current()).toBeNull()
    expect(await host.open({ dir: '/a' })).toEqual(project)
    expect(host.current()).toEqual(project)
    expect(workers[0]?.kinds()).toEqual(['configure', 'project:open'])
  })

  it('refuses calls while no project is open', async () => {
    const { host } = setup()
    await expect(host.call('jobs:list', undefined)).rejects.toThrow(/open a project/i)
  })

  it('opening another project closes the first worker cleanly', async () => {
    const { host, workers, onError } = setup()
    await host.open({ dir: '/a' })
    await host.open({ dir: '/b' })
    expect(workers).toHaveLength(2)
    expect(workers[0]?.kinds()).toContain('close')
    expect(workers[0]?.exited).toBe(true)
    expect(workers[0]?.killed).toBe(false)
    expect(onError).not.toHaveBeenCalled()
  })

  it('two opens at once run one after the other', async () => {
    const { host, workers } = setup()
    await Promise.all([host.open({ dir: '/a' }), host.open({ dir: '/b' })])
    expect(workers.map((w) => w.exited)).toEqual([true, false])
  })

  it('goes back to the previous project when the new one fails to open', async () => {
    const { host, workers } = setup(
      (n) =>
        new FakeWorker((channel, arg) =>
          n === 1 && (arg as { dir?: string })?.dir === '/bad'
            ? { ok: false, error: 'Migration failed for module "ideas"' }
            : answer(channel),
        ),
    )
    await host.open({ dir: '/a' })
    await expect(host.open({ dir: '/bad' })).rejects.toThrow('Migration failed for module "ideas"')
    expect(host.current()).toEqual(project)
    expect(workers.at(-1)?.posted.at(-1)).toMatchObject({ arg: { dir: '/a' } })
  })

  it('a wrong folder leaves the open project and its worker alone', async () => {
    const { host, workers, onEvent } = setup(undefined, (_channel, dir) => {
      if (dir === '/wrong') throw new Error('There is no project in /wrong.')
    })
    await host.open({ dir: '/a' })
    const posted = workers[0]?.posted.length
    await expect(host.open({ dir: '/wrong' })).rejects.toThrow('no project in /wrong')
    await expect(
      host.create({ dir: '/wrong', name: '', topic: '', venue: '', yearFrom: 1, yearTo: 2 }),
    ).rejects.toThrow('no project in /wrong')
    expect(workers).toHaveLength(1)
    expect(workers[0]?.posted).toHaveLength(posted ?? -1)
    expect(host.current()).toEqual(project)
    workers[0]?.send({ kind: 'event', channel: 'jobs:updated', payload: { id: 'x' } as never })
    expect(eventsOf(onEvent, 'jobs:updated')).toHaveLength(1)
    // The restart budget is untouched too: a crash still restarts the worker.
    workers[0]?.exit()
    await settle()
    expect(workers).toHaveLength(2)
  })

  it('a crash while opening is an error, not a restart loop', async () => {
    const { host, workers } = setup(() => new FakeWorker(() => 'crash'))
    await expect(host.open({ dir: '/a' })).rejects.toThrow(/stopped unexpectedly/)
    await settle()
    expect(workers).toHaveLength(1)
    expect(host.current()).toBeNull()
  })

  it('after a crash: rejects pending calls, restarts once, reopens, refreshes jobs', async () => {
    const { host, workers, onEvent, onError } = setup(
      (n) =>
        new FakeWorker((channel) =>
          n === 0 && channel === 'audit:list' ? 'hang' : answer(channel),
        ),
    )
    await host.open({ dir: '/a' })
    const pending = host.call('audit:list', undefined)
    await settle()
    workers[0]?.exit()
    await expect(pending).rejects.toThrow(/stopped unexpectedly/)
    await settle()
    expect(workers).toHaveLength(2)
    expect(workers[1]?.kinds()).toEqual(['configure', 'project:open', 'jobs:list'])
    expect(onEvent).toHaveBeenCalledWith('jobs:updated', { id: 'j1' })
    expect(host.current()).toEqual(project)
    expect(onError).not.toHaveBeenCalled()
  })

  it('a call made during the restart waits for it', async () => {
    const { host, workers } = setup()
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    expect(await host.call('audit:list', undefined)).toEqual(project)
    expect(workers[1]?.kinds()).toEqual(['configure', 'project:open', 'jobs:list', 'audit:list'])
  })

  it('a second crash shows one error and does not restart; opening again works', async () => {
    const { host, workers, onError } = setup()
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    await settle()
    workers[1]?.exit()
    await settle()
    expect(workers).toHaveLength(2)
    expect(onError).toHaveBeenCalledOnce()
    expect(host.current()).toBeNull()
    await expect(host.call('jobs:list', undefined)).rejects.toThrow(/stopped/)
    await host.open({ dir: '/a' })
    expect(host.current()).toEqual(project)
  })

  it('a crash while reopening is the second crash: one error, no third worker', async () => {
    const { host, workers, onError } = setup(
      (n) => new FakeWorker(n === 0 ? answer : () => 'crash'),
    )
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    await settle()
    expect(workers).toHaveLength(2)
    expect(onError).toHaveBeenCalledOnce()
    expect(host.current()).toBeNull()
  })

  it('reports once when the project cannot be reopened after a crash', async () => {
    const { host, workers, onError } = setup(
      (n) => new FakeWorker(n === 0 ? answer : () => ({ ok: false, error: 'disk gone' })),
    )
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    await settle()
    expect(onError).toHaveBeenCalledOnce()
    expect(onError.mock.calls[0]?.[0]).toContain('disk gone')
    expect(host.current()).toBeNull()
  })

  it('answers key requests only over the worker port, and survives a vault error', async () => {
    const { host, workers, getKey, onEvent } = setup()
    await host.open({ dir: '/a' })
    workers[0]?.send({ kind: 'getKey', id: 7, keyName: 'oa' })
    expect(workers[0]?.posted.at(-1)).toEqual({ kind: 'key', id: 7, key: 'k' })
    getKey.mockImplementation(() => {
      throw new Error('locked')
    })
    workers[0]?.send({ kind: 'getKey', id: 8, keyName: 'oa' })
    expect(workers[0]?.posted.at(-1)).toEqual({ kind: 'key', id: 8, key: null, error: 'locked' })
    expect(JSON.stringify(onEvent.mock.calls)).not.toContain('"k"')
  })

  it('sends new settings to the running worker', async () => {
    const { host, workers } = setup()
    host.configChanged()
    await host.open({ dir: '/a' })
    host.configChanged()
    expect(workers[0]?.posted.at(-1)).toEqual({ kind: 'configure', settings })
  })

  it('forwards events, but not from a worker that was stopped', async () => {
    const { host, workers, onEvent } = setup()
    await host.open({ dir: '/a' })
    workers[0]?.send({ kind: 'event', channel: 'jobs:updated', payload: { id: 'x' } as never })
    expect(eventsOf(onEvent, 'jobs:updated')).toHaveLength(1)
    await host.stop()
    workers[0]?.send({ kind: 'event', channel: 'jobs:updated', payload: { id: 'x' } as never })
    expect(eventsOf(onEvent, 'jobs:updated')).toHaveLength(1)
  })

  it('stop kills a worker that does not close in time', async () => {
    const { host, workers, onError } = setup(() => new FakeWorker(answer, false))
    await host.open({ dir: '/a' })
    await host.stop()
    expect(workers[0]?.killed).toBe(true)
    expect(onError).not.toHaveBeenCalled()
  })

  it('stop does not wait for a project that hangs while opening, and starts nothing new', async () => {
    const { host, workers } = setup(
      (n) => new FakeWorker((channel) => (n === 1 ? 'hang' : answer(channel))),
    )
    await host.open({ dir: '/a' })
    const stuck = host.open({ dir: '/b' }).catch((e: Error) => e.message)
    await settle()
    await host.stop()
    expect(await stuck).toMatch(/closed/)
    await settle()
    expect(workers).toHaveLength(2)
    expect(workers.every((w) => w.exited)).toBe(true)
    await expect(host.open({ dir: '/a' })).rejects.toThrow(/closing/)
    expect(workers).toHaveLength(2)
  })

  it('tells the window which project is open', async () => {
    const { host, onEvent } = setup()
    await host.open({ dir: '/a' })
    expect(eventsOf(onEvent, 'project:changed')).toEqual([{ project }])
  })

  it('after two crashes, tells the window that no project is open, and why', async () => {
    const { host, workers, onEvent } = setup()
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    await settle()
    workers[1]?.exit()
    await settle()
    expect(eventsOf(onEvent, 'project:changed')).toEqual([
      { project },
      { project },
      { project: null, reason: expect.stringMatching(/stopped twice/) },
    ])
  })

  it('tells the window when the project could not be reopened after a crash', async () => {
    const { host, workers, onEvent } = setup(
      (n) => new FakeWorker(n === 0 ? answer : () => ({ ok: false, error: 'disk gone' })),
    )
    await host.open({ dir: '/a' })
    workers[0]?.exit()
    await settle()
    expect(eventsOf(onEvent, 'project:changed').at(-1)).toEqual({
      project: null,
      reason: expect.stringContaining('disk gone'),
    })
  })

  it('tells the window when neither the new nor the previous project can be opened', async () => {
    const { host, onEvent } = setup(
      (n) => new FakeWorker(n === 0 ? answer : () => ({ ok: false, error: 'broken' })),
    )
    await host.open({ dir: '/a' })
    await expect(host.open({ dir: '/b' })).rejects.toThrow('broken')
    expect(host.current()).toBeNull()
    expect(eventsOf(onEvent, 'project:changed').at(-1)).toEqual({ project: null })
  })

  it('a feature call that is running when the worker crashes is rejected', async () => {
    const { host, workers } = setup(
      (n) =>
        new FakeWorker((channel) =>
          n === 0 && channel === 'feature:call' ? 'hang' : answer(channel),
        ),
    )
    await host.open({ dir: '/a' })
    const running = host.call('feature:call', { module: 'ideas', name: 'x' })
    await settle()
    workers[0]?.exit()
    await expect(running).rejects.toThrow(/stopped unexpectedly/)
  })

  it('a feature call that is running when the project is closed is rejected', async () => {
    const { host } = setup(
      (n) =>
        new FakeWorker((channel) =>
          n === 0 && channel === 'feature:call' ? 'hang' : answer(channel),
        ),
    )
    await host.open({ dir: '/a' })
    const running = host.call('feature:call', { module: 'ideas', name: 'x' })
    await settle()
    const result = expect(running).rejects.toThrow(/project was closed/)
    await host.open({ dir: '/b' })
    await result
  })

  it('a message that cannot be sent rejects the call', async () => {
    const { host, workers } = setup()
    await host.open({ dir: '/a' })
    const worker = workers[0]
    if (!worker) throw new Error('no worker')
    vi.spyOn(worker, 'post').mockImplementation(() => {
      throw new Error('could not be cloned')
    })
    await expect(host.call('feature:call', {})).rejects.toThrow('could not be cloned')
  })
})
