import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { parsePackageSpecs } from '@libre/core'
import { type DataFile, MAX_SCRIPT_BYTES } from './protocol'

/** A dataset larger than this is refused: it is copied into the project folder. */
export const MAX_DATA_BYTES = 20 * 1024 ** 3
export const MAX_DATA_FILES = 100_000

/** The names a setup folder may hold. Anything else in it is left out and listed. */
export const SETUP_FILES = ['method.py', 'eval.py', 'prepare.py', 'requirements.txt'] as const

export interface TreeEntry {
  /** Relative, with `/` on every system. */
  path: string
  bytes: number
}

/**
 * Every file under `dir`, sorted by path. Links and special files are refused, so nothing outside
 * the folder is ever read through them. A missing folder has no files.
 */
export async function listTree(dir: string, signal?: AbortSignal): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = []
  let total = 0
  async function walk(abs: string, rel: string): Promise<void> {
    signal?.throwIfAborted()
    const children = await fsp.readdir(abs, { withFileTypes: true })
    for (const child of children) {
      const childAbs = path.join(abs, child.name)
      const childRel = rel ? `${rel}/${child.name}` : child.name
      if (child.isSymbolicLink()) throw new Error(`"${childRel}" is a link. Copy the file itself.`)
      if (child.isDirectory()) {
        await walk(childAbs, childRel)
      } else if (child.isFile()) {
        const { size } = await fsp.stat(childAbs)
        entries.push({ path: childRel, bytes: size })
        total += size
        if (entries.length > MAX_DATA_FILES) {
          throw new Error(`The data has more than ${MAX_DATA_FILES} files.`)
        }
        if (total > MAX_DATA_BYTES) {
          throw new Error(`The data is larger than ${MAX_DATA_BYTES / 1024 ** 3} GB.`)
        }
      } else {
        throw new Error(`"${childRel}" is not a normal file or folder.`)
      }
    }
  }
  const stat = await fsp.lstat(dir).catch(() => null)
  if (!stat) return []
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`"${dir}" is not a folder.`)
  await walk(dir, '')
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export function sha256File(file: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = fs.createReadStream(file, { signal })
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    // Resolve on 'close', not 'end': the file is still open at 'end', and Windows cannot delete or
    // rename a file while it is open.
    let ended = false
    stream.on('end', () => {
      ended = true
    })
    stream.on('close', () => {
      if (ended) resolve(hash.digest('hex'))
    })
  })
}

/**
 * One hash for a whole folder: each file's path, size and content hash, in path order. Renaming,
 * adding, removing or changing any file changes it. An empty or missing folder has a fixed hash.
 */
export async function treeHash(dir: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for (const entry of await listTree(dir, signal)) {
    const content = await sha256File(path.join(dir, ...entry.path.split('/')), signal)
    hash.update(`${entry.path}\0${entry.bytes}\0${content}\n`)
  }
  return hash.digest('hex')
}

/** A script of the setup as text. Refuses binary files and files over `MAX_SCRIPT_BYTES`. */
export async function readScript(file: string, name: string): Promise<string> {
  const stat = await fsp.lstat(file)
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`${name} must be a normal file.`)
  if (stat.size > MAX_SCRIPT_BYTES) {
    throw new Error(`${name} is larger than ${MAX_SCRIPT_BYTES} bytes.`)
  }
  const bytes = await fsp.readFile(file)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error(`${name} is not UTF-8 text.`)
  }
  if (text.includes('\u0000')) throw new Error(`${name} is not UTF-8 text.`)
  if (!text.trim()) throw new Error(`${name} is empty.`)
  return text
}

/**
 * A requirements file: one pinned package (`name==version`) per line. Comments (`#`) and blank lines
 * are allowed. Ranges, URLs and pip options are refused, so the same packages install every time.
 */
export function parseRequirements(text: string): string[] {
  const specs = text
    .split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)#.*$/, '').trim())
    .filter(Boolean)
  return [...new Set(parsePackageSpecs(specs))].sort()
}

export interface FolderSetup {
  files: { 'method.py': string; 'eval.py': string; 'prepare.py': string | null }
  requirements: string[]
  data: { files: DataFile[]; totalBytes: number }
  /** Names in the folder that are not part of a setup and were left out. */
  ignored: string[]
  /** Things the researcher should know before approving. */
  warnings: string[]
}

/**
 * Reads a setup folder the researcher picked: `method.py` and `eval.py` (required), `prepare.py`
 * and `requirements.txt` (optional) and `data/` (optional; `data/public` is what the method sees).
 */
export async function readFolderSetup(dir: string, signal?: AbortSignal): Promise<FolderSetup> {
  if (!path.isAbsolute(dir)) throw new Error('The setup folder must be a full path.')
  const stat = await fsp.lstat(dir).catch(() => null)
  if (!stat?.isDirectory()) throw new Error(`"${dir}" is not a folder.`)

  const names = await fsp.readdir(dir)
  const has = (name: string) => names.includes(name)
  for (const required of ['method.py', 'eval.py']) {
    if (!has(required)) throw new Error(`The setup folder has no ${required}.`)
  }

  const files = {
    'method.py': await readScript(path.join(dir, 'method.py'), 'method.py'),
    'eval.py': await readScript(path.join(dir, 'eval.py'), 'eval.py'),
    'prepare.py': has('prepare.py')
      ? await readScript(path.join(dir, 'prepare.py'), 'prepare.py')
      : null,
  }
  const requirements = has('requirements.txt')
    ? parseRequirements(
        await readScript(path.join(dir, 'requirements.txt'), 'requirements.txt').catch(
          (e: unknown) => {
            // An empty requirements file is fine: no packages.
            if (e instanceof Error && e.message.endsWith('is empty.')) return ''
            throw e
          },
        ),
      )
    : []

  const tree = await listTree(path.join(dir, 'data'), signal)
  const warnings: string[] = []
  if (tree.length > 0 && !tree.some((entry) => entry.path.startsWith('public/'))) {
    warnings.push(
      'data/ has no public/ folder, so the method sees no data. Only eval.py sees data/.',
    )
  }
  if (tree.length === 0 && !files['prepare.py']) {
    warnings.push('There is no data/ folder and no prepare.py.')
  }

  return {
    files,
    requirements,
    data: {
      files: tree.map((entry) => ({ path: `data/${entry.path}`, bytes: entry.bytes })),
      totalBytes: tree.reduce((sum, entry) => sum + entry.bytes, 0),
    },
    ignored: names
      .filter((name) => name !== 'data' && !(SETUP_FILES as readonly string[]).includes(name))
      .sort(),
    warnings,
  }
}

/** Copies a folder's files (as listed by `listTree`, so no links) into `dest`, replacing it. */
export async function copyTree(src: string, dest: string, signal?: AbortSignal): Promise<void> {
  const entries = await listTree(src, signal)
  await fsp.rm(dest, { recursive: true, force: true })
  await fsp.mkdir(dest, { recursive: true })
  for (const entry of entries) {
    signal?.throwIfAborted()
    const to = path.join(dest, ...entry.path.split('/'))
    await fsp.mkdir(path.dirname(to), { recursive: true })
    await fsp.copyFile(path.join(src, ...entry.path.split('/')), to)
  }
}

/** Writes a file so that it is either there in full or not changed. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(temp, text)
  await fsp.rename(temp, file)
}
