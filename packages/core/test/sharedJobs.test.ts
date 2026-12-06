import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  type FeatureModule,
  type JobHandler,
  PlannerInputSchema,
  ResearchInputSchema,
  sharedJobs,
} from '@libre/contracts'
import { createFakePorts } from '@libre/contracts/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { checkSharedJobs, createJobRunner, openProject, type ProjectHandle } from '../src/index'

const tmpDirs: string[] = []
const handles: ProjectHandle[] = []
afterEach(() => {
  for (const h of handles.splice(0)) {
    try {
      h.close()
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

// biome-ignore lint/suspicious/noExplicitAny: handlers have different input types
const job = (type: string, input: z.ZodType<any>): JobHandler<any> => ({
  type,
  input,
  run: async () => null,
})

const literature = (...jobs: JobHandler<unknown>[]): FeatureModule => ({
  id: 'literature',
  tablePrefix: 'lit_',
  jobs,
})

describe('checkSharedJobs', () => {
  it('accepts an owner that uses the schemas from sharedJobs', () => {
    expect(() =>
      checkSharedJobs([
        literature(
          job('literature.plan', sharedJobs['literature.plan'].input),
          job('literature.research', ResearchInputSchema),
          job('literature.screen', z.object({ paperId: z.string() })),
        ),
      ]),
    ).not.toThrow()
  })

  it('accepts modules that handle no shared job', () => {
    expect(() => checkSharedJobs([literature(job('literature.demo', z.unknown()))])).not.toThrow()
  })

  it('refuses an owner whose schema is another one, even one of the same shape', () => {
    const copy = z.object({
      topic: z.string(),
      venue: z.string(),
      yearFrom: z.number().int(),
      yearTo: z.number().int(),
    })
    expect(() => checkSharedJobs([literature(job('literature.plan', copy))])).toThrow(
      'Job "literature.plan" in "literature" must use its input schema from sharedJobs in @libre/contracts',
    )
    expect(() =>
      checkSharedJobs([
        literature(job('literature.plan', PlannerInputSchema.extend({ x: z.string() }))),
      ]),
    ).toThrow(/must use its input schema/)
  })

  it('refuses a module that handles another area’s shared job', () => {
    const writing: FeatureModule = {
      id: 'writing',
      tablePrefix: 'wr_',
      jobs: [job('literature.plan', PlannerInputSchema)],
    }
    expect(() => checkSharedJobs([writing])).toThrow(
      'Job "literature.plan" belongs to module "literature", so "writing" may not handle it',
    )
  })

  it('stops the job runner from starting', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre-shared-'))
    tmpDirs.push(dir)
    const project = openProject(dir, [])
    handles.push(project)
    expect(() =>
      createJobRunner({
        project,
        modules: [literature(job('literature.plan', z.object({ topic: z.string() })))],
        ports: createFakePorts(),
        models: { forAgent: () => [] },
        emit: () => {},
      }),
    ).toThrow(/must use its input schema/)
  })
})
