// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { Home } from '../src/screens/Home'

// How to test a screen: the first line of this file gives the test a browser page.
afterEach(cleanup)

describe('literature home screen', () => {
  it('shows its title and links to the screens', () => {
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Literature' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Papers' })).toBeTruthy()
  })
})
