import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => fs.readFileSync(new URL(file, import.meta.url), 'utf8')

describe('the installed app', () => {
  const yml = read('../electron-builder.yml')

  it('does not contain the test module', () => {
    expect(yml).toContain("- '!out/main/testModule*'")
    expect(read('../electron.vite.config.ts')).toContain('testModule:')
  })

  it('gives pages from file:// no extra rights', () => {
    expect(yml).toContain('grantFileProtocolExtraPrivileges: false')
  })

  it('unpacks every package with native code', () => {
    for (const name of ['better-sqlite3', 'sqlite-vec', 'onnxruntime-node', 'sharp', '@img']) {
      expect(yml.split('asarUnpack:')[1]).toContain(name)
    }
  })

  it('ships the embeddings library, which the bundle leaves out', () => {
    const { dependencies } = JSON.parse(read('../package.json'))
    expect(Object.keys(dependencies)).toContain('@huggingface/transformers')
  })
})
