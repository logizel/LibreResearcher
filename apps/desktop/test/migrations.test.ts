import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { workerModules } from '../src/modules.worker'
import { createMigrationResolver } from '../src/worker/migrations'

const packagesDir = fileURLToPath(new URL('../../../packages', import.meta.url))
const ids = ['core', ...workerModules.map((m) => m.id)] as const

describe('resolveMigrations', () => {
  it.each(ids)('finds the %s migrations in the repo', (id) => {
    const resolve = createMigrationResolver({ packaged: false, resourcesPath: '/x', packagesDir })
    expect(fs.existsSync(path.join(resolve(id), 'meta', '_journal.json'))).toBe(true)
  })

  it.each(ids)('uses the resources folder for %s when packaged', (id) => {
    const resolve = createMigrationResolver({ packaged: true, resourcesPath: '/res', packagesDir })
    expect(resolve(id)).toBe(path.join('/res', 'migrations', id))
  })

  it.each(ids)('electron-builder ships the %s migrations there', (id) => {
    const yml = fs.readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8')
    const folder = id === 'core' ? 'core' : `feature-${id}`
    expect(yml).toContain(`from: ../../packages/${folder}/drizzle\n    to: migrations/${id}\n`)
  })
})
