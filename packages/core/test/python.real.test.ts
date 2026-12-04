import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ensurePython,
  installPythonPackages,
  PYTHON_VERSION,
  type PythonProgress,
  runPython,
  UV_VERSION,
} from '../src/index'

// Downloads the real uv and Python (about 50 MB), so it runs only when asked:
//   LR_PYTHON_REAL=1 pnpm test packages/core/test/python.real.test.ts
// Run it after changing the pins in src/python/release.ts, on each system you can.
describe.runIf(process.env.LR_PYTHON_REAL === '1')('real Python setup', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'libre python real ü-'))
  afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }))

  it(
    `downloads uv ${UV_VERSION}, installs Python ${PYTHON_VERSION}, a package, and runs a script`,
    async () => {
      const progress: PythonProgress[] = []
      const { python } = await ensurePython({ dataDir, onProgress: (p) => progress.push(p) })
      expect(fs.existsSync(python)).toBe(true)
      expect(progress.map((p) => p.stage)).toContain('install-python')
      expect(progress.find((p) => p.stage === 'download-uv')?.message).toMatch(/Downloading uv/)

      await installPythonPackages(['six==1.17.0'], { dataDir })
      const result = await runPython(
        ['-c', 'import sys, six; print(six.__version__, ".".join(map(str, sys.version_info[:3])))'],
        { dataDir },
      )
      expect(result).toMatchObject({ code: 0, stdout: `1.17.0 ${PYTHON_VERSION}\n` })

      // Everything is in place now, so a second setup does nothing.
      const again: PythonProgress[] = []
      await ensurePython({ dataDir, onProgress: (p) => again.push(p) })
      await installPythonPackages(['six==1.17.0'], { dataDir, onProgress: (p) => again.push(p) })
      expect(again).toEqual([])
    },
    10 * 60_000,
  )
})
