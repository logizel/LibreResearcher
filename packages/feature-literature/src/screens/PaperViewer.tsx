import type { Passage } from '@libre/contracts'
import { Badge, Card, LoadingState, useFeatureCall } from '@libre/ui'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import * as pdfjs from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { highlightBox } from '../pdf/highlight'
import { pdfWorkerUrl } from '../pdf/worker'
import type { PdfAnswer } from '../types'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

/** PDF.js reads its helper files from `pdfjs/` beside the page. */
const here = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function PdfPage({
  doc,
  pageNumber,
  passage,
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  passage?: Passage
}) {
  const pageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<[number, number] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const target = passage?.page === pageNumber

  useEffect(() => {
    let cancelled = false
    let task: ReturnType<PDFPageProxy['render']> | undefined
    doc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled) return
        const base = page.getViewport({ scale: 1 })
        setSize([base.width, base.height])
        const canvas = canvasRef.current
        if (!canvas) return
        const viewport = page.getViewport({ scale: 1.5 })
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        task = page.render({ canvas, viewport })
        return task.promise
      })
      .catch((e) => {
        if (!cancelled) setError(messageOf(e))
      })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, pageNumber])

  useEffect(() => {
    if (target) {
      pageRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    }
  }, [target])

  const box = target && passage?.bbox && size ? highlightBox(passage.bbox, size) : null

  return (
    <div
      ref={pageRef}
      className="flex flex-col items-center gap-4 mb-8 border border-border rounded-xl bg-surface p-2 shadow-sm transition-all"
    >
      <div className="relative w-full max-w-2xl rounded-lg border border-border overflow-hidden shadow-inner">
        <canvas ref={canvasRef} />
        {box && (
          <div
            className="lit-viewer__highlight absolute bg-primary/30 border border-primary/50 pointer-events-none transition-all"
            style={{
              left: box.left,
              top: box.top,
              width: box.width,
              height: box.height,
            }}
          />
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/90 backdrop-blur-sm">
            <p className="text-danger text-center p-4">{error}</p>
          </div>
        )}
      </div>
    </div>
  )
}

/** The PDF viewer. Reads the PDF through `pdf.get`, draws pages, highlights passages. */
export function PaperViewer() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const passageId = params.get('passage') ?? undefined
  const { data, error, loading } = useFeatureCall<PdfAnswer>(
    'literature',
    'pdf.get',
    { paperId: id, passageId },
    { topics: ['papers'] },
  )
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!data) return
    let cancelled = false
    setDoc(null)
    setLoadError(null)
    pdfjs
      .getDocument({
        data: data.data,
        wasmUrl: here('wasm'),
        cMapUrl: here('cmaps'),
        standardFontDataUrl: here('standard_fonts'),
        iccUrl: here('iccs'),
      })
      .promise.then(
        (loaded) => {
          if (!cancelled) setDoc(loaded)
        },
        (e) => {
          if (!cancelled) setLoadError(messageOf(e))
        },
      )
    return () => {
      cancelled = true
    }
  }, [data])

  const passage = data?.passage

  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Link
          to="/literature/papers"
          className="text-text-muted hover:text-primary transition-colors"
        >
          ← Papers
        </Link>
        <span className="w-1 h-1 rounded-full bg-border" />
        <span className="text-sm text-text-muted font-medium">Paper {id}</span>
      </div>

      {(error ?? loadError) && (
        <Card>
          <div className="p-4" role="alert">
            <p className="text-danger">{error ?? loadError}</p>
          </div>
        </Card>
      )}

      {!data &&
        (loading ? (
          <LoadingState label="Opening the PDF" />
        ) : (
          <p className="text-text-muted">No PDF.</p>
        ))}

      {doc && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4">
            <Badge variant="muted">
              Page {passage?.page ?? 1} of {doc.numPages}
            </Badge>
            {passage && (
              <div className="flex items-center gap-2 text-xs text-text-muted">
                <span className="w-1 h-1 rounded-full bg-primary" />
                Highlighting:{' '}
                {passage.text.length > 40 ? `${passage.text.slice(0, 40)}…` : passage.text}
              </div>
            )}
          </div>
          <div className="flex flex-col gap-4">
            {Array.from({ length: doc.numPages }, (_, index) => (
              <PdfPage
                // biome-ignore lint/suspicious/noArrayIndexKey: pages are numbered, page number is identity
                key={`page-${index + 1}`}
                doc={doc}
                pageNumber={index + 1}
                passage={passage}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

export default PaperViewer
