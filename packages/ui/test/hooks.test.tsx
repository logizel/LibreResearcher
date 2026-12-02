import type { IpcEvents, Job, LibreApi } from '@libre/contracts'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { featureCall, invoke, useApprovals, useFeatureCall, useJobs } from '../src'

type Answer = (channel: string, arg: unknown) => unknown

/** Puts a fake `window.libre` in place. `send` plays an event from the app. */
function fakeApp(answer: Answer) {
  const listeners = new Map<string, Set<(payload: never) => void>>()
  const calls: unknown[][] = []
  const invoked = vi.fn(async (channel: string, arg?: unknown) => {
    calls.push([channel, arg])
    return answer(channel, arg)
  })
  window.libre = {
    invoke: invoked as unknown as LibreApi['invoke'],
    on(channel, cb) {
      const set = listeners.get(channel) ?? new Set()
      listeners.set(channel, set)
      set.add(cb as never)
      return () => set.delete(cb as never)
    },
  }
  return {
    calls,
    listening: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    send: <K extends keyof IpcEvents>(channel: K, payload: IpcEvents[K]) =>
      act(async () => {
        for (const cb of listeners.get(channel) ?? []) cb(payload as never)
      }),
  }
}

afterEach(cleanup)

function List({ topic, input }: { topic?: string; input?: unknown }) {
  const { data, error, loading, reload } = useFeatureCall<string[]>(
    'literature',
    'papers.list',
    input,
    topic === undefined ? {} : { topics: [topic] },
  )
  return (
    <div>
      <p>{loading ? 'loading' : 'ready'}</p>
      <p>data: {data?.join(',') ?? 'none'}</p>
      <p>error: {error ?? 'none'}</p>
      <button type="button" onClick={reload}>
        again
      </button>
    </div>
  )
}

const settle = () => act(async () => {})

describe('invoke and featureCall', () => {
  it('send the request and hand back the answer', async () => {
    const bytes = new Uint8Array([1, 2])
    const { calls } = fakeApp((channel) => (channel === 'feature:call' ? bytes : []))
    expect(await invoke('jobs:list')).toEqual([])
    expect(await featureCall<Uint8Array>('literature', 'pdf', { id: 1 })).toBe(bytes)
    expect(calls).toEqual([
      ['jobs:list', undefined],
      ['feature:call', { module: 'literature', name: 'pdf', input: { id: 1 } }],
    ])
  })
})

describe('useFeatureCall', () => {
  it('loads, and loads again when the module’s data changed', async () => {
    let papers = ['a']
    const { send, calls } = fakeApp(() => papers)
    render(<List />)
    expect(screen.getByText('loading')).toBeTruthy()
    await settle()
    expect(screen.getByText('data: a')).toBeTruthy()
    expect(screen.getByText('ready')).toBeTruthy()

    papers = ['a', 'b']
    await send('data:changed', { module: 'literature', topic: 'papers' })
    expect(screen.getByText('data: a,b')).toBeTruthy()

    await send('data:changed', { module: 'writing' })
    expect(calls).toHaveLength(2)
  })

  it('with topics, follows those topics and changes without a topic', async () => {
    const { send, calls } = fakeApp(() => [])
    render(<List topic="papers" />)
    await settle()
    await send('data:changed', { module: 'literature', topic: 'other' })
    expect(calls).toHaveLength(1)
    await send('data:changed', { module: 'literature', topic: 'papers' })
    await send('data:changed', { module: 'literature' })
    expect(calls).toHaveLength(3)
  })

  it('loads again when another project is open', async () => {
    const { send, calls } = fakeApp(() => [])
    render(<List />)
    await settle()
    await send('project:changed', { project: { id: 'prj_1' } as never })
    expect(calls).toHaveLength(2)
  })

  it('forgets its data when no project is open any more', async () => {
    let open = true
    const { send } = fakeApp(() => {
      if (!open) throw new Error('Open a project first.')
      return ['a']
    })
    render(<List />)
    await settle()
    open = false
    await send('project:changed', { project: null })
    expect(screen.getByText('data: none')).toBeTruthy()
    expect(screen.getByText('error: Open a project first.')).toBeTruthy()
  })

  it('shows an error, keeps the old data, and recovers', async () => {
    let fail = false
    const { send } = fakeApp(() => {
      if (fail) throw new Error('no table')
      return ['a']
    })
    render(<List />)
    await settle()
    fail = true
    await send('data:changed', { module: 'literature' })
    expect(screen.getByText('error: no table')).toBeTruthy()
    expect(screen.getByText('data: a')).toBeTruthy()
    fail = false
    await act(async () => screen.getByText('again').click())
    expect(screen.getByText('error: none')).toBeTruthy()
  })

  it('many changes while a call is running cause one more call, not many', async () => {
    let finish: (v: unknown) => void = () => {}
    const { send, calls } = fakeApp(() => new Promise((resolve) => (finish = resolve)))
    render(<List />)
    for (let i = 0; i < 50; i++) await send('data:changed', { module: 'literature' })
    expect(calls).toHaveLength(1)
    await act(async () => finish(['old']))
    expect(calls).toHaveLength(2)
    await act(async () => finish(['new']))
    expect(screen.getByText('data: new')).toBeTruthy()
    expect(calls).toHaveLength(2)
  })

  it('a new input loads again, and a late answer to the old one is dropped', async () => {
    const answers: ((v: unknown) => void)[] = []
    const { calls } = fakeApp(() => new Promise((resolve) => answers.push(resolve)))
    const { rerender } = render(<List input={{ q: 'a' }} />)
    // The same input in a new object is no reason to load again.
    rerender(<List input={{ q: 'a' }} />)
    expect(calls).toHaveLength(1)
    rerender(<List input={{ q: 'b' }} />)
    expect(calls).toHaveLength(2)
    await act(async () => answers[1]?.(['for b']))
    await act(async () => answers[0]?.(['for a']))
    expect(screen.getByText('data: for b')).toBeTruthy()
  })

  it('stops listening when the screen closes', async () => {
    const { listening } = fakeApp(() => [])
    const { unmount } = render(<List />)
    await settle()
    expect(listening()).toBeGreaterThan(0)
    unmount()
    expect(listening()).toBe(0)
  })
})

function Lists() {
  const jobs = useJobs()
  const approvals = useApprovals()
  return (
    <div>
      <p>jobs: {jobs.map((j) => `${j.id}=${j.status}`).join(',')}</p>
      <p>approvals: {approvals.map((a) => `${a.id}=${a.status}`).join(',')}</p>
    </div>
  )
}

describe('useJobs and useApprovals', () => {
  const job = (id: string, status: string) => ({ id, status }) as unknown as Job

  it('load the lists and follow their events', async () => {
    const { send } = fakeApp((channel) =>
      channel === 'jobs:list' ? [job('1', 'queued')] : [job('x', 'pending')],
    )
    render(<Lists />)
    await settle()
    await send('jobs:updated', job('1', 'running'))
    await send('jobs:updated', job('2', 'queued'))
    await send('approvals:updated', job('x', 'approved') as never)
    expect(screen.getByText('jobs: 1=running,2=queued')).toBeTruthy()
    expect(screen.getByText('approvals: x=approved')).toBeTruthy()
  })

  it('are empty while no project is open', async () => {
    const { send } = fakeApp((channel) => {
      if (channel !== 'jobs:list') return []
      return [job('1', 'queued')]
    })
    render(<Lists />)
    await settle()
    expect(screen.getByText('jobs: 1=queued')).toBeTruthy()
    await send('project:changed', { project: null })
    expect(screen.getByText('jobs:')).toBeTruthy()
  })
})
