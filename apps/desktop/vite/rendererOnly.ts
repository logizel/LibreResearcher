import { isBuiltin } from 'node:module'
import type { Plugin } from 'vite'

const FORBIDDEN = ['@libre/core', 'better-sqlite3', 'drizzle-orm', 'sqlite-vec', 'electron']

const packageName = (source: string) =>
  source
    .split('/')
    .slice(0, source.startsWith('@') ? 2 : 1)
    .join('/')

/** Fails the renderer build when anything in it imports code that needs Node or the database. */
export function rendererOnly(): Plugin {
  return {
    name: 'libre:renderer-only',
    enforce: 'pre',
    apply: 'build',
    async resolveId(source, importer) {
      if (!importer) return null
      const refuse = () =>
        this.error(`The renderer must not import "${source}" (imported by ${importer})`)

      if (source.startsWith('node:') || FORBIDDEN.includes(packageName(source))) refuse()
      if (!isBuiltin(source)) return null
      // An npm package may share its name with a builtin, such as `events`. That one is fine.
      const resolved = await this.resolve(source, importer, { skipSelf: true })
      if (!resolved?.id.includes('/node_modules/')) refuse()
      return resolved
    },
  }
}
