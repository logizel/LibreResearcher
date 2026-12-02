import type { Project, RecentProject } from '@libre/contracts'
import { Button } from '@libre/ui'
import { type FormEvent, useEffect, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'

const thisYear = new Date().getFullYear()

export function Projects({
  project,
  closedReason,
  onOpened,
}: {
  project: Project | null
  closedReason: string | null
  onOpened: () => Promise<void>
}) {
  const { error, run } = useAction()
  const [busy, setBusy] = useState(false)
  const [recent, setRecent] = useState<RecentProject[]>([])
  const [dir, setDir] = useState('')

  useEffect(() => {
    window.libre.invoke('project:recent').then(setRecent, () => setRecent([]))
  }, [])

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      setBusy(true)
      try {
        await action()
      } finally {
        // Also after an error: the project that was open before may have changed.
        setBusy(false)
        await onOpened()
        setRecent(await window.libre.invoke('project:recent'))
      }
    })

  const open = (folder: string) =>
    change(() => window.libre.invoke('project:open', { dir: folder }))

  const pickAndOpen = () =>
    run(async () => {
      const folder = await window.libre.invoke('project:pickDir')
      if (folder !== null) await open(folder)
    })

  const pickForNew = () =>
    run(async () => {
      const folder = await window.libre.invoke('project:pickDir')
      if (folder !== null) setDir(folder)
    })

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '').trim()
    return change(() =>
      window.libre.invoke('project:create', {
        dir,
        name: text('name'),
        topic: text('topic'),
        venue: text('venue'),
        yearFrom: Number(text('yearFrom')),
        yearTo: Number(text('yearTo')),
      }),
    )
  }

  return (
    <section className="app-screen">
      <h1>Projects</h1>
      <ErrorNote message={error} />
      <ErrorNote message={closedReason} />
      <p>{project ? `Open now: ${project.name}` : 'No project is open.'}</p>

      <h2>Open a project</h2>
      <Button onClick={pickAndOpen} disabled={busy}>
        Choose folder…
      </Button>
      {recent.length > 0 && (
        <ul className="app-list">
          {recent.map((r) => (
            <li key={r.dir}>
              <Button onClick={() => open(r.dir)} disabled={busy}>
                {r.name}
              </Button>
              <span className="app-muted">{r.dir}</span>
            </li>
          ))}
        </ul>
      )}

      <h2>New project</h2>
      <form className="app-form" onSubmit={create}>
        <div className="app-row">
          <Button onClick={pickForNew}>Choose folder…</Button>
          <span className="app-muted">{dir || 'No folder chosen'}</span>
        </div>
        <label>
          Name
          <input name="name" required />
        </label>
        <label>
          Topic
          <input name="topic" required />
        </label>
        <label>
          Venue
          <input name="venue" />
        </label>
        <label>
          From year
          <input name="yearFrom" type="number" defaultValue={thisYear - 5} required />
        </label>
        <label>
          To year
          <input name="yearTo" type="number" defaultValue={thisYear} required />
        </label>
        <Button type="submit" variant="primary" disabled={busy || dir === ''}>
          Create project
        </Button>
      </form>
    </section>
  )
}
