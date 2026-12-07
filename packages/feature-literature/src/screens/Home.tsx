import { Card } from '@libre/ui'
import { Link } from 'react-router'

/** Landing page for the literature area. */
export function Home() {
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text">Literature</h1>
        <p className="text-text-muted">Search, collect, screen, and read papers for your review.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <ScreenCard
          to="/literature/papers"
          label="Papers"
          description="Search progress, PDFs, and include/exclude decisions."
          icon="📄"
        />
        <ScreenCard
          to="/literature/screening"
          label="Screening"
          description="Agent suggestions with reasons. You decide."
          icon="🔍"
        />
        <ScreenCard
          to="/literature/evidence"
          label="Evidence"
          description="Method, dataset, metric, result — each linked to its passage."
          icon="📊"
        />
        <ScreenCard
          to="/literature/chat"
          label="Ask the library"
          description="Questions answered only from your papers, with sources."
          icon="💬"
        />
      </div>
    </section>
  )
}

function ScreenCard({
  to,
  label,
  description,
  icon,
}: {
  to: string
  label: string
  description: string
  icon: string
}) {
  return (
    <Link to={to} aria-label={label} className="block group">
      <Card className="hover:border-primary/50 transition-colors">
        <div className="p-5">
          <div className="text-2xl mb-3" aria-hidden="true">
            {icon}
          </div>
          <h3 className="font-semibold text-text">{label}</h3>
          <p className="text-sm text-text-muted">{description}</p>
        </div>
      </Card>
    </Link>
  )
}
