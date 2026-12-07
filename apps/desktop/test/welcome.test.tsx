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
import { NO_KEY } from '../src/shared/providerPresets'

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
    'keys:models': () => ({ ok: true, models: ['llama-3.3-70b', 'qwen-3-32b'] }),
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

const pick = (name: RegExp) => fireEvent.click(screen.getByRole('radio', { name }))

describe('Welcome: model step', () => {
  it('lists free providers first, and marks them', () => {
    fakeMain({})
    show({ model: false, project: true })
    const names = screen.getAllByRole('radio').map((r) => r.closest('label')?.textContent ?? '')
    expect(names.slice(0, 7).every((n) => n.includes('Free'))).toBe(true)
    expect(names[0]).toMatch(/^OpenRouter/)
    expect(names.some((n) => n.startsWith('Groq'))).toBe(true)
    expect(names.some((n) => n.startsWith('Ollama'))).toBe(true)
  })

  it('connects Groq with its key, offers its models, tests one, then moves on', async () => {
    const main = fakeMain({})
    const onChanged = show({ model: false, project: true })
    pick(/^Groq/)
    fill('API key', ' gsk-secret ')
    fireEvent.click(screen.getByRole('button', { name: 'Connect Groq' }))
    await screen.findByText('Groq is connected.')
    expect(screen.getByText(/2 models/)).toBeTruthy()
    expect(screen.getByLabelText('Model')).toHaveProperty('value', 'llama-3.3-70b')
    fireEvent.click(screen.getByRole('button', { name: 'Use this model' }))

    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(main.channels()).toEqual([
      'settings:get',
      'settings:set',
      'keys:set',
      'keys:models',
      'settings:get',
      'keys:status',
      'settings:set',
      'keys:test',
    ])
    expect(main.calls[2]?.[1]).toEqual({ providerId: 'groq', key: 'gsk-secret' })
    expect(main.calls.at(-1)?.[1]).toEqual({ providerId: 'groq', modelId: 'llama-3.3-70b' })
    expect(main.settings().providers).toEqual([
      {
        id: 'groq',
        kind: 'openai-compatible',
        baseURL: 'https://api.groq.com/openai/v1',
        family: 'llama',
      },
    ])
    expect(main.settings().assignments.find((a) => a.agentId === 'planner')?.models).toEqual([
      { providerId: 'groq', modelId: 'llama-3.3-70b' },
    ])
  })

  it('offers a free OpenRouter model first', async () => {
    fakeMain({
      'keys:models': () => ({ ok: true, models: ['openai/gpt-5', 'meta-llama/llama-4:free'] }),
    })
    show({ model: false, project: true })
    pick(/^OpenRouter/)
    fill('API key', 'sk-or')
    fireEvent.click(screen.getByRole('button', { name: 'Connect OpenRouter' }))
    await screen.findByText(/Names ending in :free cost nothing/)
    expect(screen.getByLabelText('Model')).toHaveProperty('value', 'meta-llama/llama-4:free')
  })

  it('connects Ollama without a key, and says when it is not running', async () => {
    const main = fakeMain({
      'keys:models': () => ({ ok: false, error: 'fetch failed' }),
    })
    show({ model: false, project: true })
    pick(/^Ollama/)
    expect(screen.queryByLabelText('API key')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Connect Ollama' }))
    await screen.findByText(/Is it running\?/)
    expect(main.calls.find(([c]) => c === 'keys:set')?.[1]).toEqual({
      providerId: 'ollama',
      key: NO_KEY,
    })
    expect(main.settings().providers[0]).toMatchObject({
      id: 'ollama',
      baseURL: 'http://localhost:11434/v1',
    })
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
    show({ model: false, project: true })
    pick(/^Groq/)
    fill('API key', 'sk-secret')
    fireEvent.click(screen.getByRole('button', { name: 'Connect Groq' }))
    await screen.findByText(/no secure key storage/)
    expect(main.channels()).not.toContain('keys:models')

    fireEvent.click(screen.getByRole('button', { name: 'Store it anyway' }))
    await screen.findByText('Groq is connected.')
    expect(asked).toBe(2)
    expect(main.calls.filter(([c]) => c === 'keys:set').at(-1)?.[1]).toMatchObject({
      allowWeak: true,
    })
  })

  it('after a failed test, the researcher can test again or continue anyway', async () => {
    let works = false
    fakeMain({ 'keys:test': () => (works ? { ok: true } : { ok: false, error: '401' }) })
    const onChanged = show({ model: false, project: true })
    pick(/^Groq/)
    fill('API key', 'sk-wrong')
    fireEvent.click(screen.getByRole('button', { name: 'Connect Groq' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use this model' }))
    await screen.findByText(/The test call failed \(401\)/)
    expect(onChanged).not.toHaveBeenCalled()
    works = true
    fireEvent.click(screen.getByRole('button', { name: 'Test again' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('continue anyway moves on without a working test', async () => {
    fakeMain({ 'keys:test': () => ({ ok: false, error: 'offline' }) })
    const onChanged = show({ model: false, project: true })
    pick(/^Groq/)
    fill('API key', 'k')
    fireEvent.click(screen.getByRole('button', { name: 'Connect Groq' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use this model' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Continue anyway' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
  })

  it('another OpenAI-compatible server needs its address', async () => {
    const main = fakeMain({})
    show({ model: false, project: true })
    pick(/^Other server/)
    fill('API key', 'k')
    fireEvent.click(screen.getByRole('button', { name: 'Connect Other server' }))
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
    expect(screen.queryByRole('radio')).toBeNull()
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
