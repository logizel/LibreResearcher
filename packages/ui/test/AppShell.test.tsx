import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { HashRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AppShell,
  cn,
  SidebarBody,
  SidebarLink,
  SidebarSection,
  StatusDot,
  TabStrip,
} from '../src/index'

afterEach(() => {
  cleanup()
  window.location.hash = ''
})

describe('AppShell', () => {
  it('renders the sidebar, the tabs, the screen and the panel', () => {
    window.location.hash = '#/literature'
    render(
      <HashRouter>
        <AppShell
          controls={<button type="button">Toggle</button>}
          sidebar={
            <SidebarBody>
              <nav aria-label="Main">
                <SidebarLink to="/projects" label="Projects" />
                <SidebarLink to="/literature" label="Literature" />
              </nav>
            </SidebarBody>
          }
          tabs={<span>tabs here</span>}
          panel={<p>panel body</p>}
          panelOpen
        >
          <p>screen body</p>
        </AppShell>
      </HashRouter>,
    )

    expect(screen.getByText('screen body')).toBeTruthy()
    expect(screen.getByText('tabs here')).toBeTruthy()
    expect(screen.getByText('panel body')).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['Projects', 'Literature'])
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['#/projects', '#/literature'])
    expect(screen.getByRole('link', { name: 'Literature' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('link', { name: 'Projects' }).getAttribute('aria-current')).toBeNull()
  })

  it('moves the controls into the strip when the sidebar is closed', () => {
    render(
      <HashRouter>
        <AppShell
          controls={<button type="button">Toggle</button>}
          sidebar={<p>sidebar body</p>}
          sidebarOpen={false}
        >
          <p>screen body</p>
        </AppShell>
      </HashRouter>,
    )
    expect(screen.queryByText('sidebar body')).toBeNull()
    expect(screen.getByRole('button', { name: 'Toggle' })).toBeTruthy()
  })
})

describe('SidebarSection', () => {
  it('folds and unfolds its rows', () => {
    render(
      <SidebarSection title="Agents">
        <p>row</p>
      </SidebarSection>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Agents' }))
    expect(screen.queryByText('row')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Agents' }))
    expect(screen.getByText('row')).toBeTruthy()
  })
})

describe('TabStrip', () => {
  it('selects, closes and middle-click closes tabs', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(
      <TabStrip
        tabs={[
          { id: 'a', title: 'Literature' },
          { id: 'b', title: 'Writing' },
        ]}
        activeId="a"
        onSelect={onSelect}
        onClose={onClose}
      />,
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    fireEvent.click(screen.getByRole('tab', { name: 'Writing' }))
    expect(onSelect).toHaveBeenCalledWith('b')
    fireEvent.click(screen.getByRole('button', { name: 'Close Literature' }))
    expect(onClose).toHaveBeenCalledWith('a')
    fireEvent(
      screen.getByRole('tab', { name: 'Writing' }),
      new MouseEvent('auxclick', { bubbles: true, button: 1 }),
    )
    expect(onClose).toHaveBeenCalledWith('b')
  })
})

describe('StatusDot', () => {
  it('names its state for screen readers', () => {
    render(<StatusDot status="attention" />)
    expect(screen.getByRole('img', { name: 'Needs you' })).toBeTruthy()
  })
})

describe('cn', () => {
  it('lets a later class of the same kind win, and keeps the extra text sizes', () => {
    expect(cn('px-2 text-sm', 'px-4')).toBe('text-sm px-4')
    expect(cn('text-2xs', 'text-muted-foreground')).toBe('text-2xs text-muted-foreground')
  })
})
