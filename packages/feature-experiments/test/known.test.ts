import { createFakePorts, fixtures } from '@libre/contracts/testing'
import { describe, expect, it } from 'vitest'
import { draftPrompt } from '../src/agent'
import { knownSetups } from '../src/known'

const gap = { ...fixtures.gaps[0], evidence: [fixtures.passages[0].id] }
const [first, second] = fixtures.passages
const signal = new AbortController().signal

describe('knownSetups', () => {
  it('collects how the papers of the gap, and papers like it, ran their experiments', async () => {
    const asked: unknown[] = []
    const ports = createFakePorts()
    ports.passages.searchPassages = async ({ text, paperIds }) => {
      asked.push(paperIds ?? 'library')
      expect(text).toMatch(/weight decay/)
      const setup = { ...first, text: 'AdamW, learning rate 1e-3, weight decay 1.0, 50% of pairs.' }
      return (paperIds ? [setup] : [setup, second]).map((passage) => ({ passage, score: 1 }))
    }
    const known = await knownSetups(ports, gap, signal)
    expect(asked).toEqual([[first.paperId], 'library'])
    // Each passage once, with the paper it comes from.
    expect(known.match(/weight decay 1\.0/g)).toHaveLength(1)
    expect(known).toContain(second.text)
    const title = fixtures.papers.find((p) => p.id === first.paperId)?.title ?? '?'
    expect(known).toContain(title)

    const prompt = draftPrompt(gap, undefined, undefined, known)
    expect(prompt).toContain('weight decay 1.0')
    expect(prompt).toMatch(/Start from settings that these papers report to work/)
  })

  it('goes on without them when the library cannot be searched', async () => {
    const ports = createFakePorts()
    ports.passages.searchPassages = async () => {
      throw new Error('no model')
    }
    expect(await knownSetups(ports, gap, signal)).toBe('')
    expect(draftPrompt(gap, undefined)).not.toMatch(/these papers report to work/)
  })

  it('asks for a metric that answers the question', () => {
    expect(draftPrompt(gap, undefined)).toMatch(/"metric" is the quantity the question asks about/)
  })
})
