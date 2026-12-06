import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startUpdates, UPDATE_CHECK_MS } from '../src/main/updater'

function fakeUpdater(check: () => Promise<unknown> = async () => null) {
  const events = new EventEmitter()
  return {
    events,
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(check),
    quitAndInstall: vi.fn(),
    on: (event: string, listener: (arg: never) => void) =>
      events.on(event, listener as (arg: unknown) => void),
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

afterEach(() => vi.useRealTimers())

describe('startUpdates', () => {
  it('downloads in the background, installs on quit, and checks at once and then regularly', () => {
    vi.useFakeTimers()
    const updater = fakeUpdater()
    const stop = startUpdates({ updater, askToRestart: async () => false, log: () => {} })
    expect(updater.autoDownload).toBe(true)
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(UPDATE_CHECK_MS)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
    stop()
    vi.advanceTimersByTime(UPDATE_CHECK_MS * 3)
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2)
  })

  it('restarts to install only when the researcher says so', async () => {
    const updater = fakeUpdater()
    const askToRestart = vi.fn(async () => true)
    const stop = startUpdates({ updater, askToRestart, log: () => {} })
    updater.events.emit('update-downloaded', { version: '0.2.0' })
    await flush()
    expect(askToRestart).toHaveBeenCalledWith('0.2.0')
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
    stop()
  })

  it('after Later, it does not ask again for the same version', async () => {
    const updater = fakeUpdater()
    const askToRestart = vi.fn(async () => false)
    const stop = startUpdates({ updater, askToRestart, log: () => {} })
    updater.events.emit('update-downloaded', { version: '0.2.0' })
    updater.events.emit('update-downloaded', { version: '0.2.0' })
    await flush()
    expect(askToRestart).toHaveBeenCalledTimes(1)
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    updater.events.emit('update-downloaded', { version: '0.3.0' })
    await flush()
    expect(askToRestart).toHaveBeenCalledTimes(2)
    stop()
  })

  it('only logs failures: a failed check, an updater error, a failed question', async () => {
    const log = vi.fn()
    const updater = fakeUpdater(async () => {
      throw new Error('offline')
    })
    const stop = startUpdates({
      updater,
      askToRestart: async () => {
        throw new Error('no window')
      },
      log,
    })
    updater.events.emit('error', new Error('not signed'))
    updater.events.emit('update-downloaded', { version: '0.2.0' })
    await flush()
    expect(log.mock.calls.map(([m]) => m)).toEqual(
      expect.arrayContaining([
        'Checking for updates failed: offline',
        'Updating failed: not signed',
        'Asking about the update failed: no window',
      ]),
    )
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    stop()
  })
})
