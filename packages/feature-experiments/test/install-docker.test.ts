import { describe, expect, it } from 'vitest'
import type { ExecResult } from '../src/docker/exec'
import { createInstallDockerJob, DOCKER_TEAM_ID, installerUrl } from '../src/jobs/installDocker'
import { experimentsModule } from '../src/worker'
import { setup } from './setup'

type Call = { file: string; args: readonly string[] }
const ok = (out: Partial<ExecResult> = {}): ExecResult => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  ...out,
})

/** The macOS or Windows commands the job runs, answered by `answer`, with every call recorded. */
function install(platform: 'darwin' | 'win32', answer: (call: Call) => ExecResult) {
  const calls: Call[] = []
  let installed = false
  const job = createInstallDockerJob({
    platform,
    arch: 'arm64',
    fetch: async () => new Response(new Uint8Array([1, 2, 3])),
    run: async (file, args) => {
      const call = { file, args }
      calls.push(call)
      const result = answer(call)
      if (/osascript|Installer\.exe$/.test(file) && result.code === 0) installed = true
      return result
    },
    sleep: async () => {},
    ready: async () => installed,
  })
  const { runner } = setup({ module: { ...experimentsModule, jobs: [job] } })
  runner.enqueue('experiments', 'experiments.installDocker', { acceptLicense: true })
  return { runner, calls }
}

const macAnswer =
  (team: string) =>
  ({ file, args }: Call) =>
    file.endsWith('codesign') && args[0] === '-dv'
      ? ok({ stderr: `Identifier=com.docker.docker\nTeamIdentifier=${team}\n` })
      : ok()

const winAnswer =
  (subject: string) =>
  ({ file }: Call) =>
    file.endsWith('powershell.exe')
      ? ok({ stdout: JSON.stringify({ status: 'Valid', subject }) })
      : ok()

describe('installing Docker Desktop', () => {
  it('picks the installer for the system and chip', () => {
    expect(installerUrl('darwin', 'arm64')).toBe(
      'https://desktop.docker.com/mac/main/arm64/Docker.dmg',
    )
    expect(installerUrl('win32', 'x64')).toMatch(/win\/main\/amd64\/Docker%20Desktop/)
    expect(() => installerUrl('linux', 'x64')).toThrow(/Linux/)
  })

  it('on macOS, installs only after checking Docker signed it', async () => {
    const { runner, calls } = install('darwin', macAnswer(DOCKER_TEAM_ID))
    await runner.tick()
    expect(runner.list()[0]?.error ?? null).toBeNull()
    expect(runner.list()[0]?.status).toBe('succeeded')
    const order = calls.map((c) => c.file.split('/').pop())
    expect(order.indexOf('codesign')).toBeLessThan(order.indexOf('osascript'))
    const osascript = calls.find((c) => c.file.endsWith('osascript'))
    // The path is built with the test machine's separator, so Windows CI sees backslashes.
    expect(osascript?.args.at(-2)).toMatch(/Docker\.app[\\/]Contents[\\/]MacOS[\\/]install$/)
  })

  it('on macOS, refuses an app signed by someone else', async () => {
    const { runner, calls } = install('darwin', macAnswer('ABCDE12345'))
    await runner.tick()
    expect(runner.list()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/not signed by Docker Inc/),
    })
    expect(calls.some((c) => c.file.endsWith('osascript'))).toBe(false)
  })

  it('on Windows, installs for the account only after checking the signature', async () => {
    const { runner, calls } = install('win32', winAnswer('CN=Docker Inc, O=Docker Inc, C=US'))
    await runner.tick()
    expect(runner.list()[0]?.status).toBe('succeeded')
    expect(calls.find((c) => c.file.endsWith('Installer.exe'))?.args).toEqual([
      'install',
      '--user',
      '--quiet',
      '--accept-license',
    ])
  })

  it('on Windows, refuses an installer signed by someone else', async () => {
    const { runner, calls } = install('win32', winAnswer('CN=Docker Inc, O=Evil Corp, C=US'))
    await runner.tick()
    expect(runner.list()[0]).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/not signed by Docker Inc/),
    })
    expect(calls.some((c) => c.file.endsWith('Installer.exe'))).toBe(false)
  })
})
