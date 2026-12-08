import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  featureCall,
  Input,
  invoke,
  Label,
  LoadingState,
  PageHeader,
  Select,
  Tabs,
  Textarea,
  useApprovals,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import { useEffect, useState } from 'react'
import { CITATION_STYLES, type CitationStyle, VENUE_PRESETS, type VenueProfile } from '../venues'
import { lastFailed } from './lastFailed'
import { WritingTabs } from './WritingTabs'
import './writing.css'

interface FinalCheck {
  check: 'claim' | 'doi' | 'similarity' | 'venue'
  ok: boolean
  detail: string
  items: string[]
}

interface FinalChecksRow {
  id: string
  ok: boolean
  results: FinalCheck[]
  createdAt: number
  stale: boolean
}

interface ExportRow {
  id: string
  format: 'docx' | 'latex' | 'pdf'
  folder: string
  files: string[]
  createdAt: number
}

const CHECK_LABEL = {
  claim: 'Claims supported',
  doi: 'DOIs real and matching',
  similarity: 'No copied text',
  venue: 'Venue rules',
} as const

const FORMAT_LABEL = { docx: 'Word (.docx)', latex: 'LaTeX (.tex + .bib)', pdf: 'PDF' } as const
const ACTIVE = new Set(['queued', 'running'])

function useAct() {
  const [error, setError] = useState<string | null>(null)
  const act = async (fn: () => Promise<unknown>) => {
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return { error, act }
}

const enqueue = (type: string, input: unknown) =>
  invoke('jobs:enqueue', { module: 'writing', type, input })

function VenueForm() {
  const { data, error } = useFeatureCall<{ profile: VenueProfile; saved: boolean }>(
    'writing',
    'venue.get',
    undefined,
    { topics: ['venue'] },
  )
  const [form, setForm] = useState<VenueProfile | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { error: saveError, act } = useAct()
  useEffect(() => {
    if (data && !form) setForm(data.profile)
  }, [data, form])
  if (error) return <Alert variant="error">{error}</Alert>
  if (!form) return <LoadingState label="Loading the submission checks" timer={false} />

  const set = <K extends keyof VenueProfile>(k: K, v: VenueProfile[K]) => {
    setNotice(null)
    setForm({ ...form, [k]: v })
  }
  const lines = (v: string) =>
    v
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  const limit = (v: string) => (v.trim() === '' ? null : Math.max(1, Math.round(Number(v)) || 1))

  return (
    <form
      className="flex max-w-2xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void act(async () => {
          await featureCall('writing', 'venue.save', form)
          setNotice('Saved.')
        })
      }}
    >
      {!data?.saved && (
        <Alert variant="info">
          These rules come from a preset that matches your venue. Venues change their rules every
          year: check them against the call for papers, then save.
        </Alert>
      )}
      <Label>
        Start from a preset
        <Select
          value=""
          onChange={(e) => {
            const preset = VENUE_PRESETS[e.target.value]
            if (preset) setForm({ ...preset })
          }}
        >
          <option value="">Choose…</option>
          {Object.entries(VENUE_PRESETS).map(([k, p]) => (
            <option key={k} value={k}>
              {p.name}
            </option>
          ))}
        </Select>
      </Label>
      <Label>
        Venue name
        <Input value={form.name} onChange={(e) => set('name', e.target.value)} />
      </Label>
      <div className="grid grid-cols-2 gap-3">
        <Label>
          Citation style
          <Select
            value={form.citationStyle}
            onChange={(e) => set('citationStyle', e.target.value as CitationStyle)}
          >
            {Object.entries(CITATION_STYLES).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Label>
        <Label>
          LaTeX document class
          <Input value={form.latexClass} onChange={(e) => set('latexClass', e.target.value)} />
        </Label>
        <Label>
          Page limit (empty for none)
          <Input
            inputMode="numeric"
            value={form.pageLimit ?? ''}
            onChange={(e) => set('pageLimit', limit(e.target.value))}
          />
        </Label>
        <Label>
          Word limit (empty for none)
          <Input
            inputMode="numeric"
            value={form.wordLimit ?? ''}
            onChange={(e) => set('wordLimit', limit(e.target.value))}
          />
        </Label>
        <Label>
          Words per page of the template
          <Input
            inputMode="numeric"
            value={form.wordsPerPage}
            onChange={(e) => set('wordsPerPage', limit(e.target.value) ?? 600)}
          />
        </Label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.doubleBlind}
          onChange={(e) => set('doubleBlind', e.target.checked)}
        />
        Double-blind review (no author names)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.aiStatementRequired}
          onChange={(e) => set('aiStatementRequired', e.target.checked)}
        />
        The venue asks for an AI-use statement
      </label>
      <Label>
        Required sections, one per line
        <Textarea
          rows={6}
          value={form.requiredSections.join('\n')}
          onChange={(e) => set('requiredSections', lines(e.target.value))}
        />
      </Label>
      <Label>
        Review criteria, one per line
        <Textarea
          rows={5}
          value={form.reviewCriteria.join('\n')}
          onChange={(e) => set('reviewCriteria', lines(e.target.value))}
        />
      </Label>
      {saveError && <Alert variant="error">{saveError}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}
      <div>
        <Button type="submit" variant="primary">
          Save venue rules
        </Button>
      </div>
    </form>
  )
}

function FinalChecksPanel() {
  const { data, error } = useFeatureCall<FinalChecksRow | null>(
    'writing',
    'finalChecks.latest',
    undefined,
    { topics: ['finalChecks', 'sections', 'claims'] },
  )
  const jobs = useJobs()
  const running = jobs.some((j) => j.type === 'writing.finalChecks' && ACTIVE.has(j.status))
  const failed = lastFailed(jobs, 'writing.finalChecks')
  const { error: actError, act } = useAct()

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Before export, every claim must be supported, every cited DOI must lead to the same paper,
        no sentence may copy a collected paper, and the venue&apos;s rules must be met. Running the
        checks also writes the search methodology and the AI-use statement from the project&apos;s
        records. The AI-use statement is not part of the exported paper: copy it from the editor
        into the venue&apos;s submission form if the venue asks for one.
      </p>
      <div>
        <Button
          variant="primary"
          disabled={running}
          onClick={() => act(() => enqueue('writing.finalChecks', {}))}
        >
          {running ? 'Checking…' : 'Run the final checks'}
        </Button>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
      {actError && <Alert variant="error">{actError}</Alert>}
      {failed?.error && !running && (
        <Alert variant="error">The last check run failed: {failed.error}</Alert>
      )}
      {!data ? (
        <EmptyState title={running ? 'Checking the paper' : 'Not checked yet'}>
          {running
            ? 'The results show here when every check is done.'
            : 'Run the final checks when the draft is done.'}
        </EmptyState>
      ) : (
        <>
          {data.stale && (
            <Alert variant="warning">
              The manuscript changed after these checks. Run them again.
            </Alert>
          )}
          <ul className="flex flex-col gap-2" aria-label="Final checks">
            {data.results.map((r) => (
              <li key={r.check}>
                <Card>
                  <div className="flex flex-col gap-1">
                    <div className={`wr-check-row ${r.ok ? '' : 'wr-check-row--fail'}`}>
                      <Badge variant={r.ok ? 'success' : 'danger'}>
                        {r.ok ? 'Passed' : 'Failed'}
                      </Badge>
                      <strong>{CHECK_LABEL[r.check]}</strong>
                    </div>
                    <p className="text-sm">{r.detail}</p>
                    {r.items.length > 0 && (
                      <ul className="ml-4 list-disc text-xs text-muted-foreground">
                        {r.items.slice(0, 50).map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                        {r.items.length > 50 && <li>and {r.items.length - 50} more</li>}
                      </ul>
                    )}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function saveBytes(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart]))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function ExportPanel() {
  const checks = useFeatureCall<FinalChecksRow | null>('writing', 'finalChecks.latest', undefined, {
    topics: ['finalChecks', 'sections', 'claims'],
  })
  const exports = useFeatureCall<ExportRow[]>('writing', 'exports.list', undefined, {
    topics: ['exports'],
  })
  const jobs = useJobs()
  const approvals = useApprovals()
  const pending = approvals.find((a) => a.status === 'pending' && a.kind === 'submission')
  const payload = pending?.payload as { statement?: string; title?: string } | undefined
  const running = jobs.some((j) => j.type === 'writing.export' && ACTIVE.has(j.status))
  const failed = lastFailed(jobs, 'writing.export')
  const [formats, setFormats] = useState<Set<'docx' | 'latex' | 'pdf'>>(new Set(['docx', 'pdf']))
  const [agreed, setAgreed] = useState(false)
  const { error, act } = useAct()
  const ready = checks.data?.ok === true && !checks.data.stale

  return (
    <div className="flex flex-col gap-3">
      {!ready && (
        <Alert variant="info">
          Export opens when the newest final checks pass and the text has not changed since.
        </Alert>
      )}
      <fieldset className="flex flex-wrap gap-4" disabled={!ready || running || Boolean(pending)}>
        {(Object.keys(FORMAT_LABEL) as (keyof typeof FORMAT_LABEL)[]).map((f) => (
          <label key={f} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={formats.has(f)}
              onChange={() =>
                setFormats((prev) => {
                  const next = new Set(prev)
                  if (next.has(f)) next.delete(f)
                  else next.add(f)
                  return next
                })
              }
            />
            {FORMAT_LABEL[f]}
          </label>
        ))}
      </fieldset>
      <div>
        <Button
          variant="primary"
          disabled={!ready || running || Boolean(pending) || formats.size === 0}
          onClick={() => act(() => enqueue('writing.export', { formats: [...formats] }))}
        >
          {running ? 'Exporting…' : 'Export'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The first export downloads Pandoc (about 40 MB) and, for PDF, Typst (about 20 MB). Both are
        checked against pinned checksums.
      </p>

      {pending && (
        <Card className="border-primary">
          <div className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">{payload?.title ?? 'Sign off the submission'}</h2>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
              />
              <span>{payload?.statement}</span>
            </label>
            <div className="flex gap-2">
              <Button
                variant="primary"
                disabled={!agreed}
                onClick={() =>
                  act(() => invoke('approvals:respond', { id: pending.id, decision: 'approved' }))
                }
              >
                Sign off and export
              </Button>
              <Button
                onClick={() =>
                  act(() =>
                    invoke('approvals:respond', {
                      id: pending.id,
                      decision: 'rejected',
                      reason: 'Not now',
                    }),
                  )
                }
              >
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}

      {error && <Alert variant="error">{error}</Alert>}
      {failed?.error && !running && (
        <Alert variant="error">The last export failed: {failed.error}</Alert>
      )}

      {(exports.data ?? []).length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Exports">
          {(exports.data ?? []).map((x) => (
            <li key={x.id}>
              <Card>
                <div className="flex flex-col gap-1 text-sm">
                  <div className="flex items-center gap-2">
                    <strong>{FORMAT_LABEL[x.format]}</strong>
                    <span className="text-xs text-muted-foreground">
                      {new Date(x.createdAt).toLocaleString()} · {x.folder}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {x.files.map((file) => (
                      <Button
                        key={file}
                        size="sm"
                        onClick={() =>
                          act(async () => {
                            const r = (await featureCall('writing', 'exports.file', {
                              exportId: x.id,
                              file,
                            })) as { name: string; bytes: Uint8Array }
                            saveBytes(r.name, r.bytes)
                          })
                        }
                      >
                        {file}
                      </Button>
                    ))}
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ZoteroPanel() {
  const jobs = useJobs()
  const running = jobs.some((j) => j.type === 'writing.zotero' && ACTIVE.has(j.status))
  const last = [...jobs]
    .reverse()
    .find((j) => j.type === 'writing.zotero' && (j.status === 'failed' || j.status === 'succeeded'))
  const { error, act } = useAct()
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Sync with your Zotero library, using the Zotero API key from Settings. Push adds the papers
        you cite (or every included paper) to Zotero, skipping those already there. Pull imports
        your library into this project, and the literature area processes the PDFs it can find.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={running}
          onClick={() =>
            act(() => enqueue('writing.zotero', { direction: 'push', which: 'cited' }))
          }
        >
          Push cited papers
        </Button>
        <Button
          disabled={running}
          onClick={() =>
            act(() => enqueue('writing.zotero', { direction: 'push', which: 'included' }))
          }
        >
          Push all included papers
        </Button>
        <Button
          disabled={running}
          onClick={() => act(() => enqueue('writing.zotero', { direction: 'pull' }))}
        >
          Import my Zotero library
        </Button>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
      {last?.status === 'failed' && last.error && !running && (
        <Alert variant="error">The last Zotero sync failed: {last.error}</Alert>
      )}
    </div>
  )
}

const TABS = [
  { id: 'checks', label: 'Final checks' },
  { id: 'export', label: 'Export' },
  { id: 'venue', label: 'Venue rules' },
  { id: 'zotero', label: 'Zotero' },
]

/** Everything between the finished draft and the files to submit. */
export function Submission() {
  const [tab, setTab] = useState('checks')
  return (
    <section className="wr-submission flex flex-col gap-4">
      <WritingTabs />
      <PageHeader
        eyebrow="Manuscript"
        title="Submission"
        description="Final checks, the venue's rules, export to Word, LaTeX and PDF, and Zotero."
      />
      <Tabs items={TABS} activeId={tab} onChange={setTab} />
      {tab === 'checks' && <FinalChecksPanel />}
      {tab === 'export' && <ExportPanel />}
      {tab === 'venue' && <VenueForm />}
      {tab === 'zotero' && <ZoteroPanel />}
    </section>
  )
}
