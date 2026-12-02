export function ErrorNote({ message }: { message: string | null }) {
  if (message === null) return null
  return (
    <p className="app-error" role="alert">
      {message}
    </p>
  )
}
