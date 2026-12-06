/** The part of electron-updater's `autoUpdater` this file uses, so tests can pass a fake. */
export interface Updater {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface UpdatesOptions {
  updater: Updater
  /** Asks the researcher whether to restart now for this version. */
  askToRestart(version: string): Promise<boolean>
  log(message: string): void
  /** How often to look for a new release after the first check. */
  everyMs?: number
}

/** Six hours: a release is rare, and every check is a request to GitHub. */
export const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Looks for a new release on GitHub at the start and every `everyMs`, downloads it in the
 * background, and asks once per version whether to restart now. If the researcher says later, it
 * installs when the app quits. Errors (offline, an unsigned Mac build) are only logged.
 *
 * Returns a function that stops the timer.
 */
export function startUpdates(opts: UpdatesOptions): () => void {
  const { updater, log } = opts
  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  const asked = new Set<string>()

  updater.on('error', (e) => log(`Updating failed: ${messageOf(e)}`))
  updater.on('update-downloaded', ({ version }) => {
    if (asked.has(version)) return
    asked.add(version)
    opts.askToRestart(version).then(
      (now) => {
        if (now) updater.quitAndInstall()
      },
      (e: unknown) => log(`Asking about the update failed: ${messageOf(e)}`),
    )
  })

  const check = () => {
    updater.checkForUpdates().catch((e: unknown) => {
      log(`Checking for updates failed: ${messageOf(e)}`)
    })
  }
  check()
  const timer = setInterval(check, opts.everyMs ?? UPDATE_CHECK_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}
