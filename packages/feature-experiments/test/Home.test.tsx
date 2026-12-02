// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Home } from '../src/screens/Home'

// How to test a screen: the first line of this file gives the test a browser page.
afterEach(cleanup)

describe('experiments home screen', () => {
  it('shows its title', () => {
    render(<Home />)
    expect(screen.getByRole('heading', { name: 'Experiments' })).toBeTruthy()
  })
})
