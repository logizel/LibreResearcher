import { builtinModules } from 'node:module'
import type { Plugin } from 'vite'

const FORBIDDEN = ['@libre/core', 'better-sqlite3', 'drizzle-orm', 'sqlite-vec', 'electron']
const BUILTINS = new Set(builtinModules)

function isForbidden(source: string): boolean {
  if (source.startsWith('node:')) return true
  const parts = source.split('/')
  const name = parts.slice(0, source.startsWith('@') ? 2 : 1).join('/')
  return BUILTINS.has(name) || FORBIDDEN.includes(name)
}

/** Fails the renderer build when anything in it imports code that needs Node or the database. */
export function rendererOnly(): Plugin {
  return {
    name: 'libre:renderer-only',
    enforce: 'pre',
    apply: 'build',
    resolveId(source, importer) {
      if (importer && isForbidden(source)) {
        this.error(`The renderer must not import "${source}" (imported by ${importer})`)
      }
      return null
    },
  }
}
