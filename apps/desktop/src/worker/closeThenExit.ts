/** Closes the project, then always exits, even when closing fails. */
export async function closeThenExit(
  close: () => Promise<void>,
  exit: () => void,
  log: (message: string) => void,
): Promise<void> {
  try {
    await close()
  } catch (e) {
    log(`Closing the project failed: ${e instanceof Error ? e.message : String(e)}`)
  } finally {
    exit()
  }
}
