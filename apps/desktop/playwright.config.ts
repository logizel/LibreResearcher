import { defineConfig } from '@playwright/test'

// Drives the installed Electron through `_electron.launch`, so no browsers are downloaded.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
})
