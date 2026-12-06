import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type ClaimId,
  ClaimIdSchema,
  type ModelRef,
  type ModelRegistry,
  newId,
  type PassageId,
  type SectionId,
  SectionIdSchema,
  type ToolContext,
} from '@libre/contracts'
import { fixtures } from '@libre/contracts/testing'
import {
  coreMigrationsFolder,
  createJobRunner,
  listAudit,
  openProject,
  type ProjectHandle,
  type RunnerEvent,
  UnassignedAgentError,
  wirePorts,
} from '@libre/core'
import type { LanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { eq } from 'drizzle-orm'
import { afterEach, describe, expect, it } from 'vitest'
import { wr_CheckResults, wr_Claims, wr_Sections } from '../src/db/schema'
import { migrationsFolder } from '../src/migrations'
import { writingModule } from '../src/worker'
import { setup } from './setup'

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
}
const finishReason = { unified: 'stop', raw: 'stop' } as const

const OA_REF: ModelRef = { providerId: 'oa', modelId: 'gpt-4o' }
const AN_REF: ModelRef = { providerId: 'an', modelId: 'claude-3-5-sonnet' }

function jsonModel(
  ref: ModelRef,
  payload: { supports: boolean; rationale: string },
  delayMs = 0,
): LanguageModel {
  return new MockLanguageModelV4({
    provider: ref.providerId,
    modelId: ref.modelId,
    doGenerate: async ({ abortSignal }) => {
      if (delayMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, delayMs)
          abortSignal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(abortSignal.reason)
            },
            { once: true },
          )
        })
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        finishReason,
        usage,
        warnings: [],
      }
    },
  })
}

const tmpDirs: string[] = []
const projects: ProjectHandle[] = []

afterEach(() => {
  for (const p of projects.splice(0)) {
    try {
      p.close()
    } catch {
      // On Windows, closing a SQLite database can throw if WAL file locks
      // are still held. Swallow the error and let the temp dir cleanup
      // handle the rest.
    }
  }
  for (const d of tmpDirs.splice(0)) {
    let attempts = 3
    while (attempts-- > 0) {
      try {
        fs.rmSync(d, { recursive: true, force: true })
        break
      } catch {
        if (attempts === 0) {
          // On Windows, SQLite WAL file locks may persist briefly after close().
          // The directory will be cleaned up by the OS temp cleaner.
        }
      }
    }
  }
})

function setupWithModels(models: ModelRegistry) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-wr-job-'))
  tmpDirs.push(dir)
  const project = openProject(dir, [
    { id: 'core', migrationsFolder: coreMigrationsFolder },
    { id: writingModule.id, migrationsFolder },
  ])
  projects.push(project)
  const events: RunnerEvent[] = []
  const runner = createJobRunner({
    project,
    modules: [writingModule],
    ports: wirePorts([], { fakes: true }),
    models,
    emit: (e) => void events.push(e),
    sleep: async () => {},
  })
  return { project, runner, events }
}

function seedClaim(
  project: ProjectHandle,
  opts: { text?: string; passageIds?: PassageId[] } = {},
): { sectionId: SectionId; claimId: ClaimId } {
  const now = 1_700_000_000_000
  const sectionId = SectionIdSchema.parse(newId('sec'))
  const claimId = ClaimIdSchema.parse(newId('clm'))
  project.db
    .insert(wr_Sections)
    .values({ id: sectionId, title: 'Results', order: 1, createdAt: now, updatedAt: now })
    .run()
  project.db
    .insert(wr_Claims)
    .values({
      id: claimId,
      sectionId,
      text: opts.text ?? 'The paper states "achieves 28.4 BLEU" on WMT 2014.',
      passageIds: opts.passageIds ?? [fixtures.passages[1].id],
      runIds: [],
      status: 'unchecked',
      createdAt: now,
      updatedAt: now,
    })
    .run()
  return { sectionId, claimId }
}

describe('writing.verifyClaim job', () => {
  it('verifies a claim, persists results, audits once, emits progress and dataChanged', async () => {
    const models: ModelRegistry = {
      forAgent: (agentId) => {
        if (agentId !== 'claimChecker') throw new UnassignedAgentError(agentId)
        return [
          {
            ref: OA_REF,
            model: jsonModel(OA_REF, { supports: true, rationale: 'Supported by passage 2.' }),
          },
          {
            ref: AN_REF,
            model: jsonModel(AN_REF, { supports: true, rationale: 'Matches 28.4 BLEU.' }),
          },
        ]
      },
    }
    const { project, runner, events } = setupWithModels(models)
    const { claimId } = seedClaim(project)

    const jobId = runner.enqueue('writing', 'writing.verifyClaim', { claimId })
    await runner.tick()

    const job = runner.list()[0]
    expect(job).toMatchObject({ id: jobId, status: 'succeeded', steps: 2 })
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'progress', jobId, message: expect.any(String) }),
    )
    expect(events).toContainEqual({ type: 'data', module: 'writing', topic: 'claims' })
    expect(events).toContainEqual({ type: 'data', module: 'writing', topic: 'checks' })

    const claimRow = project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()
    expect(claimRow?.status).toBe('supported')

    const audits = listAudit(project.db, { jobId }).filter(
      (a) => a.action === 'writing.claim.verified',
    )
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      actor: 'agent',
      module: 'writing',
      detail: { claimId, status: 'supported', needsSettings: false },
    })
  })

  it('produces unsure under default fake models and stays idempotent on replay', async () => {
    const { project, runner } = setup()
    const { claimId } = seedClaim(project)

    const jobId = runner.enqueue('writing', 'writing.verifyClaim', { claimId })
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()?.status).toBe(
      'unsure',
    )
    expect(
      project.db.select().from(wr_CheckResults).where(eq(wr_CheckResults.claimId, claimId)).all(),
    ).toHaveLength(3)

    // Simulate replay after checkpoint: should not duplicate audit or check rows.
    project.sqlite.prepare("update core_jobs set status = 'queued' where id = ?").run(jobId)
    await runner.tick()

    expect(runner.list()[0].status).toBe('succeeded')
    expect(
      listAudit(project.db, { jobId }).filter((a) => a.action === 'writing.claim.verified'),
    ).toHaveLength(1)
    expect(
      project.db.select().from(wr_CheckResults).where(eq(wr_CheckResults.claimId, claimId)).all(),
    ).toHaveLength(3)
  })

  it('rejects invalid input without a valid ClaimId', () => {
    const { runner } = setup()
    expect(() => runner.enqueue('writing', 'writing.verifyClaim', { claimId: 'bad-id' })).toThrow()
  })

  it('stops cleanly when cancelled while running', async () => {
    const models: ModelRegistry = {
      forAgent: (agentId) => {
        if (agentId !== 'claimChecker') throw new UnassignedAgentError(agentId)
        return [
          {
            ref: OA_REF,
            model: jsonModel(OA_REF, { supports: true, rationale: 'Slow' }, 5000),
          },
          {
            ref: AN_REF,
            model: jsonModel(AN_REF, { supports: true, rationale: 'Slow' }, 5000),
          },
        ]
      },
    }
    const { project, runner } = setupWithModels(models)
    const { claimId } = seedClaim(project)

    const jobId = runner.enqueue('writing', 'writing.verifyClaim', { claimId })
    const tickPromise = runner.tick()
    await new Promise((resolve) => setTimeout(resolve, 40))
    runner.cancel(jobId)
    await tickPromise

    expect(runner.list()[0].status).toBe('cancelled')
    expect(project.db.select().from(wr_Claims).where(eq(wr_Claims.id, claimId)).get()?.status).toBe(
      'unchecked',
    )
    expect(project.db.select().from(wr_CheckResults).all()).toEqual([])
  })
})

describe('writingModule.tools verify', () => {
  it('verifies both persisted claims and inline claims using ToolContext', async () => {
    const { project, context } = setup()
    const { claimId } = seedClaim(project)

    let steps = 0
    const audits: string[] = []
    const controller = new AbortController()
    const toolCtx: ToolContext = {
      ...context,
      ports: wirePorts([], { fakes: true }),
      jobId: 'job_00000000-0000-4000-8000-000000000001' as ToolContext['jobId'],
      signal: controller.signal,
      step: () => {
        steps++
      },
      audit: (entry) => {
        audits.push(entry.action)
      },
    }

    const tools = writingModule.tools?.(toolCtx)
    const verifyTool = tools?.verify as
      | {
          execute: (
            input: unknown,
            options: { toolCallId: string; messages: [] },
          ) => Promise<{ claimId: ClaimId | null; status: string; untraced: string[] }>
        }
      | undefined
    if (!verifyTool) throw new Error('expected writingModule.tools.verify')

    const persistedRes = await verifyTool.execute({ claimId }, { toolCallId: 'tc-1', messages: [] })
    expect(persistedRes).toMatchObject({ claimId, status: 'unsure' })
    expect(steps).toBe(2)

    const inlineRes = await verifyTool.execute(
      {
        text: 'Inline claim with untraced 99.5.',
        passageIds: [fixtures.passages[1].id],
        runIds: [],
      },
      { toolCallId: 'tc-2', messages: [] },
    )
    expect(inlineRes).toMatchObject({
      claimId: null,
      status: 'failed',
      untraced: ['99.5'],
    })
    expect(steps).toBe(4)
    expect(audits).toEqual(['writing.tool.verify', 'writing.tool.verify'])
  })
})
