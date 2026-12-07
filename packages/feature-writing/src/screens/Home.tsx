import type { Gap } from '@libre/contracts'
import { Alert, Button, invoke, useFeatureCall, useJobs } from '@libre/ui'
import { useState } from 'react'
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
  const failed = jobs.find((j) => j.type === 'writing.draft' && j.status === 'failed')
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
    <div className="wr-home flex flex-col gap-3">
      <WritingTabs />
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {gap
              ? `Gap: ${gap.description.slice(0, 140)}`
              : 'No gap chosen yet: choose one on the Ideas screen to draft with AI.'}
            {' · '}
            {data.venue.name} · {data.words} words · {data.claimsByStatus.supported} of{' '}
            {data.claims} claims supported
          </p>
          <Button variant="primary" disabled={!gap || drafting} onClick={() => void draft()}>
            {drafting ? 'Drafting…' : 'Draft with AI'}
          </Button>
        </div>
      )}
      {error && <Alert variant="error">{error}</Alert>}
      {failed?.error && !drafting && (
        <Alert variant="error">The last draft failed: {failed.error}</Alert>
      )}
      <WritingWorkspace />
    </div>
  )
}
