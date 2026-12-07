// Updates electron-updater's latest.yml after the Windows installer was signed, run by
// .github/workflows/release.yml. Signing changes the file, so its SHA-512 and size in latest.yml
// must change too, or the app refuses the update as a broken download.
//
// Usage: node scripts/update-latest-yml.mjs <latest.yml> <signed file>...
//
// latest.yml looks like this (electron-builder writes it):
//   version: 0.1.0
//   files:
//     - url: LibreResearcher-Setup-0.1.0.exe
//       sha512: <base64>
//       size: 123
//       blockMapSize: 456
//   path: LibreResearcher-Setup-0.1.0.exe
//   sha512: <base64>
//   releaseDate: '2026-12-07T10:00:00.000Z'
//
// The old block map no longer matches the signed file, so `blockMapSize` is removed: the app then
// downloads the whole installer instead of only the changed blocks.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * @param {string} yml the latest.yml text
 * @param {Map<string, { sha512: string, size: number }>} signed by file name
 * @returns {{ text: string, updated: string[] }}
 */
export function updateLatestYml(yml, signed) {
  const lines = yml.split(/\r?\n/)
  const out = []
  const updated = new Set()
  let current = null // the file entry being read, by name
  let top = null // the top-level `path`
  for (const line of lines) {
    const url = line.match(/^\s*-\s*url:\s*(.+?)\s*$/)
    if (url) {
      current = unquote(url[1])
      out.push(line)
      continue
    }
    if (/^\S/.test(line)) current = null
    const path = line.match(/^path:\s*(.+?)\s*$/)
    if (path) top = unquote(path[1])

    const entry = current ? signed.get(current) : undefined
    if (entry && /^\s+sha512:/.test(line)) {
      out.push(line.replace(/sha512:.*$/, `sha512: ${entry.sha512}`))
      updated.add(current)
      continue
    }
    if (entry && /^\s+size:/.test(line)) {
      out.push(line.replace(/size:.*$/, `size: ${entry.size}`))
      continue
    }
    if (entry && /^\s+blockMapSize:/.test(line)) continue
    const topEntry = top ? signed.get(top) : undefined
    if (topEntry && /^sha512:/.test(line)) {
      out.push(`sha512: ${topEntry.sha512}`)
      continue
    }
    out.push(line)
  }
  return { text: out.join('\n'), updated: [...updated] }
}

function unquote(value) {
  return value.replace(/^(['"])(.*)\1$/, '$2')
}

/** @param {string} file */
export function describeFile(file) {
  const bytes = readFileSync(file)
  return { sha512: createHash('sha512').update(bytes).digest('base64'), size: bytes.length }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [ymlPath, ...files] = process.argv.slice(2)
  if (!ymlPath || files.length === 0) {
    console.error('usage: node scripts/update-latest-yml.mjs <latest.yml> <signed file>...')
    process.exit(2)
  }
  const signed = new Map(files.map((f) => [basename(f), describeFile(f)]))
  const { text, updated } = updateLatestYml(readFileSync(ymlPath, 'utf8'), signed)
  const missing = [...signed.keys()].filter((name) => !updated.includes(name))
  if (missing.length > 0) {
    console.error(`latest.yml lists no file named ${missing.join(', ')}`)
    process.exit(1)
  }
  writeFileSync(ymlPath, text)
  console.log(`updated ${updated.join(', ')}`)
}
