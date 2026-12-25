import {
  appRoutes,
  type Claim,
  type JobStatus,
  type Paper,
  type Passage,
  type Proof,
  type Run,
} from '@libre/contracts'
import { Button, featureCall } from '@libre/ui'
import {
  type JSONContent,
  Mark,
  mergeAttributes,
  Node,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from '@tiptap/react'
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { Link, useInRouterContext } from 'react-router'
import { passageLabel, runLabel } from '../cite'
import { renderHighlightedClaimText } from '../screens/VerificationInspector'

export interface WritingClaimInput {
  id?: string
  text: string
  passageIds: string[]
  runIds: string[]
  proofIds?: string[]
}

export interface ClaimEditorContextValue {
  claimsById: ReadonlyMap<string, Claim>
  passagesById: ReadonlyMap<string, Passage>
  runsById: ReadonlyMap<string, Run>
  proofsById?: ReadonlyMap<string, Proof>
  /** The papers of the cited passages, to show "Najm et al. 2026 · p. 3" instead of an id. */
  papersById?: ReadonlyMap<string, Paper>
  selectedClaimId?: string | null
  verifyingClaimIds?: ReadonlySet<string>
  jobStatusByClaimId?: ReadonlyMap<string, JobStatus>
  onSelectClaim?: (claimId: string) => void
  onVerifyClaim?: (claimId: string) => void
}

export const ClaimEditorContext = createContext<ClaimEditorContextValue>({
  claimsById: new Map(),
  passagesById: new Map(),
  runsById: new Map(),
})

/** A cited theorem: its name, its Lean statement on hover, and a warning when it is not proved. */
export function TheoremChip({ id, proof }: { id: string; proof?: Proof }) {
  return (
    <span className="wr-ref-chip wr-ref-chip--proof" title={proof?.statement ?? id}>
      {proof
        ? `Theorem ${proof.theorem} · ${proof.status === 'verified' ? 'proved in Lean' : 'not proved'}`
        : id}
    </span>
  )
}

function normalizeIdArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function ClaimBlockNodeView({ node, deleteNode, editor }: NodeViewProps) {
  const {
    claimsById,
    passagesById,
    runsById,
    selectedClaimId,
    verifyingClaimIds,
    jobStatusByClaimId,
    onSelectClaim,
    onVerifyClaim,
    papersById,
    proofsById,
  } = useContext(ClaimEditorContext)
  const inRouter = useInRouterContext()
  const claimId = typeof node.attrs.claimId === 'string' ? node.attrs.claimId : null
  const syncedClaim = claimId ? claimsById.get(claimId) : undefined

  const text = syncedClaim?.text ?? (typeof node.attrs.text === 'string' ? node.attrs.text : '')
  const passageIds = syncedClaim?.passageIds ?? normalizeIdArray(node.attrs.passageIds)
  const runIds = syncedClaim?.runIds ?? normalizeIdArray(node.attrs.runIds)
  const proofIds = syncedClaim?.proofIds ?? normalizeIdArray(node.attrs.proofIds)
  const status: Claim['status'] =
    syncedClaim?.status ??
    (node.attrs.status === 'supported' ||
    node.attrs.status === 'unsure' ||
    node.attrs.status === 'failed'
      ? node.attrs.status
      : 'unchecked')
  const jobStatus = claimId ? jobStatusByClaimId?.get(claimId) : undefined
  const isVerifying = Boolean(claimId && verifyingClaimIds?.has(claimId))
  const isSaved = Boolean(claimId && syncedClaim)
  const isSelected = Boolean(claimId && selectedClaimId === claimId)

  return (
    <NodeViewWrapper
      as="div"
      className={`wr-claim-block wr-claim-block--${status}${
        isSelected ? ' wr-claim-block--selected' : ''
      }`}
      data-claim-id={claimId ?? ''}
      data-claim-status={status}
      contentEditable={false}
    >
      <div className="wr-claim-block__header">
        <span className="wr-claim-block__label">Locked claim</span>
        <div className="wr-workspace__actions">
          {jobStatus && (
            <span className={`wr-job-badge wr-job-badge--${jobStatus}`}>{jobStatus}</span>
          )}
          <span className={`wr-status-badge wr-status-badge--${status}`}>{status}</span>
          {isSaved && claimId && onSelectClaim && (
            <Button onClick={() => onSelectClaim(claimId)}>Inspect</Button>
          )}
          {isSaved && claimId && onVerifyClaim && (
            <Button disabled={isVerifying} onClick={() => onVerifyClaim(claimId)}>
              {isVerifying ? 'Verifying…' : 'Verify'}
            </Button>
          )}
          {editor.isEditable && (
            // A claim its sources do not support is best dropped: Save then keeps the section
            // without it, and an earlier version still has it.
            <Button variant="ghost" aria-label="Remove claim" onClick={() => deleteNode()}>
              Remove
            </Button>
          )}
        </div>
      </div>
      <p className="wr-claim-block__text">
        {text ? renderHighlightedClaimText(text) : '(Empty claim)'}
      </p>
      <div className="wr-claim-block__refs">
        {passageIds.map((pid) => {
          const passage = passagesById.get(pid)
          if (passage) {
            const href = appRoutes.paper(passage.paperId, passage.id)
            return inRouter ? (
              <Link
                key={pid}
                className="wr-ref-chip wr-ref-chip--link"
                to={href}
                title={passage.text}
              >
                {passageLabel(passage, papersById?.get(passage.paperId))}
              </Link>
            ) : (
              <span key={pid} className="wr-ref-chip" title={passage.text}>
                {passageLabel(passage, papersById?.get(passage.paperId))}
              </span>
            )
          }
          return (
            <span key={pid} className="wr-ref-chip">
              {pid}
            </span>
          )
        })}
        {runIds.map((rid) => {
          const run = runsById.get(rid)
          return (
            <span key={rid} className="wr-ref-chip wr-ref-chip--run" title={rid}>
              {run ? runLabel(run, [...runsById.values()]) : rid}
            </span>
          )
        })}
        {proofIds.map((id) => (
          <TheoremChip key={id} id={id} proof={proofsById?.get(id)} />
        ))}
        {passageIds.length + runIds.length + proofIds.length === 0 && (
          <span className="wr-claim-block__empty-refs">No linked citations</span>
        )}
      </div>
    </NodeViewWrapper>
  )
}

/**
 * Locked block node representing a claim bound to literature passages and/or experiment runs.
 */
export const ClaimBlock = Node.create({
  name: 'claimBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      claimId: { default: null },
      text: { default: '' },
      passageIds: { default: [] },
      runIds: { default: [] },
      proofIds: { default: [] },
      status: { default: 'unchecked' },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-wr-claim-block]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-wr-claim-block': 'true' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(ClaimBlockNodeView)
  },
})

/** A block with a caption that is shown as it will print, and removed as a whole. */
function ExhibitFrame({
  label,
  caption,
  editable,
  onRemove,
  children,
}: {
  label: string
  caption: string
  editable: boolean
  onRemove: () => void
  children: ReactNode
}) {
  return (
    <NodeViewWrapper as="div" className="wr-claim-block" contentEditable={false}>
      <div className="wr-claim-block__header">
        <span className="wr-claim-block__label">{label}</span>
        {editable && (
          <Button variant="ghost" aria-label={`Remove ${label}`} onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
      {children}
      <p className="wr-muted">{caption}</p>
    </NodeViewWrapper>
  )
}

function TableBlockNodeView({ node, deleteNode, editor }: NodeViewProps) {
  const rows = (Array.isArray(node.attrs.rows) ? node.attrs.rows : []) as string[][]
  const [head = [], ...body] = rows
  return (
    <ExhibitFrame
      label="Table"
      caption={String(node.attrs.caption ?? '')}
      editable={editor.isEditable}
      onRemove={() => deleteNode()}
    >
      <div className="wr-table-scroll">
        <table className="wr-table">
          <thead>
            <tr>
              {head.map((cell, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the cells of a table never reorder
                <th key={i}>{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, r) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the rows of a table never reorder
              <tr key={r}>
                {row.map((cell, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: as above
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ExhibitFrame>
  )
}

function FigureBlockNodeView({ node, deleteNode, editor }: NodeViewProps) {
  const file = String(node.attrs.file ?? '')
  const caption = String(node.attrs.caption ?? '')
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let made: string | null = null
    let gone = false
    featureCall<{ bytes: Uint8Array }>('writing', 'figures.get', { file })
      .then(({ bytes }) => {
        if (gone) return
        made = URL.createObjectURL(new Blob([bytes as BlobPart]))
        setUrl(made)
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
    return () => {
      gone = true
      if (made) URL.revokeObjectURL(made)
    }
  }, [file])
  return (
    <ExhibitFrame
      label="Figure"
      caption={caption}
      editable={editor.isEditable}
      onRemove={() => deleteNode()}
    >
      {url && <img className="wr-figure" src={url} alt={caption} />}
      {error && <p className="wr-error">{error}</p>}
    </ExhibitFrame>
  )
}

const exhibitNode = (
  name: string,
  attrs: Record<string, { default: unknown }>,
  view: (props: NodeViewProps) => ReactNode,
) =>
  Node.create({
    name,
    group: 'block',
    atom: true,
    selectable: true,
    draggable: false,
    addAttributes: () => attrs,
    parseHTML: () => [{ tag: `div[data-wr-${name.toLowerCase()}]` }],
    renderHTML: ({ HTMLAttributes }) => [
      'div',
      mergeAttributes(HTMLAttributes, { [`data-wr-${name.toLowerCase()}`]: 'true' }),
    ],
    addNodeView: () => ReactNodeViewRenderer(view as never),
  })

/** A table: a caption, rows of text with the header first, and the runs its numbers come from. */
export const TableBlock = exhibitNode(
  'tableBlock',
  { caption: { default: '' }, rows: { default: [] }, runIds: { default: [] } },
  TableBlockNodeView,
)

/** A figure: a caption and an image stored in the project's `figures/` folder. */
export const FigureBlock = exhibitNode(
  'figureBlock',
  { caption: { default: '' }, file: { default: '' } },
  FigureBlockNodeView,
)

/**
 * Mark identifying AI-generated draft text until explicitly accepted by the researcher.
 */
export const AiHighlight = Mark.create({
  name: 'aiHighlight',
  inclusive: false,

  parseHTML() {
    return [{ tag: 'mark[data-wr-ai-highlight]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'mark',
      mergeAttributes(HTMLAttributes, {
        'data-wr-ai-highlight': 'true',
        class: 'wr-ai-highlight',
      }),
      0,
    ]
  },
})

/**
 * Recursively collects `claimBlock` payloads from a TipTap JSON document for `sections.save`.
 */
export function extractClaimsFromDoc(doc: JSONContent | null | undefined): WritingClaimInput[] {
  if (!doc) return []
  const collected: WritingClaimInput[] = []
  const seenIds = new Set<string>()

  function walk(node: JSONContent): void {
    if (node.type === 'claimBlock') {
      const attrs = node.attrs ?? {}
      const id =
        typeof attrs.claimId === 'string' && attrs.claimId.length > 0 ? attrs.claimId : undefined
      const text = typeof attrs.text === 'string' ? attrs.text.trim() : ''
      if (text.length > 0 && (!id || !seenIds.has(id))) {
        if (id) seenIds.add(id)
        collected.push({
          ...(id ? { id } : {}),
          text,
          passageIds: normalizeIdArray(attrs.passageIds),
          runIds: normalizeIdArray(attrs.runIds),
          proofIds: normalizeIdArray(attrs.proofIds),
        })
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child)
    }
  }

  walk(doc)
  return collected
}

/**
 * Counts how many text nodes in a TipTap JSON document still carry an `aiHighlight` mark.
 */
export function countAiHighlightsInDoc(doc: JSONContent | null | undefined): number {
  if (!doc) return 0
  let count = 0

  function walk(node: JSONContent): void {
    if (
      node.type === 'text' &&
      Array.isArray(node.marks) &&
      node.marks.some((mark) => mark.type === 'aiHighlight')
    ) {
      count++
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child)
    }
  }

  walk(doc)
  return count
}
