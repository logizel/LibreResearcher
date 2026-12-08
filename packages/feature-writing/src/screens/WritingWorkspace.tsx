import type {
  Claim,
  JobStatus,
  ManuscriptSection,
  Paper,
  Passage,
  Run,
  SectionId,
  SectionVersion,
} from '@libre/contracts'
import {
  Button,
  featureCall,
  Icon,
  invoke,
  LoadingState,
  PageHeader,
  useFeatureCall,
  useJobs,
} from '@libre/ui'
import type { JSONContent } from '@tiptap/react'
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { passageLabel, runLabel } from '../cite'
import { extractClaimsFromDoc } from '../editor/extensions'
import { SelectionHelp } from '../editor/SelectionHelp'
import { WritingEditor } from '../editor/WritingEditor'
import {
  type ClaimJobState,
  type PersistedCheckResult,
  renderHighlightedClaimText,
  VerificationInspector,
} from './VerificationInspector'
import './writing.css'

interface SectionSummary extends ManuscriptSection {
  gapId: string | null
  createdAt: number
  updatedAt: number
  latestVersion: number
  claimCount: number
}

interface SectionDetail {
  section: ManuscriptSection & { gapId: string | null; createdAt: number; updatedAt: number }
  latestVersion: SectionVersion | null
  versions: SectionVersion[]
  claims: Claim[]
  checkResults: PersistedCheckResult[]
}

const ACTIVE_JOB_STATUSES = new Set<JobStatus>(['queued', 'running', 'waiting_approval'])

interface EvidenceBundle {
  papers: Paper[]
  passages: Passage[]
  runs: Run[]
}

const EMPTY_DOC: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [] }],
}

const asDoc = (raw: unknown): JSONContent =>
  raw && typeof raw === 'object' ? (raw as JSONContent) : EMPTY_DOC

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface SectionDetailPaneProps {
  sectionId: SectionId
  passages: Passage[]
  runs: Run[]
  papers: Paper[]
  latestJobStateByClaimId: ReadonlyMap<string, ClaimJobState>
  onDirtyChange(dirty: boolean): void
  onVerificationSettled(): void
}

function SectionDetailPane({
  sectionId,
  passages,
  runs,
  papers,
  latestJobStateByClaimId,
  onDirtyChange,
  onVerificationSettled,
}: SectionDetailPaneProps) {
  const detailQuery = useFeatureCall<SectionDetail>(
    'writing',
    'sections.get',
    { sectionId },
    { topics: ['sections', 'claims', 'checks'] },
  )

  const [draftTitle, setDraftTitle] = useState('')
  const [draftDoc, setDraftDoc] = useState<JSONContent>(EMPTY_DOC)
  const [docKey, setDocKey] = useState(`${sectionId}:init`)
  const [isDirty, setIsDirty] = useState(false)
  const [viewingVersionNumber, setViewingVersionNumber] = useState<number | null>(null)
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null)
  const [enqueuingIds, setEnqueuingIds] = useState<Set<string>>(() => new Set())
  const enqueuingRef = useRef(new Set<string>())
  const prevJobStatusRef = useRef(new Map<string, JobStatus>())
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)

  useEffect(() => {
    onDirtyChange(isDirty)
  }, [isDirty, onDirtyChange])

  const detail = detailQuery.data

  useEffect(() => {
    if (!detail || isDirty || viewingVersionNumber !== null) return
    const latestNum = detail.latestVersion?.version ?? 0
    const nextDoc = asDoc(detail.latestVersion?.doc)
    setDraftTitle(detail.section.title)
    setDraftDoc(nextDoc)
    setDocKey(`${detail.section.id}:v${latestNum}`)
  }, [detail, isDirty, viewingVersionNumber])

  const passagesById = useMemo(() => new Map(passages.map((p) => [p.id, p])), [passages])
  const runsById = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs])
  const papersById = useMemo(() => new Map(papers.map((p) => [p.id, p])), [papers])

  useEffect(() => {
    const claims = detail?.claims ?? []
    if (claims.length === 0) {
      if (selectedClaimId !== null) setSelectedClaimId(null)
      return
    }
    if (!selectedClaimId || !claims.some((c) => c.id === selectedClaimId)) {
      setSelectedClaimId(claims[0].id)
    }
  }, [detail?.claims, selectedClaimId])

  useEffect(() => {
    const claims = detail?.claims ?? []
    let settled = false
    const nextMap = new Map<string, JobStatus>()
    for (const claim of claims) {
      const next = latestJobStateByClaimId.get(claim.id)?.job.status
      const prev = prevJobStatusRef.current.get(claim.id)
      if (next) nextMap.set(claim.id, next)
      if (prev && ACTIVE_JOB_STATUSES.has(prev) && next && !ACTIVE_JOB_STATUSES.has(next)) {
        settled = true
      }
    }
    prevJobStatusRef.current = nextMap
    if (settled) {
      detailQuery.reload()
      onVerificationSettled()
    }
  }, [detail?.claims, latestJobStateByClaimId, detailQuery.reload, onVerificationSettled])

  const verifyingClaimIds = useMemo(() => {
    const active = new Set(enqueuingIds)
    for (const [claimId, state] of latestJobStateByClaimId) {
      if (ACTIVE_JOB_STATUSES.has(state.job.status)) active.add(claimId)
    }
    return active
  }, [enqueuingIds, latestJobStateByClaimId])

  const jobStatusByClaimId = useMemo(() => {
    const map = new Map<string, JobStatus>()
    for (const [claimId, state] of latestJobStateByClaimId) {
      map.set(claimId, state.job.status)
    }
    return map
  }, [latestJobStateByClaimId])

  const handleVerifyClaim = async (claimId: string) => {
    if (enqueuingRef.current.has(claimId)) return
    const existingStatus = latestJobStateByClaimId.get(claimId)?.job.status
    if (existingStatus && ACTIVE_JOB_STATUSES.has(existingStatus)) return

    setSelectedClaimId(claimId)
    setVerifyError(null)
    enqueuingRef.current.add(claimId)
    setEnqueuingIds(new Set(enqueuingRef.current))
    try {
      await invoke('jobs:enqueue', {
        module: 'writing',
        type: 'writing.verifyClaim',
        input: { claimId },
      })
    } catch (e) {
      setVerifyError(messageOf(e))
    } finally {
      enqueuingRef.current.delete(claimId)
      setEnqueuingIds(new Set(enqueuingRef.current))
    }
  }

  const viewedVersion =
    viewingVersionNumber === null
      ? null
      : (detail?.versions.find((v) => v.version === viewingVersionNumber) ?? null)

  const isPreviewingHistory =
    viewedVersion !== null && viewedVersion.version !== detail?.latestVersion?.version

  const activeDocKey = isPreviewingHistory
    ? `${sectionId}:preview:v${viewedVersion.version}`
    : docKey
  const activeDoc = isPreviewingHistory ? asDoc(viewedVersion.doc) : draftDoc

  const handleSave = async () => {
    const trimmedTitle = draftTitle.trim()
    if (!trimmedTitle) {
      setSaveError('Section title is required.')
      return
    }
    setSaving(true)
    setSaveError(null)
    setSaveNotice(null)
    try {
      const claims = extractClaimsFromDoc(draftDoc)
      const saved = await featureCall<{
        sectionId: SectionId
        version: number
        changedClaimIds?: string[]
      }>('writing', 'sections.save', {
        sectionId,
        title: trimmedTitle,
        doc: draftDoc,
        claims,
      })
      // The checks run again on every claim the researcher added or edited.
      for (const claimId of saved.changedClaimIds ?? []) void handleVerifyClaim(claimId)
      setIsDirty(false)
      setViewingVersionNumber(null)
      setDocKey(`${sectionId}:v${saved.version}`)
      setSaveNotice(`Saved version v${saved.version}.`)
      detailQuery.reload()
    } catch (e) {
      setSaveError(messageOf(e))
    } finally {
      setSaving(false)
    }
  }

  const handleRestoreVersion = async (version: SectionVersion) => {
    if (!detail) return
    setSaving(true)
    setSaveError(null)
    setSaveNotice(null)
    try {
      const restoredDoc = asDoc(version.doc)
      const claims = extractClaimsFromDoc(restoredDoc)
      const saved = await featureCall<{ sectionId: SectionId; version: number }>(
        'writing',
        'sections.save',
        {
          sectionId,
          title: detail.section.title,
          doc: restoredDoc,
          claims,
        },
      )
      setDraftTitle(detail.section.title)
      setDraftDoc(restoredDoc)
      setIsDirty(false)
      setViewingVersionNumber(null)
      setDocKey(`${sectionId}:v${saved.version}`)
      setSaveNotice(`Restored v${version.version} as v${saved.version}.`)
      detailQuery.reload()
    } catch (e) {
      setSaveError(messageOf(e))
    } finally {
      setSaving(false)
    }
  }

  if (detailQuery.error && !detail) {
    return (
      <div className="wr-panel">
        <p className="wr-error" role="alert">
          {detailQuery.error}
        </p>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="wr-panel">
        <LoadingState label="Loading section" timer={false} />
      </div>
    )
  }

  const latestVersionNum = detail.latestVersion?.version ?? 0

  return (
    <div className="wr-main">
      <section className="wr-panel">
        <div className="wr-editor-header">
          <div className="wr-editor-header__title">
            <input
              aria-label="Section title"
              className="wr-input wr-title-input"
              value={draftTitle}
              disabled={isPreviewingHistory || saving}
              onChange={(e) => {
                setDraftTitle(e.target.value)
                setIsDirty(true)
                setSaveNotice(null)
              }}
            />
            <span className="wr-status-badge">v{latestVersionNum}</span>
            {isDirty && <span className="wr-muted">Unsaved changes</span>}
          </div>
          <Button
            variant="primary"
            disabled={saving || isPreviewingHistory || !isDirty}
            onClick={handleSave}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>

        {detailQuery.error && (
          <p className="wr-error" role="alert">
            {detailQuery.error}
          </p>
        )}
        {saveError && (
          <p className="wr-error" role="alert">
            {saveError}
          </p>
        )}
        {saveNotice && (
          <p className="wr-muted" role="status">
            {saveNotice}
          </p>
        )}

        {isPreviewingHistory && viewedVersion && (
          <div className="wr-banner wr-banner--warn" role="status">
            <span>
              Viewing historical version v{viewedVersion.version} (read-only). Restoring creates a
              new version.
            </span>
            <div className="wr-workspace__actions">
              <Button
                variant="primary"
                disabled={saving}
                onClick={() => void handleRestoreVersion(viewedVersion)}
              >
                Restore as new version
              </Button>
              <Button onClick={() => setViewingVersionNumber(null)}>Back to latest</Button>
            </div>
          </div>
        )}

        {verifyError && (
          <p className="wr-error" role="alert">
            {verifyError}
          </p>
        )}

        <SelectionHelp>
          <WritingEditor
            docKey={activeDocKey}
            initialDoc={activeDoc}
            editable={!isPreviewingHistory}
            claims={detail.claims}
            passages={passages}
            runs={runs}
            papers={papers}
            selectedClaimId={selectedClaimId}
            verifyingClaimIds={verifyingClaimIds}
            jobStatusByClaimId={jobStatusByClaimId}
            onSelectClaim={setSelectedClaimId}
            onVerifyClaim={(claimId) => void handleVerifyClaim(claimId)}
            onDocChange={(nextDoc) => {
              setDraftDoc(nextDoc)
              setIsDirty(true)
              setSaveNotice(null)
            }}
          />
        </SelectionHelp>
      </section>

      <VerificationInspector
        claim={detail.claims.find((c) => c.id === selectedClaimId) ?? null}
        checkResults={detail.checkResults}
        jobState={selectedClaimId ? latestJobStateByClaimId.get(selectedClaimId) : undefined}
      />

      <div className="wr-subpanels">
        <section className="wr-panel" aria-label="Claims">
          <h3>Claims ({detail.claims.length})</h3>
          {detail.claims.length === 0 ? (
            <p className="wr-muted">No claims in this section yet.</p>
          ) : (
            <ul className="wr-claim-list">
              {detail.claims.map((claim) => {
                const jobState = latestJobStateByClaimId.get(claim.id)
                const isVerifying = verifyingClaimIds.has(claim.id)
                const isSelected = selectedClaimId === claim.id
                return (
                  <li
                    key={claim.id}
                    className={`wr-claim-card${isSelected ? ' wr-claim-card--selected' : ''}`}
                  >
                    <div className="wr-claim-block__header">
                      <span className="wr-muted">{claim.id}</span>
                      <div className="wr-workspace__actions">
                        {jobState && (
                          <span className={`wr-job-badge wr-job-badge--${jobState.job.status}`}>
                            {jobState.job.status}
                          </span>
                        )}
                        <span className={`wr-status-badge wr-status-badge--${claim.status}`}>
                          {claim.status}
                        </span>
                      </div>
                    </div>
                    <p className="wr-claim-block__text">{renderHighlightedClaimText(claim.text)}</p>
                    {jobState?.latestProgress && (
                      <p className="wr-muted">{jobState.latestProgress}</p>
                    )}
                    <div className="wr-claim-block__refs">
                      {claim.passageIds.map((pid) => {
                        const passage = passagesById.get(pid)
                        return (
                          <span key={pid} className="wr-ref-chip" title={passage?.text}>
                            {passage ? passageLabel(passage, papersById.get(passage.paperId)) : pid}
                          </span>
                        )
                      })}
                      {claim.runIds.map((rid) => {
                        const run = runsById.get(rid)
                        return (
                          <span key={rid} className="wr-ref-chip wr-ref-chip--run" title={rid}>
                            {run ? runLabel(run, runs) : rid}
                          </span>
                        )
                      })}
                    </div>
                    <div className="wr-workspace__actions">
                      <Button onClick={() => setSelectedClaimId(claim.id)}>Inspect</Button>
                      <Button
                        aria-label={`Verify claim ${claim.id}`}
                        disabled={isVerifying || isPreviewingHistory}
                        onClick={() => void handleVerifyClaim(claim.id)}
                      >
                        {isVerifying ? 'Verifying…' : 'Verify'}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className="wr-panel" aria-label="Version history">
          <h3>Version history ({detail.versions.length})</h3>
          {detail.versions.length === 0 ? (
            <p className="wr-muted">No saved versions yet.</p>
          ) : (
            <ul className="wr-version-list">
              {detail.versions.map((v) => {
                const isLatest = v.version === latestVersionNum
                const isViewing = isPreviewingHistory && viewedVersion?.version === v.version
                return (
                  <li key={v.version} className="wr-version-row">
                    <div>
                      <strong>v{v.version}</strong>{' '}
                      {isLatest && <span className="wr-muted">(current)</span>}
                      <div className="wr-muted">{new Date(v.createdAt).toLocaleString()}</div>
                    </div>
                    <div className="wr-workspace__actions">
                      {!isLatest && !isViewing && (
                        <Button onClick={() => setViewingVersionNumber(v.version)}>View</Button>
                      )}
                      {isViewing && (
                        <Button onClick={() => setViewingVersionNumber(null)}>Close preview</Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

export function WritingWorkspace({
  description,
  actions,
  summary,
}: {
  /** A line under the title, such as the chosen gap. */
  description?: ReactNode
  /** More buttons beside "Load sample section", such as "Draft with AI". */
  actions?: ReactNode
  /** Shown between the header and the editor, such as word and claim counts. */
  summary?: ReactNode
} = {}) {
  const sectionsQuery = useFeatureCall<SectionSummary[]>('writing', 'sections.list', undefined, {
    topics: ['sections', 'claims'],
  })
  const evidenceQuery = useFeatureCall<EvidenceBundle>('writing', 'claims.evidence')
  const jobs = useJobs()
  const [progressByJobId, setProgressByJobId] = useState<Record<string, string>>({})

  useEffect(() => {
    const offProgress = window.libre.on('jobs:progress', ({ jobId, message }) => {
      setProgressByJobId((prev) => ({ ...prev, [jobId]: message }))
    })
    const offProject = window.libre.on('project:changed', () => {
      setProgressByJobId({})
    })
    return () => {
      offProgress()
      offProject()
    }
  }, [])

  const latestJobStateByClaimId = useMemo(() => {
    const map = new Map<string, ClaimJobState>()
    for (const job of jobs) {
      if (job.module !== 'writing' || job.type !== 'writing.verifyClaim') continue
      const claimId = (job.input as { claimId?: unknown } | null)?.claimId
      if (typeof claimId === 'string' && claimId.length > 0) {
        map.set(claimId, { job, latestProgress: progressByJobId[job.id] })
      }
    }
    return map
  }, [jobs, progressByJobId])

  const [selectedSectionId, setSelectedSectionId] = useState<SectionId | null>(null)
  const [activeDirty, setActiveDirty] = useState(false)
  const [pendingSwitchId, setPendingSwitchId] = useState<SectionId | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const sections = sectionsQuery.data ?? []

  useEffect(() => {
    if (sections.length === 0) {
      if (selectedSectionId !== null) setSelectedSectionId(null)
      return
    }
    if (!selectedSectionId || !sections.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(sections[0].id)
      setPendingSwitchId(null)
      setActiveDirty(false)
    }
  }, [sections, selectedSectionId])

  const requestSelectSection = (id: SectionId) => {
    if (id === selectedSectionId) return
    if (activeDirty) {
      setPendingSwitchId(id)
      return
    }
    setPendingSwitchId(null)
    setSelectedSectionId(id)
  }

  const handleLoadSample = async () => {
    setBusyAction(true)
    setActionError(null)
    try {
      const res = await featureCall<{ sectionId: SectionId; seeded: boolean }>(
        'writing',
        'sections.seedDemo',
      )
      setPendingSwitchId(null)
      setActiveDirty(false)
      setSelectedSectionId(res.sectionId)
      sectionsQuery.reload()
    } catch (e) {
      setActionError(messageOf(e))
    } finally {
      setBusyAction(false)
    }
  }

  const handleCreateSection = async (e: FormEvent) => {
    e.preventDefault()
    const title = newTitle.trim()
    if (!title) return
    setBusyAction(true)
    setActionError(null)
    try {
      const saved = await featureCall<{ sectionId: SectionId; version: number }>(
        'writing',
        'sections.save',
        {
          title,
          doc: EMPTY_DOC,
          claims: [],
        },
      )
      setNewTitle('')
      setPendingSwitchId(null)
      setActiveDirty(false)
      setSelectedSectionId(saved.sectionId)
      sectionsQuery.reload()
    } catch (err) {
      setActionError(messageOf(err))
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <section className="wr-workspace">
      <PageHeader
        eyebrow="Manuscript"
        title="Writing"
        description={
          description ??
          'Write the paper section by section. Every claim links to the passage or run behind it.'
        }
        actions={
          <>
            <Button
              variant="ghost-muted"
              disabled={busyAction}
              onClick={() => void handleLoadSample()}
            >
              <Icon.FileText aria-hidden />
              {busyAction ? 'Loading…' : 'Load sample section'}
            </Button>
            {actions}
          </>
        }
      />
      {summary}

      {actionError && (
        <p className="wr-error" role="alert">
          {actionError}
        </p>
      )}
      {sectionsQuery.error && (
        <p className="wr-error" role="alert">
          {sectionsQuery.error}
        </p>
      )}

      {pendingSwitchId && (
        <div className="wr-banner wr-banner--warn" role="alert">
          <span>You have unsaved changes in the current section. Discard them and switch?</span>
          <div className="wr-workspace__actions">
            <Button
              variant="danger"
              onClick={() => {
                const target = pendingSwitchId
                setPendingSwitchId(null)
                setActiveDirty(false)
                setSelectedSectionId(target)
              }}
            >
              Discard & switch
            </Button>
            <Button onClick={() => setPendingSwitchId(null)}>Stay</Button>
          </div>
        </div>
      )}

      <div className="wr-workspace__grid">
        <aside className="wr-sidebar" aria-label="Sections">
          <h2>Sections</h2>
          <form className="wr-new-section-form" onSubmit={(e) => void handleCreateSection(e)}>
            <input
              aria-label="New section title"
              className="wr-input"
              placeholder="New section…"
              value={newTitle}
              disabled={busyAction}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <Button type="submit" disabled={busyAction || !newTitle.trim()}>
              Add
            </Button>
          </form>

          {sectionsQuery.loading && sections.length === 0 ? (
            <LoadingState label="Loading sections" timer={false} />
          ) : sections.length === 0 ? (
            <p className="wr-muted">No sections yet. Add one or load the sample section.</p>
          ) : (
            <ul className="wr-section-list">
              {sections.map((section) => (
                <li key={section.id}>
                  <button
                    type="button"
                    className={`wr-section-item${
                      section.id === selectedSectionId ? ' wr-section-item--active' : ''
                    }`}
                    onClick={() => requestSelectSection(section.id)}
                  >
                    <span>{section.title}</span>
                    <span className="wr-section-item__meta">
                      v{section.latestVersion} · {section.claimCount}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div>
          {selectedSectionId ? (
            <SectionDetailPane
              key={selectedSectionId}
              sectionId={selectedSectionId}
              passages={evidenceQuery.data?.passages ?? []}
              runs={evidenceQuery.data?.runs ?? []}
              papers={evidenceQuery.data?.papers ?? []}
              latestJobStateByClaimId={latestJobStateByClaimId}
              onDirtyChange={setActiveDirty}
              onVerificationSettled={sectionsQuery.reload}
            />
          ) : (
            <div className="wr-panel">
              <p className="wr-muted">Select or create a section to start writing.</p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
