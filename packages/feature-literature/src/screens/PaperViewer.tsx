import type { Passage } from '@libre/contracts'
import { Badge, Button, Card, Icon, LoadingState, useFeatureCall } from '@libre/ui'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import * as pdfjs from 'pdfjs-dist'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { highlightBox } from '../pdf/highlight'
import { pdfWorkerUrl } from '../pdf/worker'
import type { PaperAnswer, PdfAnswer } from '../types'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

/** PDF.js reads its helper files from `pdfjs/` beside the page. */
const here = (folder: string) => new URL(`pdfjs/${folder}/`, document.baseURI).href

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Zoom steps, as a share of the viewer's width. 1 fits the page to the width. */
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const FIT = ZOOMS.indexOf(1)

function PdfPage({
  doc,
  pageNumber,
  passage,
  zoom,
}: {
  doc: PDFDocumentProxy
  pageNumber: number
  passage?: Passage
  zoom: number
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
        // The canvas is drawn larger than it shows, then scaled down by CSS to the viewer's
        // width, so text stays sharp on high-density screens and when zoomed in.
        const density = Math.min(window.devicePixelRatio || 1, 2)
        const scale = Math.min(5, 1.75 * density * Math.max(1, zoom))
        const viewport = page.getViewport({ scale })
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        task = page.render({ canvas, viewport })
        return task.promise
      })
      .catch((e) => {
        if (!cancelled && !(e instanceof Error && e.name === 'RenderingCancelledException')) {
          setError(messageOf(e))
        }
      })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [doc, pageNumber, zoom])

  useEffect(() => {
    if (target) {
      pageRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
    }
  }, [target])

  const box = target && passage?.bbox && size ? highlightBox(passage.bbox, size) : null

  return (
    <div
      ref={pageRef}
      data-page={pageNumber}
      className="relative mx-auto shrink-0 overflow-hidden rounded-sm bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25),0_8px_24px_rgba(0,0,0,0.18)]"
      style={{
        width: `${zoom * 100}%`,
        aspectRatio: size ? `${size[0]} / ${size[1]}` : '1 / 1.294',
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      {box && (
        <div
          className="lit-viewer__highlight pointer-events-none absolute rounded-sm bg-yellow-300/45 mix-blend-multiply ring-2 ring-yellow-500/70 transition-all"
          style={{
            left: box.left,
            top: box.top,
            width: box.width,
            height: box.height,
          }}
        />
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/90">
          <p className="p-4 text-center text-sm text-destructive">{error}</p>
        </div>
      )}
    </div>
  )
}

/**
 * One paper: its title and details, then its PDF with the passage highlighted. A paper with no PDF
 * shows its abstract, which is the passage evidence cites for it.
 */
export function PaperViewer() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const passageId = params.get('passage') ?? undefined
  const { data, error, loading } = useFeatureCall<PaperAnswer>(
    'literature',
    'paper.get',
    { paperId: id, passageId },
    { topics: ['papers'] },
  )
  const paper = data?.paper

  return (
    <section className="lit-viewer mx-auto flex w-full max-w-5xl flex-col gap-5">
      <nav className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link to="/literature/papers" className="transition-colors hover:text-foreground">
          Papers
        </Link>
        <span aria-hidden>/</span>
        <span className="truncate">{paper?.title ?? 'Paper'}</span>
      </nav>

      {paper && (
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold leading-snug tracking-tight">{paper.title}</h1>
          <p className="text-sm text-muted-foreground">
            {[
              paper.authors.slice(0, 3).join(', ') + (paper.authors.length > 3 ? ' et al.' : ''),
              paper.year,
              paper.venue,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </header>
      )}

      {error && (
        <Card>
          <div className="p-4" role="alert">
            <p className="text-danger">{error}</p>
          </div>
        </Card>
      )}
      {!data && loading && <LoadingState label="Opening the paper" />}

      {data && !data.hasPdf && <AbstractView answer={data} />}
      {data?.hasPdf && <PdfView paperId={id} passageId={passageId} />}
    </section>
  )
}

/** A paper without a PDF: its abstract, highlighted when it is the cited passage. */
function AbstractView({ answer }: { answer: PaperAnswer }) {
  const cited = answer.passage?.page === 0
  return (
    <div className="flex flex-col gap-3">
      <div
        role="alert"
        className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground"
      >
        No PDF is stored for this paper, so evidence cites its abstract.
      </div>
      {answer.paper.abstract ? (
        <article
          className={
            cited
              ? 'rounded-xl border border-primary/40 bg-primary/5 p-5'
              : 'rounded-xl border border-border bg-card p-5'
          }
        >
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Abstract{cited ? ' · cited passage' : ''}
          </h2>
          <p className="text-sm leading-relaxed">{answer.paper.abstract}</p>
        </article>
      ) : (
        <p className="text-sm text-muted-foreground">This paper has no abstract either.</p>
      )}
    </div>
  )
}

/** The PDF, read through `pdf.get`: every page drawn, the passage's page scrolled to. */
function PdfView({ paperId, passageId }: { paperId: string; passageId?: string }) {
  const { data, error, loading } = useFeatureCall<PdfAnswer>(
    'literature',
    'pdf.get',
    { paperId, passageId },
    { topics: ['papers'] },
  )
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [zoomIndex, setZoomIndex] = useState(FIT)
  const zoom = ZOOMS[zoomIndex] ?? 1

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
  // The page most in view, so the badge follows the reader's scrolling.
  const pagesRef = useRef<HTMLDivElement>(null)
  const [visiblePage, setVisiblePage] = useState<number | null>(null)
  useEffect(() => {
    const root = pagesRef.current
    if (!doc || !root || typeof IntersectionObserver === 'undefined') return
    const ratios = new Map<number, number>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          ratios.set(Number((e.target as HTMLElement).dataset.page), e.intersectionRatio)
        }
        let best: number | null = null
        let bestRatio = 0
        for (const [page, ratio] of ratios) {
          if (ratio > bestRatio) {
            best = page
            bestRatio = ratio
          }
        }
        if (best !== null) setVisiblePage(best)
      },
      { threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
    )
    for (const el of root.querySelectorAll('[data-page]')) observer.observe(el)
    return () => observer.disconnect()
  }, [doc])

  return (
    <div className="flex flex-col gap-4">
      {(error ?? loadError) && (
        <Card>
          <div className="p-4" role="alert">
            <p className="text-danger">{error ?? loadError}</p>
          </div>
        </Card>
      )}

      {!data && loading && <LoadingState label="Opening the PDF" />}

      {doc && (
        <div className="flex flex-col gap-3">
          <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background/90 px-3 py-1.5 backdrop-blur">
            <Badge variant="muted">
              Page {visiblePage ?? passage?.page ?? 1} of {doc.numPages}
            </Badge>
            {passage && (
              <span className="flex min-w-0 flex-1 items-center gap-2 truncate text-xs text-muted-foreground">
                <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                <span className="truncate">
                  Highlighting:{' '}
                  {passage.text.length > 60 ? `${passage.text.slice(0, 60)}…` : passage.text}
                </span>
              </span>
            )}
            <fieldset
              className="m-0 ml-auto flex items-center gap-0.5 border-0 p-0"
              aria-label="Zoom"
            >
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Zoom out"
                disabled={zoomIndex === 0}
                onClick={() => setZoomIndex(zoomIndex - 1)}
              >
                <Icon.ZoomOut />
              </Button>
              <button
                type="button"
                onClick={() => setZoomIndex(FIT)}
                title="Fit to width"
                className="w-12 rounded text-center text-xs tabular-nums text-muted-foreground hover:text-foreground"
              >
                {Math.round(zoom * 100)}%
              </button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Zoom in"
                disabled={zoomIndex === ZOOMS.length - 1}
                onClick={() => setZoomIndex(zoomIndex + 1)}
              >
                <Icon.ZoomIn />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label="Fit to width"
                disabled={zoomIndex === FIT}
                onClick={() => setZoomIndex(FIT)}
              >
                <Icon.Maximize2 />
              </Button>
            </fieldset>
          </div>
          <div className="overflow-x-auto rounded-xl bg-muted/50 p-4 sm:p-6">
            <div ref={pagesRef} className="flex flex-col gap-6">
              {Array.from({ length: doc.numPages }, (_, index) => (
                <PdfPage
                  // biome-ignore lint/suspicious/noArrayIndexKey: pages are numbered, page number is identity
                  key={`page-${index + 1}`}
                  doc={doc}
                  pageNumber={index + 1}
                  passage={passage}
                  zoom={zoom}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default PaperViewer
