import type { Passage } from '@libre/contracts'
import { useFeatureCall } from '@libre/ui'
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
    if (target) pageRef.current?.scrollIntoView?.({ block: 'start' })
  }, [target])

  const box = target && passage?.bbox && size ? highlightBox(passage.bbox, size) : null

  return (
    <div className="lit-viewer__page" ref={pageRef}>
      <canvas ref={canvasRef} />
      {box && <div className="lit-viewer__highlight" style={box} />}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

/**
 * The PDF viewer. It reads the PDF through `pdf.get`, draws each page, and when the URL carries
 * `?passage=` it scrolls to that page and highlights the passage box.
 */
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
    <section className="lit-viewer">
      <p>
        <Link to="/literature/papers">← Papers</Link>
      </p>
      {(error ?? loadError) && <p role="alert">{error ?? loadError}</p>}
      {!data && <p>{loading ? 'Loading…' : 'No PDF.'}</p>}
      {doc && (
        <>
          <p>
            Page {passage?.page ?? 1} of {doc.numPages}
          </p>
          {Array.from({ length: doc.numPages }, (_, index) => (
            // A page list never reorders, so the page number is the identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed page list
            <PdfPage key={`page-${index + 1}`} doc={doc} pageNumber={index + 1} passage={passage} />
          ))}
        </>
      )}
    </section>
  )
}

export default PaperViewer
