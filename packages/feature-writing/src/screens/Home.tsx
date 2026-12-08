import type { Gap } from '@libre/contracts'
import { Alert, Button, Icon, invoke, StatTile, useFeatureCall, useJobs } from '@libre/ui'
import { useState } from 'react'
import { lastFailed } from './lastFailed'
import { WritingTabs } from './WritingTabs'
import { WritingWorkspace } from './WritingWorkspace'

interface ManuscriptStatus {
  gap: Gap | null
  venue: { name: string }
  words: number
  claims: number
  claimsByStatus: { supported: number; unsure: number; failed: number; unchecked: number }
}

const ACTIVE = new Set(['queued', 'running'])

/** The writing area: the drafting agent's button above the editor. */
export function Home() {
  const { data } = useFeatureCall<ManuscriptStatus>('writing', 'manuscript.status', undefined, {
    topics: ['sections', 'claims', 'venue'],
  })
  const jobs = useJobs()
  const drafting = jobs.some((j) => j.type === 'writing.draft' && ACTIVE.has(j.status))
  // Only the newest draft's failure: an older one is out of date once a later draft ran.
  const failed = lastFailed(jobs, 'writing.draft')
  const [error, setError] = useState<string | null>(null)
  const gap = data?.gap

  const draft = async () => {
    setError(null)
    if (!gap) return
    try {
      await invoke('jobs:enqueue', {
        module: 'writing',
        type: 'writing.draft',
        input: { gapId: gap.id },
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="wr-home flex flex-col gap-4">
      <WritingTabs />
      <WritingWorkspace
        description={
          data
            ? gap
              ? `Gap: ${gap.description.length > 160 ? `${gap.description.slice(0, 160)}…` : gap.description}`
              : 'No gap chosen yet. Choose one on the Ideas screen to draft with AI.'
            : undefined
        }
        actions={
          <Button variant="primary" disabled={!gap || drafting} onClick={() => void draft()}>
            <Icon.Sparkles aria-hidden />
            {drafting ? 'Drafting…' : 'Draft with AI'}
          </Button>
        }
        summary={
          <>
            {data && (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile
                  label="Venue"
                  value={<span className="text-base">{data.venue.name}</span>}
                />
                <StatTile label="Words" value={data.words.toLocaleString()} />
                <StatTile
                  label="Claims supported"
                  value={`${data.claimsByStatus.supported} / ${data.claims}`}
                  tone={
                    data.claims > 0 && data.claimsByStatus.supported === data.claims
                      ? 'success'
                      : 'default'
                  }
                  hint={
                    data.claimsByStatus.failed > 0
                      ? `${data.claimsByStatus.failed} failed`
                      : undefined
                  }
                />
                <StatTile
                  label="Still to check"
                  value={data.claimsByStatus.unchecked + data.claimsByStatus.unsure}
                  tone={
                    data.claimsByStatus.unchecked + data.claimsByStatus.unsure > 0
                      ? 'warning'
                      : 'muted'
                  }
                />
              </div>
            )}
            {error && <Alert variant="error">{error}</Alert>}
            {failed?.error && !drafting && (
              <Alert variant="error">The last draft failed: {failed.error}</Alert>
            )}
          </>
        }
      />
    </div>
  )
}
