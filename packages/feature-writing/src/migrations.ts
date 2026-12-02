import { fileURLToPath } from 'node:url'

/** Absolute path of this package's generated migrations. Worker side only: it uses Node. */
export const migrationsFolder: string = fileURLToPath(new URL('../drizzle', import.meta.url))
