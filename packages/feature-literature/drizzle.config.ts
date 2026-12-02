import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  // Not used at run time: core migrates with its own table name, `__drizzle_migrations_literature`.
  migrations: { table: '__drizzle_migrations_literature' },
})
