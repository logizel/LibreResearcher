import { Alert } from '@libre/ui'

/** An error under a form or a button: the same callout the feature screens use. */
export function ErrorNote({ message }: { message: string | null }) {
  if (message === null) return null
  return <Alert variant="error">{message}</Alert>
}
