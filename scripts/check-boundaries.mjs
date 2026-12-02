// Enforces that feature packages never depend on or import from each other.
// Usage: node scripts/check-boundaries.mjs   (exits 1 on any violation)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const FEATURE_PREFIX = 'feature-'
const SCOPED_FEATURE_PREFIX = `@libre/${FEATURE_PREFIX}`
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
const SOURCE_FILE = /\.(ts|tsx)$/
const IMPORT_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g

function listFeatureDirs(packagesDir) {
  if (!existsSync(packagesDir)) return []
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(FEATURE_PREFIX))
    .map((e) => e.name)
    .sort()
}

function listSourceFiles(dir) {
  if (!existsSync(dir)) return []
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listSourceFiles(full))
    else if (SOURCE_FILE.test(entry.name)) files.push(full)
  }
  return files.sort()
}

/** @param {string} rootDir workspace root. @returns {string[]} violation messages; empty means OK. */
export function checkBoundaries(rootDir) {
  const packagesDir = join(rootDir, 'packages')
  const features = listFeatureDirs(packagesDir)
  const violations = []

  for (const feature of features) {
    const featureDir = join(packagesDir, feature)
    const ownName = `${SCOPED_FEATURE_PREFIX}${feature.slice(FEATURE_PREFIX.length)}`

    const manifestPath = join(featureDir, 'package.json')
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      for (const field of DEP_FIELDS) {
        for (const dep of Object.keys(manifest[field] ?? {})) {
          if (dep.startsWith(SCOPED_FEATURE_PREFIX) && dep !== ownName) {
            violations.push(`${feature} depends on ${dep} (${field} in ${feature}/package.json)`)
          }
        }
      }
    }

    for (const file of listSourceFiles(join(featureDir, 'src'))) {
      const shown = relative(packagesDir, file).split(sep).join('/')
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(IMPORT_SPECIFIER)) {
        const spec = match[2]
        if (spec.startsWith(SCOPED_FEATURE_PREFIX) && spec !== ownName) {
          violations.push(`${shown} imports ${spec}`)
        } else if (spec.startsWith('.')) {
          const target = relative(packagesDir, resolve(dirname(file), spec)).split(sep)
          const targetFeature = target[0]
          if (targetFeature?.startsWith(FEATURE_PREFIX) && targetFeature !== feature) {
            violations.push(`${shown} imports ${spec}`)
          }
        }
      }
    }
  }

  return violations
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const violations = checkBoundaries(rootDir)
  for (const v of violations) console.error(`boundary violation: ${v}`)
  process.exit(violations.length > 0 ? 1 : 0)
}
