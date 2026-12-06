/**
 * OpenAlex stores an abstract as an inverted index: each word maps to its positions. Put the words
 * back in order.
 */
export function reconstructAbstract(
  index: Record<string, number[]> | null | undefined,
): string | undefined {
  if (!index) return undefined
  const words: string[] = []
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) words[position] = word
  }
  const text = words.filter(Boolean).join(' ').trim()
  return text || undefined
}
