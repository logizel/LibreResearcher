import { PortUnavailableError } from '@libre/contracts'
import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { wirePorts } from '@libre/core'
import { describe, expect, it } from 'vitest'
import { loadClaimPassages } from '../src/checks/loadPassages'

describe('loadClaimPassages', () => {
  it('reads passages through the port without literature code', async () => {
    const [first, second] = fixtures.passages
    const passages = await loadClaimPassages(createFakePorts(), [second.id, first.id])
    expect(passages).toEqual([second, first])
  })

  it('leaves out passages the port does not return (unknown or hidden)', async () => {
    const hidden = fixtures.passages.find((p) => p.hiddenTextFlag)
    const known = fixtures.passages.find((p) => !p.hiddenTextFlag)
    if (!hidden || !known) throw new Error('fixtures need a hidden and a visible passage')
    const passages = await loadClaimPassages(createFakePorts(), [hidden.id, known.id])
    expect(passages).toEqual([known])
  })

  it('fails loudly when no module provides the passages port', async () => {
    await expect(
      loadClaimPassages(wirePorts([]), [fixtures.passages[0].id]),
    ).rejects.toBeInstanceOf(PortUnavailableError)
  })
})
