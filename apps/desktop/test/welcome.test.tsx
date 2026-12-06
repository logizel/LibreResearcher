// @vitest-environment jsdom
import {
  type KeySetResult,
  type KeyTestResult,
  type LibreApi,
  type Project,
  type ProjectId,
  type Settings,
  SettingsSchema,
  sharedJob,
} from '@libre/contracts'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readProjectForm } from '../src/renderer/screens/ProjectForm'
import { Welcome } from '../src/renderer/screens/Welcome'
import type { SetupStatus } from '../src/renderer/setup'

const project: Project = {
  id: 'prj_00000000-0000-4000-8000-000000000001' as ProjectId,
  name: 'Sparse attention',
  topic: 'sparse attention',
  venue: '',
  yearFrom: 2021,
  yearTo: 2025,
  createdAt: 1,
}

/** A fake main process: answers each channel from `replies`, and records every call. */
function fakeMain(replies: Record<string, (arg: unknown) => unknown>) {
  const calls: [string, unknown][] = []
  let settings: Settings = { providers: [], assignments: [] }
  const defaults: Record<string, (arg: unknown) => unknown> = {
    'settings:get': () => settings,
    'settings:set': (next) => {
      settings = SettingsSchema.parse(next)
    },
    'keys:status': () => ({ keys: [], backend: 'gnome_libsecret' }),
    'keys:set': (): KeySetResult => ({ stored: true }),
    'keys:test': (): KeyTestResult => ({ ok: true }),
    'project:pickDir': () => '/home/me/sparse',
    'project:create': () => project,
    'jobs:enqueue': () => ({}),
  }
  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    calls.push([channel, arg])
    const reply = replies[channel] ?? defaults[channel]
    if (!reply) throw new Error(`unexpected call: ${channel}`)
    return reply(arg)
  })
  window.libre = { invoke, on: () => () => {} } as unknown as LibreApi
  return { calls, channels: () => calls.map(([c]) => c), settings: () => settings }
}

function show(status: SetupStatus, onChanged = vi.fn(async () => {})) {
  render(
    <MemoryRouter>
      <Welcome status={status} error={null} onChanged={onChanged} />
    </MemoryRouter>,
  )
  return onChanged
}

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('Welcome: model step', () => {
  it('saves the provider and model, stores the key, tests it, then moves on', async () => {
    const main = fakeMain({})
    const onChanged = show({ model: false, project: true })
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'anthropic' } })
    fill('Model name', 'some-model')
    fill('API key', ' sk-secret ')
    fireEvent.click(screen.getByRole('button', { name: 'Save and test' }))

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(main.channels()).toEqual([
      'settings:get',
      'keys:status',
      'settings:set',
      'keys:set',
      'keys:test',
    ])
    expect(main.calls[3]?.[1]).toEqual({ providerId: 'anthropic', key: 'sk-secret' })
    expect(main.calls[4]?.[1]).toEqual({ providerId: 'anthropic', modelId: 'some-model' })
    expect(main.settings().assignments.find((a) => a.agentId === 'planner')?.models).toEqual([
      { providerId: 'anthropic', modelId: 'some-model' },
    ])
    // The key never stays in the page after it is stored.
    expect(screen.getByLabelText('API key')).toHaveProperty('value', '')
  })

  it('asks before storing a key without real encryption', async () => {
    let asked = 0
    const main = fakeMain({
      'keys:set': (arg) => {
        asked++
        return (arg as { allowWeak?: boolean }).allowWeak
          ? { stored: true }
          : { stored: false, warning: 'weak_backend' }
      },
    })
    const onChanged = show({ model: false, project: true })
    fill('Model name', 'm')
    fill('API key', 'sk-secret')
    fireEvent.click(screen.getByRole('button', { name: 'Save and test' }))
    await screen.findByText(/no secure key storage/)
    expect(main.channels()).not.toContain('keys:test')
    expect(onChanged).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Store it anyway' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(asked).toBe(2)
    expect(main.calls.filter(([c]) => c === 'keys:set').at(-1)?.[1]).toMatchObject({
      allowWeak: true,
    })
  })

  it('after a failed test, the researcher can test again or continue anyway', async () => {
    let works = false
    const main = fakeMain({
      'keys:test': () => (works ? { ok: true } : { ok: false, error: '401' }),
    })
    const onChanged = show({ model: false, project: true })
    fill('Model name', 'm')
    fill('API key', 'sk-wrong')
    fireEvent.click(screen.getByRole('button', { name: 'Save and test' }))
    await screen.findByText(/the test call failed \(401\)/)
    expect(onChanged).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Test again' }))
    await screen.findByText(/the test call failed \(401\)/)
    works = true
    fireEvent.click(screen.getByRole('button', { name: 'Test again' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(main.channels().filter((c) => c === 'keys:set')).toHaveLength(1)
  })

  it('continue anyway moves on without a working test', async () => {
    fakeMain({ 'keys:test': () => ({ ok: false, error: 'offline' }) })
    const onChanged = show({ model: false, project: true })
    fill('Model name', 'm')
    fill('API key', 'k')
    fireEvent.click(screen.getByRole('button', { name: 'Save and test' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Continue anyway' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('an OpenAI-compatible server needs its address', async () => {
    const main = fakeMain({})
    show({ model: false, project: true })
    fireEvent.change(screen.getByLabelText('Provider'), {
      target: { value: 'openai-compatible' },
    })
    fill('Model name', 'm')
    fill('API key', 'k')
    fireEvent.click(screen.getByRole('button', { name: 'Save and test' }))
    await screen.findByText(/Enter the server address/)
    expect(main.channels()).not.toContain('settings:set')
  })
})

describe('Welcome: project step', () => {
  it('creates the project and starts its plan', async () => {
    const main = fakeMain({})
    const onChanged = show({ model: true, project: false })
    expect(screen.getByText(/A model with a stored key is set up/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    await screen.findByText('/home/me/sparse')
    fill('Name', 'Sparse attention')
    fill('Topic', 'sparse attention')
    fill('From year', '2021')
    fill('To year', '2025')
    fireEvent.click(screen.getByRole('button', { name: 'Create project and start planning' }))

    await screen.findByText(/Sparse attention is created, and the planner is working/)
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(main.calls.find(([c]) => c === 'project:create')?.[1]).toEqual({
      dir: '/home/me/sparse',
      name: 'Sparse attention',
      topic: 'sparse attention',
      venue: '',
      yearFrom: 2021,
      yearTo: 2025,
    })
    expect(main.calls.find(([c]) => c === 'jobs:enqueue')?.[1]).toEqual(
      sharedJob('literature.plan', {
        topic: 'sparse attention',
        venue: '',
        yearFrom: 2021,
        yearTo: 2025,
      }),
    )
  })

  it('says so when the project was created but the plan did not start', async () => {
    fakeMain({
      'jobs:enqueue': () => {
        throw new Error('The worker stopped')
      },
    })
    show({ model: true, project: false })
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder…' }))
    await screen.findByText('/home/me/sparse')
    fill('Name', 'p')
    fill('Topic', 't')
    fireEvent.click(screen.getByRole('button', { name: 'Create project and start planning' }))
    await screen.findByText(/did not start \(The worker stopped\)/)
  })

  it('can open an existing project instead', async () => {
    const main = fakeMain({ 'project:open': () => project })
    const onChanged = show({ model: true, project: false })
    fireEvent.click(screen.getByRole('button', { name: 'Open a project folder…' }))
    await screen.findByText(/Your projects are in/)
    expect(main.calls.find(([c]) => c === 'project:open')?.[1]).toEqual({
      dir: '/home/me/sparse',
    })
    expect(main.channels()).not.toContain('jobs:enqueue')
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
})

describe('Welcome: finished', () => {
  it('shows both steps as done', () => {
    fakeMain({})
    show({ model: true, project: true })
    expect(screen.getByText(/A model with a stored key is set up/)).toBeTruthy()
    expect(screen.getByText(/Your projects are in/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save and test' })).toBeNull()
  })
})

describe('readProjectForm', () => {
  const fields = { name: ' P ', topic: ' T ', venue: ' ', yearFrom: '2020', yearTo: '2025' }

  it('reads a valid form, trimmed', () => {
    expect(readProjectForm('/d', fields)).toEqual({
      dir: '/d',
      name: 'P',
      topic: 'T',
      venue: '',
      yearFrom: 2020,
      yearTo: 2025,
    })
  })

  it('names what is missing or wrong', () => {
    expect(readProjectForm('', fields)).toMatch(/Choose a folder/)
    expect(readProjectForm('/d', { ...fields, name: ' ' })).toMatch(/name/)
    expect(readProjectForm('/d', { ...fields, topic: '' })).toMatch(/topic/)
    expect(readProjectForm('/d', { ...fields, yearFrom: '' })).toMatch(/From year/)
    expect(readProjectForm('/d', { ...fields, yearTo: '2025.5' })).toMatch(/To year/)
    expect(readProjectForm('/d', { ...fields, yearFrom: '2026' })).toMatch(/must not be after/)
  })
})
