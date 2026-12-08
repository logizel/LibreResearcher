import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  type RecentProject,
  RecentProjectSchema,
  type Settings,
  SettingsSchema,
} from '@libre/contracts'
import { z } from 'zod'

const MAX_RECENT = 10

/** A folder without trailing slashes, so "/a/b/" and "/a/b" are one project. */
const sameDir = (dir: string) => dir.replace(/(?<=.)[\\/]+$/, '')

const FileSchema = z.object({ models: SettingsSchema, recent: z.array(RecentProjectSchema) })
type File = z.infer<typeof FileSchema>

export interface SettingsStore {
  get(): Settings
  set(settings: Settings): void
  /** Most recently opened first. */
  recent(): RecentProject[]
  addRecent(project: RecentProject): void
}

function load(file: string): File {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return { models: { providers: [], assignments: [] }, recent: [] }
  }
  try {
    return FileSchema.parse(JSON.parse(raw))
  } catch {
    renameSync(file, `${file}.bad`)
    console.warn(
      `Settings file was unreadable. It was kept as ${file}.bad and settings were reset.`,
    )
    return { models: { providers: [], assignments: [] }, recent: [] }
  }
}

/** Providers, model assignments and recent projects, in one JSON file. Holds no API keys. */
export function createSettingsStore(file: string): SettingsStore {
  let state = load(file)

  // Write a temp file, then rename, so a crash never leaves a half-written file.
  const save = (next: File) => {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 2))
      renameSync(tmp, file)
    } catch (e) {
      rmSync(tmp, { force: true })
      throw e
    }
    state = next
  }

  return {
    get: () => state.models,
    set: (models) => save({ ...state, models }),
    // "/a/b/" and "/a/b" are one project. Older files may hold both, so reading drops repeats too.
    recent: () => {
      const seen = new Set<string>()
      return state.recent.filter((r) => {
        const key = sameDir(r.dir)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    },
    addRecent: ({ dir, name }) => {
      const key = sameDir(dir)
      save({
        ...state,
        recent: [{ dir: key, name }, ...state.recent.filter((r) => sameDir(r.dir) !== key)].slice(
          0,
          MAX_RECENT,
        ),
      })
    },
  }
}
