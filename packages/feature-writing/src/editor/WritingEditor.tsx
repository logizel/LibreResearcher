import type { Claim, JobStatus, Paper, Passage, Proof, Run } from '@libre/contracts'
import { Button } from '@libre/ui'
import { EditorContent, type JSONContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useMemo, useRef } from 'react'
import { ClaimInserter } from './ClaimInserter'
import { ExhibitInserter } from './ExhibitInserter'
import {
  AiHighlight,
  ClaimBlock,
  ClaimEditorContext,
  countAiHighlightsInDoc,
  FigureBlock,
  TableBlock,
} from './extensions'

export interface WritingEditorProps {
  /** Changes only when a different section or version snapshot should replace editor contents. */
  docKey: string
  initialDoc: JSONContent
  editable: boolean
  claims: Claim[]
  passages: Passage[]
  runs: Run[]
  proofs?: Proof[]
  /** The papers of the cited passages, for the citation chips. */
  papers?: Paper[]
  selectedClaimId?: string | null
  verifyingClaimIds?: ReadonlySet<string>
  jobStatusByClaimId?: ReadonlyMap<string, JobStatus>
  onSelectClaim?: (claimId: string) => void
  onVerifyClaim?: (claimId: string) => void
  onDocChange(doc: JSONContent): void
}

export function WritingEditor({
  docKey,
  initialDoc,
  editable,
  claims,
  passages,
  runs,
  proofs,
  papers,
  selectedClaimId,
  verifyingClaimIds,
  jobStatusByClaimId,
  onSelectClaim,
  onVerifyClaim,
  onDocChange,
}: WritingEditorProps) {
  const onDocChangeRef = useRef(onDocChange)
  onDocChangeRef.current = onDocChange
  const loadedKeyRef = useRef(docKey)

  const claimsById = useMemo(() => new Map(claims.map((c) => [c.id, c])), [claims])
  const passagesById = useMemo(() => new Map(passages.map((p) => [p.id, p])), [passages])
  const runsById = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs])
  const proofsById = useMemo(() => new Map((proofs ?? []).map((p) => [p.id, p])), [proofs])
  const papersById = useMemo(() => new Map((papers ?? []).map((p) => [p.id, p])), [papers])

  const editor = useEditor({
    extensions: [StarterKit, ClaimBlock, TableBlock, FigureBlock, AiHighlight],
    content: initialDoc,
    editable,
    onUpdate: ({ editor: current }) => {
      onDocChangeRef.current(current.getJSON())
    },
  })

  useEffect(() => {
    if (!editor) return
    if (loadedKeyRef.current !== docKey) {
      loadedKeyRef.current = docKey
      editor.commands.setContent(initialDoc, { emitUpdate: false })
    }
  }, [editor, docKey, initialDoc])

  useEffect(() => {
    if (!editor) return
    if (editor.isEditable !== editable) {
      editor.setEditable(editable, false)
    }
  }, [editor, editable])

  const editorState = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      aiHighlightCount: countAiHighlightsInDoc(current.getJSON()),
      selectionHasAiHighlight: current.isActive('aiHighlight'),
      isParagraph: current.isActive('paragraph'),
      isH1: current.isActive('heading', { level: 1 }),
      isH2: current.isActive('heading', { level: 2 }),
      isBold: current.isActive('bold'),
      isItalic: current.isActive('italic'),
      isCode: current.isActive('code'),
      isBulletList: current.isActive('bulletList'),
      isOrderedList: current.isActive('orderedList'),
    }),
  })

  const aiHighlightCount = editorState?.aiHighlightCount ?? 0
  const selectionHasAiHighlight = editorState?.selectionHasAiHighlight ?? false

  const acceptSelectedAiText = () => {
    if (!editor || !editable) return
    editor.chain().focus().extendMarkRange('aiHighlight').unsetMark('aiHighlight').run()
  }

  const acceptAllAiText = () => {
    if (!editor || !editable) return
    const markType = editor.schema.marks.aiHighlight
    if (!markType) return
    const tr = editor.state.tr.removeMark(0, editor.state.doc.content.size, markType)
    editor.view.dispatch(tr)
  }

  return (
    <ClaimEditorContext.Provider
      value={{
        claimsById,
        passagesById,
        runsById,
        papersById,
        proofsById,
        selectedClaimId,
        verifyingClaimIds,
        jobStatusByClaimId,
        onSelectClaim,
        onVerifyClaim,
      }}
    >
      <div className="wr-editor">
        <div className="wr-toolbar" role="toolbar" aria-label="Formatting toolbar">
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isParagraph ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().setParagraph().run()}
          >
            Paragraph
          </Button>
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isH1 ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            H1
          </Button>
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isH2 ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            H2
          </Button>
          <span className="wr-toolbar__sep" aria-hidden="true" />
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isBold ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            Bold
          </Button>
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isItalic ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            Italic
          </Button>
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isCode ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleCode().run()}
          >
            Code
          </Button>
          <span className="wr-toolbar__sep" aria-hidden="true" />
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isBulletList ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            Bullet list
          </Button>
          <Button
            disabled={!editable || !editor}
            variant={editorState?.isOrderedList ? 'primary' : 'default'}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            Ordered list
          </Button>
          <span className="wr-toolbar__sep" aria-hidden="true" />
          <Button disabled={!editable || !selectionHasAiHighlight} onClick={acceptSelectedAiText}>
            Accept selection
          </Button>
          <Button
            disabled={!editable || aiHighlightCount === 0}
            variant={aiHighlightCount > 0 ? 'primary' : 'default'}
            onClick={acceptAllAiText}
          >
            Accept AI text{aiHighlightCount > 0 ? ` (${aiHighlightCount})` : ''}
          </Button>
          <span className="wr-toolbar__sep" aria-hidden="true" />
          <ClaimInserter
            runs={runs}
            proofs={proofs}
            disabled={!editable || !editor}
            onInsert={(claim) =>
              editor
                ?.chain()
                .focus()
                .insertContent({ type: 'claimBlock', attrs: { ...claim, status: 'unchecked' } })
                .run()
            }
          />
          <ExhibitInserter
            runs={runs}
            disabled={!editable || !editor}
            onInsert={(exhibit) => editor?.chain().focus().insertContent(exhibit).run()}
          />
        </div>
        <div className="wr-editor-surface">
          <EditorContent editor={editor} />
        </div>
      </div>
    </ClaimEditorContext.Provider>
  )
}
