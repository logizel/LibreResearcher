import {
  appRoutes,
  type Claim,
  type JobStatus,
  type Paper,
  type Passage,
  type Run,
} from '@libre/contracts'
import { Button } from '@libre/ui'
import {
  type JSONContent,
  Mark,
  mergeAttributes,
  Node,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from '@tiptap/react'
import { createContext, useContext } from 'react'
import { Link, useInRouterContext } from 'react-router'
import { passageLabel, runLabel } from '../cite'
import { renderHighlightedClaimText } from '../screens/VerificationInspector'

export interface WritingClaimInput {
  id?: string
  text: string
  passageIds: string[]
  runIds: string[]
}

export interface ClaimEditorContextValue {
  claimsById: ReadonlyMap<string, Claim>
  passagesById: ReadonlyMap<string, Passage>
  runsById: ReadonlyMap<string, Run>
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
  } = useContext(ClaimEditorContext)
  const inRouter = useInRouterContext()
  const claimId = typeof node.attrs.claimId === 'string' ? node.attrs.claimId : null
  const syncedClaim = claimId ? claimsById.get(claimId) : undefined

  const text = syncedClaim?.text ?? (typeof node.attrs.text === 'string' ? node.attrs.text : '')
  const passageIds = syncedClaim?.passageIds ?? normalizeIdArray(node.attrs.passageIds)
  const runIds = syncedClaim?.runIds ?? normalizeIdArray(node.attrs.runIds)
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
        {passageIds.length === 0 && runIds.length === 0 && (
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
