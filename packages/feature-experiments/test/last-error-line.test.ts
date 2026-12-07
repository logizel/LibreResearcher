import { describe, expect, it } from 'vitest'
import { lastErrorLine } from '../src/docker/sandbox'

const result = (stderr: string) => ({ code: 1, stdout: '', stderr, timedOut: false })

describe('lastErrorLine', () => {
  it('gives the exception at the end of a Python traceback', () => {
    const traceback =
      'Traceback (most recent call last):\n  File "prepare.py", line 15\nurllib.error.HTTPError: HTTP Error 404: Not Found\n\n'
    expect(lastErrorLine(result(traceback))).toBe(
      ' Last error: urllib.error.HTTPError: HTTP Error 404: Not Found',
    )
  })

  it('gives nothing when the script wrote no error', () => {
    expect(lastErrorLine(result(' \n'))).toBe('')
  })
})
