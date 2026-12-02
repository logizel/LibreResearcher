import { cleanup, render, screen } from '@testing-library/react'
import { HashRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { AppShell } from '../src/index'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

const nav = [
  { label: 'Projects', path: '/projects' },
  { label: 'Literature', path: '/literature' },
]

describe('AppShell', () => {
  it('renders nav links and children inside a HashRouter', () => {
    window.location.hash = '#/literature'
    render(
      <HashRouter>
        <AppShell nav={nav}>
          <p>screen body</p>
        </AppShell>
      </HashRouter>,
    )

    expect(screen.getByText('screen body')).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Projects', 'Literature'])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['#/projects', '#/literature'])
    expect(screen.getByRole('link', { name: 'Literature' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('link', { name: 'Projects' }).getAttribute('aria-current')).toBeNull()
  })
})
