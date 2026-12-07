import { describe, expect, it } from 'vitest'
import { updateLatestYml } from './update-latest-yml.mjs'

const YML = `version: 0.1.0
files:
  - url: LibreResearcher-Setup-0.1.0.exe
    sha512: OLD
    size: 100
    blockMapSize: 50
  - url: other.zip
    sha512: KEEP
    size: 7
path: LibreResearcher-Setup-0.1.0.exe
sha512: OLD
releaseDate: '2026-12-07T10:00:00.000Z'`

describe('update-latest-yml', () => {
  it('replaces the hash and size of the signed file and drops its stale block map size', () => {
    const { text, updated } = updateLatestYml(
      YML,
      new Map([['LibreResearcher-Setup-0.1.0.exe', { sha512: 'NEW', size: 123 }]]),
    )
    expect(updated).toEqual(['LibreResearcher-Setup-0.1.0.exe'])
    expect(text).toBe(`version: 0.1.0
files:
  - url: LibreResearcher-Setup-0.1.0.exe
    sha512: NEW
    size: 123
  - url: other.zip
    sha512: KEEP
    size: 7
path: LibreResearcher-Setup-0.1.0.exe
sha512: NEW
releaseDate: '2026-12-07T10:00:00.000Z'`)
  })

  it('reports nothing updated for a file latest.yml does not list', () => {
    expect(updateLatestYml(YML, new Map([['x.exe', { sha512: 'N', size: 1 }]])).updated).toEqual([])
  })
})
