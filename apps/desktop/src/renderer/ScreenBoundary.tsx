import { Component, type ReactNode } from 'react'
import { ErrorNote } from './ErrorNote'

/** Keeps an error in one area's screen inside that screen, so the rest of the app still works. */
export class ScreenBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null }

  static getDerivedStateFromError(e: unknown) {
    return { message: e instanceof Error ? e.message : String(e) }
  }

  override render() {
    const { message } = this.state
    if (message === null) return this.props.children
    return <ErrorNote message={`This screen failed: ${message}`} />
  }
}
