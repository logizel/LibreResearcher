import type { LibreApi } from '../shared/api'

declare global {
  interface Window {
    libre: LibreApi
  }
}
