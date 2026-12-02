import { describe, expect, it } from 'vitest'
import { type Gap, GapSchema, type IdeasPort } from '../src'
import { createFakePorts, fixtures } from '../src/testing'

describe('ideas', () => {
  it('fixtures conform', () => {
    for (const g of fixtures.gaps) expect(GapSchema.parse(g)).toEqual(g)
  })

  it('the fake port gives the gaps and the chosen one', async () => {
    const ideas: IdeasPort = createFakePorts().ideas
    const chosen: Gap | null = await ideas.getChosenGap()
    expect(chosen).toEqual(fixtures.gaps[0])
    expect(await ideas.listGaps()).toContainEqual(chosen)
  })
})
