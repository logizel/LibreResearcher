import type { ProjectCreateRequest } from '@libre/contracts'
import { Button, Input, Label } from '@libre/ui'
import { FolderOpen } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { ErrorNote } from '../ErrorNote'
import { useAction } from '../useAction'

const thisYear = new Date().getFullYear()

/**
 * Reads the form into a request. Returns the problem as text when something is missing or wrong.
 * Exported for tests.
 */
export function readProjectForm(
  dir: string,
  fields: Record<'name' | 'topic' | 'venue' | 'yearFrom' | 'yearTo', string>,
): ProjectCreateRequest | string {
  const name = fields.name.trim()
  const topic = fields.topic.trim()
  const yearFrom = Number(fields.yearFrom.trim())
  const yearTo = Number(fields.yearTo.trim())
  if (dir === '') return 'Choose a folder for the project.'
  if (name === '') return 'Enter a name for the project.'
  if (topic === '') return 'Enter the topic of your research.'
  if (fields.yearFrom.trim() === '' || !Number.isInteger(yearFrom)) {
    return 'From year must be a whole year, such as 2020.'
  }
  if (fields.yearTo.trim() === '' || !Number.isInteger(yearTo)) {
    return 'To year must be a whole year, such as 2025.'
  }
  if (yearFrom > yearTo) return 'From year must not be after To year.'
  return { dir, name, topic, venue: fields.venue.trim(), yearFrom, yearTo }
}

/** Folder, name, topic, venue and years of a new project. */
export function ProjectForm({
  busy,
  submitLabel,
  onSubmit,
}: {
  busy: boolean
  submitLabel: string
  onSubmit: (req: ProjectCreateRequest) => Promise<void>
}) {
  const { error, run } = useAction()
  const [dir, setDir] = useState('')

  const pickFolder = () =>
    run(async () => {
      const folder = await window.libre.invoke('project:pickDir')
      if (folder !== null) setDir(folder)
    })

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (name: string) => String(form.get(name) ?? '')
    return run(async () => {
      const req = readProjectForm(dir, {
        name: text('name'),
        topic: text('topic'),
        venue: text('venue'),
        yearFrom: text('yearFrom'),
        yearTo: text('yearTo'),
      })
      if (typeof req === 'string') throw new Error(req)
      await onSubmit(req)
    })
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} aria-label="New project">
      <ErrorNote message={error} />
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2.5">
        <Button size="sm" onClick={pickFolder}>
          <FolderOpen aria-hidden />
          Choose folder…
        </Button>
        <span
          className={dir ? 'min-w-0 truncate font-mono text-xs' : 'text-sm text-muted-foreground'}
        >
          {dir || 'No folder chosen'}
        </span>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Label>
          Name
          <Input name="name" required placeholder="Such as Sparse attention" />
        </Label>
        <Label>
          Venue
          <Input name="venue" placeholder="Optional, such as ACL" />
        </Label>
        <Label className="sm:col-span-2">
          Topic
          <Input name="topic" required placeholder="What the research is about, in a sentence" />
        </Label>
        <Label>
          From year
          <Input name="yearFrom" type="number" step={1} defaultValue={thisYear - 5} required />
        </Label>
        <Label>
          To year
          <Input name="yearTo" type="number" step={1} defaultValue={thisYear} required />
        </Label>
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={busy || dir === ''}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
