/**
 * A small XML reader for the two APIs that do not answer JSON. It handles the shapes arXiv and
 * PubMed send: elements with text, nested elements, CDATA, and escaped entities. It is not a
 * general XML parser and should not grow into one.
 */

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

/** Decode the entities an API puts in text, including numeric ones. */
export function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (match, name: string) => NAMED[name.toLowerCase()] ?? match)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Every `<tag>...</tag>` body, in order. */
export function xmlBlocks(xml: string, tag: string): string[] {
  const name = escapeRegExp(tag)
  const re = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'gi')
  const blocks: string[] = []
  for (const match of xml.matchAll(re)) blocks.push(match[1])
  return blocks
}

/** The text of the first `<tag>`, with nested tags removed and whitespace collapsed. */
export function xmlText(xml: string, tag: string): string | undefined {
  const block = xmlBlocks(xml, tag)[0]
  if (block === undefined) return undefined
  const text = decodeXml(block.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  return text || undefined
}

/** The value of an attribute on a single tag, such as `<link title="pdf" href="..."/>`. */
export function xmlAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const match = tag.match(re)
  const value = match?.[1] ?? match?.[2]
  return value === undefined ? undefined : decodeXml(value)
}
