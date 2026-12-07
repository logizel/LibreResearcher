import { describe, expect, it } from 'vitest'
import { arrive, closeTab, neighbour, noTabs, type TabsState } from '../src/renderer/shell/tabs'

const paths = (s: TabsState) => s.tabs.map((t) => t.path)
const active = (s: TabsState) => s.tabs.find((t) => t.id === s.activeId)?.path

describe('tabs', () => {
  it('opening adds a tab after the active one, or switches to the open one', () => {
    let s = arrive(noTabs, '/literature', { kind: 'open' })
    s = arrive(s, '/writing', { kind: 'open' })
    expect(paths(s)).toEqual(['/literature', '/writing'])
    expect(active(s)).toBe('/writing')

    s = arrive(s, '/literature', { kind: 'open' })
    expect(paths(s)).toEqual(['/literature', '/writing'])
    expect(active(s)).toBe('/literature')

    s = arrive(s, '/ideas', { kind: 'open' })
    expect(paths(s)).toEqual(['/literature', '/ideas', '/writing'])
  })

  it('"new tab" always adds one', () => {
    let s = arrive(noTabs, '/literature', { kind: 'open' })
    s = arrive(s, '/literature', { kind: 'open', newTab: true })
    expect(paths(s)).toEqual(['/literature', '/literature'])
  })

  it('a link inside a screen moves the active tab, like a browser', () => {
    let s = arrive(noTabs, '/literature', { kind: 'open' })
    s = arrive(s, '/writing', { kind: 'open' })
    s = arrive(s, '/writing?section=2', null)
    expect(paths(s)).toEqual(['/literature', '/writing?section=2'])
    // Back to an address another tab has: that tab becomes active, no duplicate.
    s = arrive(s, '/literature', null)
    expect(paths(s)).toEqual(['/literature', '/writing?section=2'])
    expect(active(s)).toBe('/literature')
  })

  it('selecting makes that tab active', () => {
    let s = arrive(noTabs, '/a', { kind: 'open' })
    s = arrive(s, '/b', { kind: 'open' })
    const first = s.tabs[0]?.id ?? ''
    s = arrive(s, '/a', { kind: 'select', id: first })
    expect(s.activeId).toBe(first)
  })

  it('closing the active tab goes to its right neighbour, then the left; the last opens Projects', () => {
    let s = arrive(noTabs, '/a', { kind: 'open' })
    s = arrive(s, '/b', { kind: 'open' })
    s = arrive(s, '/c', { kind: 'open' })
    s = arrive(s, '/b', { kind: 'open' })
    const b = s.activeId ?? ''
    let r = closeTab(s, b)
    expect(r.goTo?.path).toBe('/c')
    expect(paths(r.state)).toEqual(['/a', '/c'])

    r = closeTab(r.state, r.state.activeId ?? '')
    expect(r.goTo?.path).toBe('/a')
    r = closeTab(r.state, r.state.activeId ?? '')
    expect(r.goTo).toEqual({ path: '/projects', intent: { kind: 'open' } })
    expect(r.state.tabs).toEqual([])
  })

  it('closing another tab keeps the active one and goes nowhere', () => {
    let s = arrive(noTabs, '/a', { kind: 'open' })
    s = arrive(s, '/b', { kind: 'open' })
    const r = closeTab(s, s.tabs[0]?.id ?? '')
    expect(r.goTo).toBeNull()
    expect(active(r.state)).toBe('/b')
  })

  it('neighbour wraps around', () => {
    let s = arrive(noTabs, '/a', { kind: 'open' })
    s = arrive(s, '/b', { kind: 'open' })
    expect(neighbour(s, 1)?.path).toBe('/a')
    expect(neighbour(s, -1)?.path).toBe('/a')
    expect(neighbour(noTabs, 1)).toBeNull()
  })
})
