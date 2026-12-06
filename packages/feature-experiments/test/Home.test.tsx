// @vitest-environment jsdom
import type { LibreApi } from '@libre/contracts'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DockerStatus, GapsAnswer, SetupSummary } from '../src/protocol'
import { Home } from '../src/screens/Home'

// How to test a screen: the first line of this file gives the test a browser page.
afterEach(cleanup)

function installFakeApi(docker: DockerStatus, setups: SetupSummary[] = []) {
  const gaps: GapsAnswer = { gaps: [], chosenId: null, error: null }
  const answers: Record<string, unknown> = {
    'docker.status': docker,
    'setups.list': setups,
    'gaps.list': gaps,
  }
  const invoke = vi.fn(async (channel: string, arg?: unknown) => {
    if (channel !== 'feature:call') return []
    const { name } = arg as { name: string }
    if (!(name in answers)) throw new Error(`Unexpected query ${name}`)
    return answers[name]
  })
  window.libre = { invoke: invoke as unknown as LibreApi['invoke'], on: () => () => {} }
}

const ready: DockerStatus = {
  state: 'ready',
  platform: 'linux',
  detail: null,
  serverVersion: '28.1.1',
  distro: 'ubuntu',
}

describe('experiments home screen', () => {
  it('shows its title', () => {
    installFakeApi(ready)
    render(<Home />)
    expect(screen.getByRole('heading', { name: 'Experiments' })).toBeTruthy()
  })

  it('says when Docker is ready and there are no experiments', async () => {
    installFakeApi(ready)
    render(<Home />)
    expect(await screen.findByText('Docker 28.1.1 is ready.')).toBeTruthy()
    expect(await screen.findByText('No experiments yet.')).toBeTruthy()
  })

  it('warns when Docker is missing on Linux, without offering the installer', async () => {
    installFakeApi({
      state: 'missing',
      platform: 'linux',
      detail: 'docker was not found.',
      serverVersion: null,
      distro: 'ubuntu',
    })
    render(<Home />)
    expect(await screen.findByText('docker was not found.')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})
