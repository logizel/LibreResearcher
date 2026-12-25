import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { invoker, launchApp, runJob } from './helpers'

// The integration checkpoint with a real model, real sources and the real local models: the
// literature flow from a new project to a confirmed evidence table, then the writing area's claim
// check on a real passage. It is slow (Docling installs on the first PDF) and needs the network, so
// it runs only when a key is given:
//
//   LR_E2E_KEY=…  LR_E2E_MODEL=…  LR_E2E_BASE_URL=https://…/v1  pnpm --filter @libre/desktop e2e real
//
// LR_E2E_PROVIDER is the provider type (default `openai-compatible`; `openai`, `anthropic` and
// `google` need no LR_E2E_BASE_URL). LR_E2E_MODEL_2 is a second model of another family on the same
// server, for the claim checker; without it, claims come out "unsure". LR_E2E_TOPIC replaces the
// research topic. The key is typed into the app as a researcher would, never written to a file.

const KINDS = ['openai', 'anthropic', 'google', 'openai-compatible'] as const
type Kind = (typeof KINDS)[number]

const kind = (process.env.LR_E2E_PROVIDER || 'openai-compatible') as Kind
const KEY = process.env.LR_E2E_KEY ?? ''
const MODEL = process.env.LR_E2E_MODEL ?? ''
const MODEL_2 = process.env.LR_E2E_MODEL_2 ?? ''
const BASE_URL = process.env.LR_E2E_BASE_URL ?? ''
const TOPIC = process.env.LR_E2E_TOPIC || 'attention mechanisms in neural machine translation'

const MINUTE = 60_000
const isFinished = (status: string) => ['succeeded', 'failed', 'cancelled'].includes(status)

interface JobRow {
  id: string
  type: string
  status: string
  error: string | null
}
interface ApprovalRow {
  id: string
  kind: string
  status: string
}
interface Hit {
  passage: { id: string; hiddenTextFlag: boolean; text: string }
  score: number
}

test.skip(
  !KEY || !MODEL || (kind === 'openai-compatible' && !BASE_URL),
  'Runs only with a real model: set LR_E2E_KEY, LR_E2E_MODEL and LR_E2E_BASE_URL',
)

test('a real model takes a new project through literature to a checked claim', async () => {
  if (!KINDS.includes(kind)) throw new Error(`LR_E2E_PROVIDER must be one of ${KINDS.join(', ')}`)
  test.setTimeout(120 * MINUTE)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'libre e2e real ü-'))
  const profileDir = path.join(tmp, 'profile')
  const projectDir = path.join(tmp, 'project')
  const { app, page } = await launchApp({ profileDir, env: { LR_TEST_MODULE: '1' } })
  const { invoke, feature: call } = invoker(page)
  /** A query's answer. The app's error ends the test with its own message. */
  const feature = async (module: string, name: string, input?: unknown) => {
    const answer = await call(module, name, input)
    if (typeof answer === 'string' && answer.startsWith('Error: ')) {
      throw new Error(`${module} ${name}: ${answer}`)
    }
    return answer
  }
  const summary: Record<string, unknown> = { provider: kind, model: MODEL, topic: TOPIC }
  const started = Date.now()
  const timed = async <T>(name: string, step: () => Promise<T>): Promise<T> =>
    test.step(name, async () => {
      const t = Date.now()
      try {
        return await step()
      } finally {
        summary[`${name} (s)`] = Math.round((Date.now() - t) / 1000)
      }
    })

  /** The answer to `channel`, which must be a list. The app's error otherwise. */
  const list = async <T>(channel: string): Promise<T[]> => {
    const answer = await invoke(channel)
    if (!Array.isArray(answer)) throw new Error(`${channel}: ${String(answer)}`)
    return answer as T[]
  }
  const jobs = () => list<JobRow>('jobs:list')
  /** Checks `done` every 2 seconds. An error from `done` ends the wait at once. */
  const until = async (message: string, timeout: number, done: () => Promise<boolean>) => {
    const deadline = Date.now() + timeout
    while (!(await done())) {
      if (Date.now() > deadline) throw new Error(`${message} within ${timeout / MINUTE} minutes`)
      await page.waitForTimeout(2000)
    }
  }
  /** Waits until every job of `type` has finished, then fails if one of them did not succeed. */
  const waitForJobs = async (type: string, timeout: number) => {
    let mine: JobRow[] = []
    await until(`${type} did not finish`, timeout, async () => {
      mine = (await jobs()).filter((j) => j.type === type)
      return mine.length > 0 && mine.every((j) => isFinished(j.status))
    })
    const failed = mine.filter((j) => j.status !== 'succeeded')
    if (failed.length > 0) {
      throw new Error(`${type} failed: ${failed.map((j) => j.error ?? j.status).join('; ')}`)
    }
    return mine
  }
  /** Approves an approval of `kind`, failing early if the job that should ask fails instead. */
  const approve = async (approvalKind: string, jobType: string, timeout: number) => {
    await until(`No ${approvalKind} approval came`, timeout, async () => {
      const failed = (await jobs()).find((j) => j.type === jobType && j.status === 'failed')
      if (failed) throw new Error(`${jobType} failed: ${failed.error}`)
      const approvals = await list<ApprovalRow>('approvals:list')
      return approvals.some((a) => a.kind === approvalKind && a.status === 'pending')
    })
    await page.locator('nav[aria-label="Main"] a[href="#/approvals"]').click()
    await page
      .getByRole('button', { name: /^Approve/ })
      .first()
      .click()
    await expect(page.getByText('Nothing is waiting for you.')).toBeVisible()
  }

  try {
    await timed('model', async () => {
      // No project and no model yet: the assistant asks for a model first.
      const card = page.getByRole('listitem', { name: 'Connect a model' })
      await expect(card).toBeVisible()
      const label = {
        openai: 'OpenAI',
        anthropic: 'Anthropic',
        google: 'Google Gemini',
        'openai-compatible': 'Other server',
      }[kind]
      await card.locator('label', { hasText: new RegExp(`^${label}`) }).click()
      if (kind === 'openai-compatible') await card.getByLabel('Server address').fill(BASE_URL)
      await card.getByLabel('API key').fill(KEY)
      await card.getByRole('button', { name: `Connect ${label}` }).click()
      // The test profile has no keyring, so the app asks before storing the key.
      await card.getByRole('button', { name: 'Store it anyway' }).click()
      await card.getByLabel('Model', { exact: true }).fill(MODEL)
      await card.getByRole('button', { name: 'Use this model' }).click()
      const failed = page.getByText(/The test call failed/)
      // The card goes away once the key works.
      await expect(async () => {
        if (await failed.isVisible()) return
        expect(await card.count()).toBe(0)
      }).toPass({ timeout: 2 * MINUTE })
      if (await failed.isVisible())
        throw new Error((await failed.textContent()) ?? 'The key test failed')
    })

    await timed('plan', async () => {
      // The folder dialog is the system's own, so main answers it here.
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never
      }, projectDir)
      fs.mkdirSync(projectDir)
      // The first message is the topic; the assistant names the project and asks for a folder.
      await page.getByLabel('Message').fill(TOPIC)
      await page.getByLabel('Message').press('Enter')
      const start = page.getByRole('listitem', { name: 'Start a project' })
      await start.getByLabel('Project name').fill('Real-key checkpoint')
      await start.getByRole('button', { name: 'Choose a folder and start' }).click()
      await until('The project was not created', MINUTE, async () => {
        const alert = page.getByRole('alert')
        if (await alert.count()) throw new Error((await alert.first().textContent()) ?? 'error')
        return (await invoke('project:current')) !== null
      })
      await approve('plan', 'literature.plan', 10 * MINUTE)
    })

    await timed('research', async () => {
      summary.researchJobs = (await waitForJobs('literature.research', 30 * MINUTE)).length
      const papers = (await feature('test', 'ports.papers')) as unknown[]
      summary.papers = papers.length
      expect(papers.length, 'research found no papers').toBeGreaterThan(0)
    })

    const papersScreen = () =>
      page.evaluate(() => {
        location.hash = '#/literature/papers'
      })

    await timed('process', async () => {
      await papersScreen()
      await page.getByRole('button', { name: 'Read PDFs' }).click()
      await waitForJobs('literature.process', 60 * MINUTE)
      const passages = (await feature('test', 'lit.passages')) as { hidden: number }[]
      summary.passages = passages.length
      summary.hiddenPassages = passages.filter((p) => p.hidden).length
      expect(passages.length, 'no paper became passages').toBeGreaterThan(0)
    })

    const hits = await timed('local models', async () => {
      expect(await feature('test', 'ports.embed', { text: TOPIC })).toEqual([384, 384])
      const hits = (await feature('test', 'ports.searchPassages', { text: TOPIC })) as Hit[]
      summary.passageHits = hits.length
      expect(hits.length).toBeGreaterThan(0)
      expect(hits.every((h) => !h.passage.hiddenTextFlag)).toBe(true)
      const found = (await feature('test', 'ports.searchPapers', { text: TOPIC })) as unknown[]
      summary.searchPortPapers = found.length
      expect(found.length).toBeGreaterThan(0)
      return hits
    })

    await timed('screening', async () => {
      // The Screen papers button screens every paper: hundreds of model calls on a real library.
      // The test screens the 20 best ranked, which takes a few calls.
      const ranked = (await feature('test', 'ports.papers')) as { id: string }[]
      const paperIds = ranked.slice(0, 20).map((p) => p.id)
      const queued = await invoke('jobs:enqueue', {
        module: 'literature',
        type: 'literature.screen',
        input: { paperIds },
      })
      if (typeof queued === 'string') throw new Error(`literature.screen did not start: ${queued}`)
      await approve('screened_papers', 'literature.screen', 20 * MINUTE)
      await waitForJobs('literature.screen', 5 * MINUTE)
      // The screening only suggests evidence. The researcher confirms it paper by paper.
      const table = (await feature('literature', 'evidence.list', {})) as {
        papers: { paperId: string; cells: unknown[] }[]
      }
      for (const paper of table.papers.filter((p) => p.cells.length > 0)) {
        await feature('literature', 'evidence.confirm', { paperId: paper.paperId })
      }
      summary.confirmedEvidence = ((await feature('test', 'ports.evidence')) as unknown[]).length
    })

    await timed('writing', async () => {
      const evidence = (await feature('writing', 'claims.evidence')) as { papers: unknown[] }
      expect(evidence.papers.length).toBe(summary.papers)

      if (MODEL_2) {
        // A second provider on the same server, so the claim checker gets two families.
        const settings = (await invoke('settings:get')) as {
          providers: { id: string; kind: Kind; family: string; baseURL?: string }[]
          assignments: { agentId: string; models: { providerId: string; modelId: string }[] }[]
        }
        const first = settings.providers[0]
        if (!first) throw new Error('No provider was saved')
        const second = { ...first, id: `${first.id}-second`, family: `${first.family}:${MODEL_2}` }
        await invoke('settings:set', {
          ...settings,
          providers: [...settings.providers, second],
          assignments: [
            ...settings.assignments.filter((a) => a.agentId !== 'claimChecker'),
            {
              agentId: 'claimChecker',
              models: [
                { providerId: first.id, modelId: MODEL },
                { providerId: second.id, modelId: MODEL_2 },
              ],
            },
          ],
        })
        const stored = await invoke('keys:set', {
          providerId: second.id,
          key: KEY,
          allowWeak: true,
        })
        expect(stored).toMatchObject({ stored: true })
      }

      const passage = hits[0]?.passage
      if (!passage) throw new Error('No passage to cite')
      const quote = passage.text.slice(0, 80).trim()
      const claimId = `clm_${randomUUID()}`
      const text = `The literature states "${quote}".`
      const claim = { id: claimId, text, passageIds: [passage.id], runIds: [] }
      await feature('writing', 'sections.save', {
        title: 'Checkpoint',
        doc: {
          type: 'doc',
          content: [{ type: 'claimBlock', attrs: { ...claim, claimId, status: 'unchecked' } }],
        },
        claims: [claim],
      })
      await runJob(
        page,
        { module: 'writing', type: 'writing.verifyClaim', input: { claimId } },
        10 * MINUTE,
      )
      const sections = (await feature('writing', 'sections.list')) as { id: string }[]
      const detail = (await feature('writing', 'sections.get', {
        sectionId: sections[0]?.id,
      })) as { claims: { id: string; status: string }[] }
      const status = detail.claims.find((c) => c.id === claimId)?.status
      summary.claimStatus = status
      expect(status).not.toBe('unchecked')
      if (!MODEL_2) expect(status).toBe('unsure')
    })

    // The key never reaches a file of the profile or the project, or the page.
    expect(await page.content()).not.toContain(KEY)
    for (const file of ['keys.json', 'settings.json']) {
      expect(fs.readFileSync(path.join(profileDir, file), 'utf8')).not.toContain(KEY)
    }
    for (const file of ['project.sqlite', 'project.sqlite-wal']) {
      const where = path.join(projectDir, file)
      if (fs.existsSync(where)) expect(fs.readFileSync(where).includes(KEY), file).toBe(false)
    }
  } finally {
    summary['total (s)'] = Math.round((Date.now() - started) / 1000)
    const text = JSON.stringify(summary, null, 2)
    console.log(`Real-key checkpoint:\n${text}`)
    await test.info().attach('summary', { body: text, contentType: 'application/json' })
    await app.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
