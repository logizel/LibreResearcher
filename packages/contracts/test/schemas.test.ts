import { describe, expect, it } from 'vitest'
import {
  ApprovalResponseSchema,
  ApprovalSchema,
  ClaimSchema,
  EvidenceCellSchema,
  KeySetRequestSchema,
  KeySetResultSchema,
  PaperSchema,
  PassageSchema,
  PlannerInputSchema,
  PlannerOutputSchema,
  RunSchema,
} from '../src'
import { fixtures } from '../src/testing'

describe('fixtures conform to their schemas', () => {
  it('papers, passages, runs, evidence', () => {
    for (const p of fixtures.papers) expect(PaperSchema.parse(p)).toEqual(p)
    for (const p of fixtures.passages) expect(PassageSchema.parse(p)).toEqual(p)
    for (const r of fixtures.runs) expect(RunSchema.parse(r)).toEqual(r)
    for (const c of fixtures.evidence) expect(EvidenceCellSchema.parse(c)).toEqual(c)
  })
})

describe('schemas', () => {
  it('Passage bbox must be four numbers or null', () => {
    const p = fixtures.passages[0]
    expect(PassageSchema.safeParse({ ...p, bbox: [1, 2, 3] }).success).toBe(false)
    expect(PassageSchema.safeParse({ ...p, bbox: null }).success).toBe(true)
  })

  it('Claim status is restricted', () => {
    const c = {
      id: 'clm_00000000-0000-4000-8000-000000000001',
      sectionId: 'sec_00000000-0000-4000-8000-000000000001',
      text: 't',
      passageIds: [],
      runIds: [],
      status: 'unchecked',
    }
    expect(ClaimSchema.safeParse(c).success).toBe(true)
    expect(ClaimSchema.safeParse({ ...c, status: 'maybe' }).success).toBe(false)
  })

  it('Approval accepts unknown payloads', () => {
    const a = {
      id: 'apr_00000000-0000-4000-8000-000000000001',
      jobId: 'job_00000000-0000-4000-8000-000000000001',
      key: 'plan',
      kind: 'plan',
      payload: { anything: 1 },
      status: 'pending',
      response: null,
      createdAt: 1,
      respondedAt: null,
    }
    expect(ApprovalSchema.safeParse(a).success).toBe(true)
  })

  it('planner input/output pair', () => {
    expect(
      PlannerInputSchema.safeParse({ topic: 't', venue: 'v', yearFrom: 2020, yearTo: 2024 })
        .success,
    ).toBe(true)
    expect(PlannerOutputSchema.safeParse({}).success).toBe(false)
  })

  it('ApprovalResponse requires a value only for edits', () => {
    const id = 'apr_00000000-0000-4000-8000-000000000001'
    expect(ApprovalResponseSchema.safeParse({ id, decision: 'edited' }).success).toBe(false)
    expect(
      ApprovalResponseSchema.safeParse({ id, decision: 'edited', value: { a: 1 } }).success,
    ).toBe(true)
    expect(ApprovalResponseSchema.safeParse({ id, decision: 'approved' }).success).toBe(true)
    expect(
      ApprovalResponseSchema.safeParse({ id, decision: 'rejected', reason: 'no' }).success,
    ).toBe(true)
  })
})

describe('key IPC schemas', () => {
  it('KeySetRequest allowWeak is optional and must be a boolean', () => {
    expect(KeySetRequestSchema.safeParse({ providerId: 'p', key: 'k' }).success).toBe(true)
    expect(
      KeySetRequestSchema.safeParse({ providerId: 'p', key: 'k', allowWeak: true }).success,
    ).toBe(true)
    expect(
      KeySetRequestSchema.safeParse({ providerId: 'p', key: 'k', allowWeak: 'yes' }).success,
    ).toBe(false)
  })

  it('KeySetResult needs stored and only allows the weak_backend warning', () => {
    expect(KeySetResultSchema.safeParse({ stored: true }).success).toBe(true)
    expect(KeySetResultSchema.safeParse({ stored: false, warning: 'weak_backend' }).success).toBe(
      true,
    )
    expect(KeySetResultSchema.safeParse({ warning: 'weak_backend' }).success).toBe(false)
    expect(KeySetResultSchema.safeParse({ stored: true, warning: 'other' }).success).toBe(false)
  })
})
