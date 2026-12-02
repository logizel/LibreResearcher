import { Button } from '@libre/ui'

/** Asked before a key is stored on a computer without secure key storage. */
export function WeakStorageQuestion({
  onStore,
  onCancel,
}: {
  onStore: () => void
  onCancel: () => void
}) {
  return (
    <div className="app-warning" role="alert">
      <p>
        This computer has no secure key storage. The key would be saved without real encryption, so
        anyone who can read your files could read it. Nothing has been saved yet.
      </p>
      <div className="app-row">
        <Button variant="danger" onClick={onStore}>
          Store it anyway
        </Button>
        <Button onClick={onCancel}>Do not store it</Button>
      </div>
    </div>
  )
}
