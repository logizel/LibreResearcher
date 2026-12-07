import { Button, Input, Label } from '@libre/ui'
import { FolderPlus } from 'lucide-react'
import { useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { readProjectForm } from '../screens/ProjectForm'
import { createProject, type PlanStart } from '../setup'
import { useAction } from '../useAction'
import { nameFromTopic } from './logic'

const thisYear = new Date().getFullYear()

/**
 * The researcher typed a topic with no project open: name it, pick a folder, and the project
 * starts with its literature plan.
 */
export function StartProject({
  topic,
  onStarted,
  onCancel,
}: {
  topic: string
  onStarted: (result: { name: string; plan: PlanStart }) => Promise<void>
  onCancel: () => void
}) {
  const { error, run } = useAction()
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(() => nameFromTopic(topic))
  const [venue, setVenue] = useState('')
  const [yearFrom, setYearFrom] = useState(String(thisYear - 5))
  const [yearTo, setYearTo] = useState(String(thisYear))

  const start = () =>
    run(async () => {
      setBusy(true)
      try {
        // Checked before the folder dialog, so a typo does not cost a trip through it.
        const early = readProjectForm('-', { name, topic, venue, yearFrom, yearTo })
        if (typeof early === 'string') throw new Error(early)
        const dir = await window.libre.invoke('project:pickDir')
        if (dir === null) return
        const req = readProjectForm(dir, { name, topic, venue, yearFrom, yearTo })
        if (typeof req === 'string') throw new Error(req)
        const { project, plan } = await createProject(req)
        await onStarted({ name: project.name, plan })
      } finally {
        setBusy(false)
      }
    })

  return (
    <li
      aria-label="Start a project"
      className="flex animate-lr-fade-up flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-3"
    >
      <p className="m-0 text-sm">
        I will start a project for this topic, in a folder you choose. It holds the project's
        database, PDFs and experiments; a folder that already holds other files gets a new folder
        inside it, named after the project. Then the planner drafts a research brief and search
        queries, and asks you to approve them.
      </p>
      <ErrorNote message={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Label className="text-xs">
          Project name
          <Input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
        </Label>
        <Label className="text-xs">
          Target venue (optional)
          <Input
            value={venue}
            placeholder="Such as NeurIPS or ACL"
            onChange={(e) => setVenue(e.target.value)}
            disabled={busy}
          />
        </Label>
        <Label className="text-xs">
          Papers from year
          <Input
            inputMode="numeric"
            value={yearFrom}
            onChange={(e) => setYearFrom(e.target.value)}
            disabled={busy}
          />
        </Label>
        <Label className="text-xs">
          to year
          <Input
            inputMode="numeric"
            value={yearTo}
            onChange={(e) => setYearTo(e.target.value)}
            disabled={busy}
          />
        </Label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={start} disabled={busy}>
          <FolderPlus />
          Choose a folder and start
        </Button>
        <Button variant="ghost-muted" size="sm" onClick={onCancel} disabled={busy}>
          Change the topic
        </Button>
      </div>
    </li>
  )
}
