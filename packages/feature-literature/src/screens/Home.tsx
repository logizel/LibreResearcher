import { Link } from 'react-router'

/** Landing page for the literature area. */
export function Home() {
  return (
    <section className="lit-home">
      <h1>Literature</h1>
      <ul>
        <li>
          <Link to="/literature/papers">Papers</Link> — search progress, PDFs and decisions.
        </li>
        <li>
          <Link to="/literature/screening">Screening</Link> — include or exclude with reasons.
        </li>
        <li>
          <Link to="/literature/evidence">Evidence</Link> — method, dataset, metric and result.
        </li>
      </ul>
    </section>
  )
}
