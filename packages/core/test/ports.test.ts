import { PORT_NAMES, PortUnavailableError, type RunsPort } from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { wirePorts } from '../src/index'

const passageId = fixtures.passages[0].id

describe('wirePorts', () => {
  it('missing ports reject with PortUnavailableError naming the port', async () => {
    const ports = wirePorts([])
    const error = await ports.passages.getPassage(passageId).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PortUnavailableError)
    expect((error as PortUnavailableError).port).toBe('passages')
    await expect(ports.embed.embed(['x'])).rejects.toMatchObject({ port: 'embed' })
    await expect(ports.runs.listRuns()).rejects.toMatchObject({ port: 'runs' })
  })

  it('uses provided ports and leaves the rest unavailable', async () => {
    const runs: RunsPort = { getRun: async () => null, listRuns: async () => [] }
    const ports = wirePorts([{ runs }, {}])
    expect(ports.runs).toBe(runs)
    await expect(ports.papers.listPapers()).rejects.toBeInstanceOf(PortUnavailableError)
  })

  it('knows every port of the contract', async () => {
    const ports = wirePorts([])
    expect(Object.keys(ports).sort()).toEqual([...PORT_NAMES].sort())
    await expect(ports.ideas.getChosenGap()).rejects.toMatchObject({ port: 'ideas' })
  })

  it('throws when two modules provide the same port', () => {
    const runs: RunsPort = { getRun: async () => null, listRuns: async () => [] }
    expect(() => wirePorts([{ runs }, { runs }])).toThrow(/runs/)
  })
})
