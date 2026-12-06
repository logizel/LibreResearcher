/** Above this many line pairs, the diff shows the whole file as replaced instead of searching. */
const MAX_CELLS = 16_000_000
const CONTEXT = 3

type Op = { kind: ' ' | '-' | '+'; line: string }

function lines(text: string): string[] {
  if (text === '') return []
  const parts = text.split('\n')
  if (parts[parts.length - 1] === '') parts.pop()
  return parts
}

/** Line operations from a longest common subsequence. */
function operations(a: string[], b: string[]): Op[] {
  if (a.length * b.length > MAX_CELLS) {
    return [
      ...a.map((line) => ({ kind: '-' as const, line })),
      ...b.map((line) => ({ kind: '+' as const, line })),
    ]
  }
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0)
    }
  }
  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ kind: ' ', line: a[i] ?? '' })
      i++
      j++
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      ops.push({ kind: '-', line: a[i++] ?? '' })
    } else {
      ops.push({ kind: '+', line: b[j++] ?? '' })
    }
  }
  while (i < a.length) ops.push({ kind: '-', line: a[i++] ?? '' })
  while (j < b.length) ops.push({ kind: '+', line: b[j++] ?? '' })
  return ops
}

/** A unified diff of two texts, as `diff -u` writes it. Empty when they are the same. */
export function unifiedDiff(
  before: string,
  after: string,
  oldName: string,
  newName: string,
): string {
  const ops = operations(lines(before), lines(after))
  if (!ops.some((op) => op.kind !== ' ')) return ''

  const out = [`--- ${oldName}`, `+++ ${newName}`]
  let index = 0
  while (index < ops.length) {
    while (index < ops.length && ops[index]?.kind === ' ') index++
    if (index >= ops.length) break
    let start = Math.max(0, index - CONTEXT)
    let end = index
    // Extend the hunk while changes are no more than 2 * CONTEXT lines apart.
    for (;;) {
      while (end < ops.length && ops[end]?.kind !== ' ') end++
      let next = end
      while (next < ops.length && ops[next]?.kind === ' ') next++
      if (next < ops.length && next - end <= 2 * CONTEXT) end = next
      else break
    }
    end = Math.min(ops.length, end + CONTEXT)
    let oldLine = 1
    let newLine = 1
    for (let k = 0; k < start; k++) {
      if (ops[k]?.kind !== '+') oldLine++
      if (ops[k]?.kind !== '-') newLine++
    }
    const hunk = ops.slice(start, end)
    const oldCount = hunk.filter((op) => op.kind !== '+').length
    const newCount = hunk.filter((op) => op.kind !== '-').length
    out.push(
      `@@ -${oldCount === 0 ? oldLine - 1 : oldLine},${oldCount} +${newCount === 0 ? newLine - 1 : newLine},${newCount} @@`,
    )
    for (const op of hunk) out.push(`${op.kind}${op.line}`)
    index = end
    start = end
  }
  return `${out.join('\n')}\n`
}
