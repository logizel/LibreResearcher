import type { Passage, PassageId, Ports } from '@libre/contracts'

/**
 * Loads the passages a claim cites, through the passages port, in the order asked. Ids the port
 * does not return (unknown, or hidden from agents) are left out. Pass `createFakePorts()` until
 * literature's real port exists; no literature code is needed.
 */
export async function loadClaimPassages(ports: Ports, ids: PassageId[]): Promise<Passage[]> {
  const found = await Promise.all(ids.map((id) => ports.passages.getPassage(id)))
  return found.filter((p): p is Passage => p !== null)
}
