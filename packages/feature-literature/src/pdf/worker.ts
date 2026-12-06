import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/**
 * The PDF.js worker, bundled by Vite. It lives in its own module so tests can replace it without
 * touching the `?url` import.
 */
export const pdfWorkerUrl = workerUrl
