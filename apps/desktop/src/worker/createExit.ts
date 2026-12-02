/**
 * Makes the function that ends the worker: it closes the project, then always exits, even when
 * closing fails. Further calls wait for the same close.
 */
export function createExit(
  close: () => Promise<void>,
  exitProcess: () => void,
  log: (message: string) => void,
): () => Promise<void> {
  let exiting: Promise<void> | null = null

  async function closeThenExit(): Promise<void> {
    try {
      await close()
    } catch (e) {
      log(`Closing the project failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      exitProcess()
    }
  }

  return () => {
    exiting ??= closeThenExit()
    return exiting
  }
}
