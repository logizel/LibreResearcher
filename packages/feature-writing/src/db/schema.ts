import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/** Placeholder table that proves the migration pipeline. Replace it with the real writing tables. */
export const wr_DemoItems = sqliteTable('wr_demo_items', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  createdAt: integer('created_at').notNull(),
})
