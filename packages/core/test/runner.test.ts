import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type {
  Approval,
  ApprovalOutcome,
  FeatureModule,
  Job,
  JobHandler,
  JobId,
  ModelRegistry,
} from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  coreJobs,
  createJobRunner,
  type JobRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
  StepLimitError,
  writeAudit,
} from '../src/index'

const tmpDirs: string[] = []
const handles: ProjectHandle[] = []

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-runner-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const h of handles.splice(0)) if (h.sqlite.open) h.close()
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

const models: ModelRegistry = { forAgent: () => [] }

function setup(
  // biome-ignore lint/suspicious/noExplicitAny: handlers have different input types
  jobs: JobHandler<any>[],
  dir: string = tmp(),
  onEvent?: (e: RunnerEvent) => void,
) {
  const project = openProject(dir, [])
  handles.push(project)
  const module: FeatureModule = { id: 'literature', tablePrefix: 'lit_', jobs }
  const events: RunnerEvent[] = []
  const sleeps: number[] = []
  let clock = 1_000
  const runner = createJobRunner({
    project,
    modules: [module],
    ports: createFakePorts(),
    models,
    emit: (e) => {
      events.push(e)
      onEvent?.(e)
    },
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    now: () => clock++,
  })
  return { dir, project, runner, events, sleeps }
}

function jobOf(runner: JobRunner, id: JobId): Job {
  const job = runner.list().find((j) => j.id === id)
  if (!job) throw new Error(`job ${id} not found`)
  return job
}

function pendingApproval(runner: JobRunner, jobId: JobId): Approval {
  const approval = runner.listApprovals('pending').find((a) => a.jobId === jobId)
  if (!approval) throw new Error(`no pending approval for ${jobId}`)
  return approval
}

const statusesOf = (events: RunnerEvent[], id: JobId) =>
  events.flatMap((e) => (e.type === 'job' && e.job.id === id ? [e.job.status] : []))

/** A handler that asks for one approval and records every outcome it receives, per label. */
function askHandler(seen: Map<string, ApprovalOutcome<unknown>[]>, runs?: string[]) {
  return {
    type: 'ask',
    input: z.object({ label: z.string() }),
    async run(ctx, input) {
      runs?.push(input.label)
      const outcome = ctx.approval<unknown>('confirm', 'generic', { proposed: input.label })
      seen.set(input.label, [...(seen.get(input.label) ?? []), outcome])
      return outcome
    },
  } satisfies JobHandler<{ label: string }>
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

describe('job runner', () => {
  it('runs a queued job to succeeded and emits progress', async () => {
    const double: JobHandler<{ n: number }> = {
      type: 'double',
      input: z.object({ n: z.number() }),
      async run(ctx, input) {
        ctx.progress('halfway', { n: input.n })
        return input.n * 2
      },
    }
    const { runner, events } = setup([double])

    expect(() => runner.enqueue('literature', 'nope', {})).toThrow(/unknown job type/i)
    expect(() => runner.enqueue('literature', 'double', { n: 'x' })).toThrow()

    const id = runner.enqueue('literature', 'double', { n: 2 })
    expect(jobOf(runner, id).status).toBe('queued')

    await runner.tick()

    expect(jobOf(runner, id)).toMatchObject({
      module: 'literature',
      type: 'double',
      status: 'succeeded',
      input: { n: 2 },
      attempts: 1,
      error: null,
    })
    expect(events).toContainEqual({
      type: 'progress',
      jobId: id,
      message: 'halfway',
      data: { n: 2 },
    })
    expect(statusesOf(events, id)).toEqual(['queued', 'running', 'succeeded'])
  })

  it('pauses on approval, resumes with approved value', async () => {
    const seen = new Map<string, ApprovalOutcome<unknown>[]>()
    const { runner, events } = setup([askHandler(seen)])
    const id = runner.enqueue('literature', 'ask', { label: 'a' })

    await runner.tick()

    expect(jobOf(runner, id).status).toBe('waiting_approval')
    expect(seen.get('a')).toBeUndefined()
    const pending = runner.listApprovals('pending')
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({
      jobId: id,
      key: 'confirm',
      kind: 'generic',
      payload: { proposed: 'a' },
      status: 'pending',
      response: null,
      respondedAt: null,
    })
    expect(events).toContainEqual({ type: 'approval', approval: pending[0] })

    runner.respond(pending[0].id, { decision: 'approved', value: { x: 1 } })
    expect(jobOf(runner, id).status).toBe('queued')
    await runner.tick()

    expect(seen.get('a')).toEqual([{ status: 'approved', value: { x: 1 } }])
    expect(jobOf(runner, id).status).toBe('succeeded')
    expect(runner.listApprovals('pending')).toEqual([])
    expect(runner.listApprovals()[0]).toMatchObject({ status: 'approved' })
    expect(statusesOf(events, id)).toEqual([
      'queued',
      'running',
      'waiting_approval',
      'queued',
      'running',
      'succeeded',
    ])
  })

  it('edited and rejected outcomes reach the handler', async () => {
    const seen = new Map<string, ApprovalOutcome<unknown>[]>()
    const { runner } = setup([askHandler(seen)])
    const edited = runner.enqueue('literature', 'ask', { label: 'edited' })
    const rejected = runner.enqueue('literature', 'ask', { label: 'rejected' })
    const plain = runner.enqueue('literature', 'ask', { label: 'plain' })
    await runner.tick()

    const approvalFor = (jobId: JobId) => {
      const a = runner.listApprovals('pending').find((x) => x.jobId === jobId)
      if (!a) throw new Error(`no pending approval for ${jobId}`)
      return a.id
    }
    runner.respond(approvalFor(edited), { decision: 'edited', value: { x: 2 } })
    runner.respond(approvalFor(rejected), { decision: 'rejected', reason: 'off topic' })
    runner.respond(approvalFor(plain), { decision: 'approved' })
    await runner.tick()

    expect(seen.get('edited')).toEqual([{ status: 'edited', value: { x: 2 } }])
    expect(seen.get('rejected')).toEqual([{ status: 'rejected', reason: 'off topic' }])
    // Approving without a value approves the proposal as it was.
    expect(seen.get('plain')).toEqual([{ status: 'approved', value: { proposed: 'plain' } }])
    // The handler decides what a rejection means; this one just returns.
    for (const id of [edited, rejected, plain]) expect(jobOf(runner, id).status).toBe('succeeded')
  })

  it('rejects second response and response to cancelled job', async () => {
    const seen = new Map<string, ApprovalOutcome<unknown>[]>()
    const runs: string[] = []
    const { runner } = setup([askHandler(seen, runs)])
    const a = runner.enqueue('literature', 'ask', { label: 'a' })
    const b = runner.enqueue('literature', 'ask', { label: 'b' })
    await runner.tick()
    const [approvalA, approvalB] = ['a', 'b'].map((label) => {
      const found = runner.listApprovals().find((x) => x.jobId === (label === 'a' ? a : b))
      if (!found) throw new Error('missing approval')
      return found.id
    })

    runner.respond(approvalA, { decision: 'approved' })
    expect(() => runner.respond(approvalA, { decision: 'rejected' })).toThrow(/already resolved/)

    runner.cancel(b)
    expect(jobOf(runner, b).status).toBe('cancelled')
    expect(() => runner.respond(approvalB, { decision: 'approved' })).toThrow(/cancelled/)
    expect(runner.listApprovals('pending')).toEqual([])

    await runner.tick()
    expect(() => runner.respond(approvalA, { decision: 'approved' })).toThrow(/already resolved/)

    expect(jobOf(runner, a).status).toBe('succeeded')
    expect(jobOf(runner, b).status).toBe('cancelled')
    // a: first run + one resume. b: only its first run, never resumed.
    expect(runs).toEqual(['a', 'b', 'a'])
    expect(seen.get('a')).toHaveLength(1)
    expect(seen.get('b')).toBeUndefined()
  })

  it('resets orphaned running jobs and resumes from checkpoint', async () => {
    const seenCheckpoints: unknown[] = []
    const resumable: JobHandler<Record<string, never>> = {
      type: 'resumable',
      input: z.object({}),
      async run(ctx) {
        seenCheckpoints.push(ctx.getCheckpoint<{ done: number }>())
        ctx.checkpoint({ done: 3 })
      },
    }
    const seen = new Map<string, ApprovalOutcome<unknown>[]>()

    // First "app session": one job crashes mid-run, another is waiting for the researcher.
    const first = setup([resumable, askHandler(seen)])
    const waiting = first.runner.enqueue('literature', 'ask', { label: 'w' })
    await first.runner.tick()
    const orphan = first.runner.enqueue('literature', 'resumable', {})
    first.project.db
      .update(coreJobs)
      .set({ status: 'running', attempts: 1, checkpoint: { done: 2 } })
      .where(eq(coreJobs.id, orphan))
      .run()
    first.project.close()

    // Next start: same folder, fresh runner.
    const second = setup([resumable, askHandler(seen)], first.dir)
    second.runner.recover()
    expect(jobOf(second.runner, orphan).status).toBe('queued')
    expect(jobOf(second.runner, waiting).status).toBe('waiting_approval')

    await second.runner.tick()

    expect(seenCheckpoints).toEqual([{ done: 2 }])
    expect(jobOf(second.runner, orphan)).toMatchObject({
      status: 'succeeded',
      checkpoint: { done: 3 },
      attempts: 2,
    })
    expect(jobOf(second.runner, waiting).status).toBe('waiting_approval')
  })

  it('retries with growing waits then fails', async () => {
    let calls = 0
    const flaky: JobHandler<Record<string, never>> = {
      type: 'flaky',
      input: z.object({}),
      limits: { maxAttempts: 3 },
      async run() {
        calls++
        throw new Error('upstream 503')
      },
    }
    const { runner, sleeps } = setup([flaky])
    const id = runner.enqueue('literature', 'flaky', {})

    await runner.tick()

    expect(calls).toBe(3)
    expect(sleeps).toEqual([500, 1000])
    expect(jobOf(runner, id)).toMatchObject({
      status: 'failed',
      error: 'upstream 503',
      attempts: 3,
    })
  })

  it('succeeds when a retry succeeds', async () => {
    let calls = 0
    const flaky: JobHandler<Record<string, never>> = {
      type: 'flaky',
      input: z.object({}),
      async run() {
        calls++
        if (calls === 1) throw new Error('transient')
      },
    }
    const { runner, sleeps } = setup([flaky])
    const id = runner.enqueue('literature', 'flaky', {})

    await runner.tick()

    expect(sleeps).toEqual([500])
    expect(jobOf(runner, id)).toMatchObject({ status: 'succeeded', attempts: 2, error: null })
  })

  it('stops at step limit', async () => {
    let calls = 0
    const looping: JobHandler<Record<string, never>> = {
      type: 'looping',
      input: z.object({}),
      limits: { maxSteps: 5 },
      async run(ctx) {
        calls++
        for (let i = 0; i < 6; i++) ctx.step()
      },
    }
    const { runner, sleeps } = setup([looping])
    const id = runner.enqueue('literature', 'looping', {})

    await runner.tick()

    expect(jobOf(runner, id)).toMatchObject({
      status: 'failed',
      error: new StepLimitError(5).message,
      attempts: 1,
    })
    expect(calls).toBe(1)
    expect(sleeps).toEqual([])
  })

  it('fails with a time limit error when the handler ignores its signal', async () => {
    let signal: AbortSignal | undefined
    const slow: JobHandler<Record<string, never>> = {
      type: 'slow',
      input: z.object({}),
      limits: { maxMs: 20 },
      async run(ctx) {
        signal = ctx.signal
        await new Promise((r) => setTimeout(r, 200))
      },
    }
    const { runner, sleeps } = setup([slow])
    const id = runner.enqueue('literature', 'slow', {})

    await runner.tick()

    expect(signal?.aborted).toBe(true)
    expect(jobOf(runner, id)).toMatchObject({ status: 'failed', attempts: 1 })
    expect(jobOf(runner, id).error).toMatch(/time limit/i)
    expect(sleeps).toEqual([])
  })

  it('cancelling a running job aborts it and it stays cancelled', async () => {
    const started = deferred()
    let signal: AbortSignal | undefined
    const hanging: JobHandler<Record<string, never>> = {
      type: 'hanging',
      input: z.object({}),
      async run(ctx) {
        signal = ctx.signal
        started.resolve()
        await new Promise(() => {})
      },
    }
    const { runner, events } = setup([hanging])
    const id = runner.enqueue('literature', 'hanging', {})

    const ticking = runner.tick()
    await started.promise
    runner.cancel(id)
    await ticking

    expect(signal?.aborted).toBe(true)
    expect(jobOf(runner, id).status).toBe('cancelled')
    expect(statusesOf(events, id)).toEqual(['queued', 'running', 'cancelled'])
  })

  it('re-queues when the approval is answered while the handler is still unwinding', async () => {
    const unwinding = deferred()
    const release = deferred()
    const outcomes: unknown[] = []
    const slowUnwind: JobHandler<Record<string, never>> = {
      type: 'slowUnwind',
      input: z.object({}),
      async run(ctx) {
        try {
          outcomes.push(ctx.approval('confirm', 'generic', {}))
        } finally {
          if (outcomes.length === 0) {
            unwinding.resolve()
            await release.promise
          }
        }
      },
    }
    const { runner } = setup([slowUnwind])
    const id = runner.enqueue('literature', 'slowUnwind', {})

    const ticking = runner.tick()
    await unwinding.promise
    const [approval] = runner.listApprovals('pending')
    runner.respond(approval.id, { decision: 'approved', value: 'ok' })
    release.resolve()
    await ticking

    expect(outcomes).toEqual([{ status: 'approved', value: 'ok' }])
    expect(jobOf(runner, id).status).toBe('succeeded')
  })

  it('audits researcher decisions with kind and answer', async () => {
    const { runner, project } = setup([askHandler(new Map())])
    const ask = async (label: string) => {
      const jobId = runner.enqueue('literature', 'ask', { label })
      await runner.tick()
      return { jobId, approvalId: pendingApproval(runner, jobId).id }
    }
    const approved = await ask('approved')
    const edited = await ask('edited')
    const rejected = await ask('rejected')

    runner.respond(approved.approvalId, { decision: 'approved' })
    runner.respond(edited.approvalId, { decision: 'edited', value: { x: 2 } })
    runner.respond(rejected.approvalId, { decision: 'rejected', reason: 'off topic' })
    // A refused second answer leaves no trace.
    expect(() => runner.respond(edited.approvalId, { decision: 'approved' })).toThrow()

    const row = (
      a: { jobId: JobId; approvalId: string },
      decision: string,
      answer: Record<string, unknown>,
    ) => [
      {
        id: expect.any(String),
        ts: expect.any(Number),
        actor: 'researcher',
        module: 'literature',
        action: `approval.${decision}`,
        jobId: a.jobId,
        model: null,
        promptHash: null,
        detail: { approvalId: a.approvalId, key: 'confirm', kind: 'generic', ...answer },
      },
    ]
    const auditOf = (jobId: JobId) => listAudit(project.db, { jobId })
    expect(auditOf(approved.jobId)).toEqual(row(approved, 'approved', {}))
    expect(auditOf(edited.jobId)).toEqual(row(edited, 'edited', { value: { x: 2 } }))
    expect(auditOf(rejected.jobId)).toEqual(row(rejected, 'rejected', { reason: 'off topic' }))
  })

  it('audits a cancel and marks its approvals as closed by the system', async () => {
    const { runner, project, events } = setup([askHandler(new Map())])
    const id = runner.enqueue('literature', 'ask', { label: 'a' })
    await runner.tick()
    const approvalId = pendingApproval(runner, id).id

    runner.cancel(id)
    runner.cancel(id) // Cancelling twice is a no-op.

    const [closed] = runner.listApprovals()
    expect(closed).toMatchObject({ id: approvalId, status: 'rejected' })
    expect(closed.response).toEqual({ reason: 'Job cancelled', by: 'system' })
    expect(events).toContainEqual({ type: 'approval', approval: closed })
    expect(listAudit(project.db, { jobId: id })).toEqual([
      {
        id: expect.any(String),
        ts: expect.any(Number),
        actor: 'system',
        module: 'literature',
        action: 'job.cancelled',
        jobId: id,
        model: null,
        promptHash: null,
        detail: { cancelledApprovals: [approvalId] },
      },
    ])
  })

  it('emits the resolved approval after respond', async () => {
    const { runner, events } = setup([askHandler(new Map())])
    const id = runner.enqueue('literature', 'ask', { label: 'a' })
    await runner.tick()

    runner.respond(pendingApproval(runner, id).id, { decision: 'edited', value: { x: 2 } })

    const [resolved] = runner.listApprovals()
    expect(resolved).toMatchObject({ status: 'edited', respondedAt: expect.any(Number) })
    expect(events).toContainEqual({ type: 'approval', approval: resolved })
  })

  it('an approved job that never failed ends with one attempt', async () => {
    const { runner } = setup([askHandler(new Map())])
    const id = runner.enqueue('literature', 'ask', { label: 'a' })
    await runner.tick()
    runner.respond(pendingApproval(runner, id).id, { decision: 'approved' })
    await runner.tick()
    expect(jobOf(runner, id)).toMatchObject({ status: 'succeeded', attempts: 1 })
  })

  it('accumulates steps across an approval replay', async () => {
    let passedApproval = false
    const stepped: JobHandler<Record<string, never>> = {
      type: 'stepped',
      input: z.object({}),
      limits: { maxSteps: 5 },
      async run(ctx) {
        if (!ctx.getCheckpoint()) {
          for (let i = 0; i < 3; i++) ctx.step()
          ctx.checkpoint({ firstHalf: true })
        }
        ctx.approval('go', 'generic', {})
        passedApproval = true
        for (let i = 0; i < 3; i++) ctx.step()
      },
    }
    const { runner } = setup([stepped])
    const id = runner.enqueue('literature', 'stepped', {})
    await runner.tick()
    expect(jobOf(runner, id)).toMatchObject({ status: 'waiting_approval', steps: 3 })

    runner.respond(pendingApproval(runner, id).id, { decision: 'approved' })
    await runner.tick()

    expect(passedApproval).toBe(true)
    expect(jobOf(runner, id)).toMatchObject({
      status: 'failed',
      error: new StepLimitError(5).message,
    })
  })

  it('accumulates steps across retries', async () => {
    const flaky: JobHandler<Record<string, never>> = {
      type: 'flaky',
      input: z.object({}),
      limits: { maxSteps: 5 },
      async run(ctx) {
        for (let i = 0; i < 3; i++) ctx.step()
        throw new Error('transient')
      },
    }
    const { runner } = setup([flaky])
    const id = runner.enqueue('literature', 'flaky', {})
    await runner.tick()
    expect(jobOf(runner, id)).toMatchObject({
      status: 'failed',
      error: new StepLimitError(5).message,
      attempts: 2,
    })
  })

  it('recover fails jobs with no attempts left and re-queues the others', async () => {
    let runs = 0
    const noop = (type: string, maxAttempts?: number): JobHandler<Record<string, never>> => ({
      type,
      input: z.object({}),
      limits: { maxAttempts },
      async run() {
        runs++
      },
    })
    const { runner, project } = setup([noop('default'), noop('twice', 2)])
    const orphan = (type: string, attempts: number) => {
      const id = runner.enqueue('literature', type, {})
      project.db
        .update(coreJobs)
        .set({ status: 'running', attempts })
        .where(eq(coreJobs.id, id))
        .run()
      return id
    }
    const exhausted = orphan('default', 3)
    const exhaustedOwnLimit = orphan('twice', 2)
    const lastChance = orphan('default', 2)

    runner.recover()

    expect(jobOf(runner, exhausted)).toMatchObject({ status: 'failed', attempts: 3 })
    expect(jobOf(runner, exhausted).error).toMatch(/crashed or was interrupted.* 3 /)
    expect(jobOf(runner, exhaustedOwnLimit).status).toBe('failed')
    expect(jobOf(runner, exhaustedOwnLimit).error).toMatch(/crashed or was interrupted.* 2 /)
    expect(jobOf(runner, lastChance)).toMatchObject({ status: 'queued', attempts: 3 })

    await runner.tick()

    expect(runs).toBe(1)
    expect(jobOf(runner, exhausted).status).toBe('failed')
    expect(jobOf(runner, lastChance)).toMatchObject({ status: 'succeeded', attempts: 3 })
  })

  it('a throwing emit does not break the runner', async () => {
    const reporting: JobHandler<Record<string, never>> = {
      type: 'reporting',
      input: z.object({}),
      async run(ctx) {
        ctx.progress('working')
        ctx.approval('ok', 'generic', {})
      },
    }
    const { runner } = setup([reporting], tmp(), () => {
      throw new Error('listener bug')
    })
    const id = runner.enqueue('literature', 'reporting', {})
    await runner.tick()
    runner.respond(pendingApproval(runner, id).id, { decision: 'approved' })
    await runner.tick()
    expect(jobOf(runner, id)).toMatchObject({ status: 'succeeded', attempts: 1 })
  })

  it('writes audit entries with module and jobId filled in', async () => {
    const audited: JobHandler<Record<string, never>> = {
      type: 'audited',
      input: z.object({}),
      async run(ctx) {
        ctx.audit({
          actor: 'agent',
          action: 'demo.done',
          model: { providerId: 'p1', modelId: 'm1' },
          promptHash: 'abc123',
          detail: { rows: 1 },
        })
      },
    }
    const { runner, project } = setup([audited])
    const id = runner.enqueue('literature', 'audited', {})
    await runner.tick()

    writeAudit(project.db, {
      id: 'manual-1',
      ts: 5,
      actor: 'system',
      module: 'core',
      action: 'project.opened',
      jobId: null,
      model: null,
      promptHash: null,
      detail: null,
    })

    expect(listAudit(project.db, { jobId: id })).toEqual([
      {
        id: expect.any(String),
        ts: expect.any(Number),
        actor: 'agent',
        module: 'literature',
        action: 'demo.done',
        jobId: id,
        model: { providerId: 'p1', modelId: 'm1' },
        promptHash: 'abc123',
        detail: { rows: 1 },
      },
    ])
    expect(listAudit(project.db, { module: 'core' }).map((e) => e.action)).toEqual([
      'project.opened',
    ])
    expect(listAudit(project.db)).toHaveLength(2)
  })
})
