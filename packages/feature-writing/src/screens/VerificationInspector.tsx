import type { CheckResult, Claim, ClaimCheckerOutput, Job } from '@libre/contracts'
import type { ReactNode } from 'react'
import { Link, useInRouterContext } from 'react-router'

export interface PersistedCheckResult {
  id: string
  claimId: string | null
  sectionId: string | null
  check: CheckResult['check']
  ok: boolean
  detail: string
  verdicts: ClaimCheckerOutput['verdicts'] | null
  checkedAt: number
}

export interface ClaimJobState {
  job: Job
  latestProgress?: string
}

export const VERIFY_VALUE_TOKEN = '[VALUE: verify]'

export const CLAIM_STATUS_HELP: Record<Claim['status'], string> = {
  unchecked:
    'Not verified yet. Run Verify to check citations, exact quotes, numbers, and two-model support.',
  supported:
    'Supported: deterministic checks passed and two distinct model families agreed the cited passages support this claim.',
  unsure:
    'Unsure: two independent model families could not confirm support. Change the claim or its source, or read the source yourself and accept the claim with a reason on the Submission screen.',
  failed:
    'Failed: at least one citation, quotation, numerical traceability, or two-model check failed.',
}

const CHECK_LABELS: Record<CheckResult['check'], string> = {
  claim: 'Citation & AI claim check',
  quote: 'Exact quotation match',
  numbers: 'Numerical traceability',
  doi: 'DOI check',
  similarity: 'Similarity check',
  venue: 'Venue rules check',
}

const SETTINGS_DETAIL_RE =
  /not ready in Settings|requires 2 configured models|Fake model provider|Failed to load claimChecker models/i

export function isSettingsMissingDetail(detail: string | null | undefined): boolean {
  return Boolean(detail && SETTINGS_DETAIL_RE.test(detail))
}

/**
 * Splits text around literal `[VALUE: verify]` markers so unverified placeholders are highlighted
 * without modifying or inventing numeric values.
 */
export function renderHighlightedClaimText(text: string): ReactNode {
  if (!text.includes(VERIFY_VALUE_TOKEN)) return text
  const nodes: ReactNode[] = []
  let cursor = 0
  for (
    let pos = text.indexOf(VERIFY_VALUE_TOKEN);
    pos !== -1;
    pos = text.indexOf(VERIFY_VALUE_TOKEN, cursor)
  ) {
    if (pos > cursor) {
      nodes.push(<span key={`text-${cursor}`}>{text.slice(cursor, pos)}</span>)
    }
    nodes.push(
      <mark key={`verify-${pos}`} className="wr-verify-value">
        {VERIFY_VALUE_TOKEN}
      </mark>,
    )
    cursor = pos + VERIFY_VALUE_TOKEN.length
  }
  if (cursor < text.length) {
    nodes.push(<span key={`text-${cursor}`}>{text.slice(cursor)}</span>)
  }
  return nodes
}

export function VerificationInspector({
  claim,
  checkResults,
  jobState,
}: {
  claim: Claim | null
  checkResults: PersistedCheckResult[]
  jobState?: ClaimJobState
}) {
  const inRouter = useInRouterContext()

  if (!claim) {
    return (
      <section className="wr-panel" aria-label="Verification inspector">
        <h3>Verification inspector</h3>
        <p className="wr-muted">Select a claim to inspect its verification results.</p>
      </section>
    )
  }

  const claimResults = checkResults.filter((r) => r.claimId === claim.id)
  const claimCheck = claimResults.find((r) => r.check === 'claim')
  const numbersCheck = claimResults.find((r) => r.check === 'numbers')
  const hasVerifyMarker = claim.text.includes(VERIFY_VALUE_TOKEN)
  const needsValueVerification = hasVerifyMarker || (numbersCheck !== undefined && !numbersCheck.ok)
  const needsSettings =
    isSettingsMissingDetail(claimCheck?.detail) || isSettingsMissingDetail(jobState?.job.error)

  return (
    <section className="wr-panel" aria-label="Verification inspector">
      <div className="wr-claim-block__header">
        <h3>Verification inspector</h3>
        <span className={`wr-status-badge wr-status-badge--${claim.status}`}>{claim.status}</span>
      </div>

      <p className="wr-claim-block__text">{renderHighlightedClaimText(claim.text)}</p>
      <p className="wr-muted">{CLAIM_STATUS_HELP[claim.status]}</p>

      {jobState && (
        <section className="wr-inspector-box" aria-label="Verification job status">
          <div className="wr-claim-block__header">
            <strong>Verification job</strong>
            <span className={`wr-job-badge wr-job-badge--${jobState.job.status}`}>
              {jobState.job.status}
            </span>
          </div>
          {jobState.latestProgress && <p className="wr-muted">{jobState.latestProgress}</p>}
          {jobState.job.error && (
            <p className="wr-error" role="alert">
              {jobState.job.error}
            </p>
          )}
        </section>
      )}

      {needsValueVerification && (
        <div className="wr-banner wr-banner--warn" role="note">
          <span>
            <strong>{VERIFY_VALUE_TOKEN}:</strong> One or more numeric values could not be traced to
            a cited passage or experiment run and require source verification.
          </span>
        </div>
      )}

      {needsSettings && (
        <div className="wr-banner wr-banner--warn" role="note">
          <span>
            Two distinct model families must be configured for independent claim checking.
          </span>
          {inRouter ? (
            <Link className="wr-ref-chip wr-ref-chip--link" to="/settings">
              Open Settings
            </Link>
          ) : (
            <span className="wr-muted">Open Settings (/settings)</span>
          )}
        </div>
      )}

      {claimResults.length === 0 ? (
        <p className="wr-muted">No persisted check results for this claim yet.</p>
      ) : (
        <ul className="wr-check-list">
          {claimResults.map((result) => (
            <li key={result.id} className="wr-check-card">
              <div className="wr-claim-block__header">
                <strong>{CHECK_LABELS[result.check]}</strong>
                <span
                  className={`wr-status-badge wr-status-badge--${result.ok ? 'supported' : 'failed'}`}
                >
                  {result.ok ? 'passed' : 'failed'}
                </span>
              </div>
              <p className="wr-claim-block__text">{result.detail}</p>
              <span className="wr-muted">
                Checked {new Date(result.checkedAt).toLocaleString()}
              </span>
              {result.verdicts && result.verdicts.length > 0 && (
                <ul className="wr-verdict-list" aria-label="AI verdicts">
                  {result.verdicts.map((v) => (
                    <li
                      key={`${v.model.providerId}:${v.model.modelId}:${v.rationale}`}
                      className="wr-verdict-row"
                    >
                      <div className="wr-claim-block__header">
                        <span className="wr-ref-chip">
                          {v.model.providerId}/{v.model.modelId}
                        </span>
                        <span
                          className={`wr-status-badge wr-status-badge--${
                            v.supports ? 'supported' : 'failed'
                          }`}
                        >
                          {v.supports ? 'supports' : 'rejects'}
                        </span>
                      </div>
                      <p className="wr-muted">{v.rationale}</p>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
