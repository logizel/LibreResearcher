import type { ApprovalViewProps } from '@libre/contracts'
import { Button, Label, Textarea } from '@libre/ui'
import { useState } from 'react'
import { parseStatement } from '../proofs/lean'
import { type StatementPayload, StatementPayloadSchema } from '../protocol'

/** Why Lean could not check this statement honestly, or null. */
export function statementProblem(text: string): string | null {
  try {
    parseStatement(text)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/**
 * `theorem` in the Assistant and the Inbox: the Lean statement, next to the sentence it stands for.
 * Lean checks the proof of exactly this text, so whether the text says the right thing is the one
 * question that only the researcher can answer.
 */
export function StatementReview({ approval, onRespond }: ApprovalViewProps) {
  const parsed = StatementPayloadSchema.safeParse(approval.payload)
  const [text, setText] = useState<string | null>(null)
  if (!parsed.success) return null
  const original: StatementPayload = parsed.data
  const statement = text ?? original.statement
  const changed = statement.trim() !== original.statement.trim()
  const problem = statementProblem(statement)

  return (
    <div className="exp-statement-review flex flex-col gap-3">
      {original.claim && (
        <p className="m-0 text-sm leading-relaxed">
          It should say: <span className="font-medium">“{original.claim}”</span>
        </p>
      )}
      {original.writtenBy && (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm leading-relaxed">
          <div className="mb-0.5 text-xs font-medium text-muted-foreground">
            {original.writtenBy} wrote the Lean statement below. Read back by a model that did not
            see your sentence, it says:
          </div>
          <p className="m-0 whitespace-pre-wrap">
            {original.readBack ?? 'No model could read it back. Read the Lean text yourself.'}
          </p>
        </div>
      )}
      <Label className="flex flex-col gap-1 text-xs font-medium">
        Lean statement
        <Textarea
          value={statement}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          className="min-h-40 font-mono text-xs"
        />
      </Label>
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">{original.note}</p>
      {problem && (
        <p role="alert" className="m-0 text-xs text-danger">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          disabled={problem !== null}
          onClick={() =>
            onRespond(
              changed
                ? { decision: 'edited', value: { ...original, statement: statement.trim() } }
                : { decision: 'approved' },
            )
          }
        >
          {changed ? 'Approve my changes and look for a proof' : 'Approve and look for a proof'}
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() =>
            onRespond({ decision: 'rejected', reason: 'The statement is not what I mean' })
          }
        >
          Reject
        </Button>
      </div>
    </div>
  )
}
