// Windows opens a device for Aux, Con, Nul, Prn, Com0-9 and Lpt0-9 in any folder and with any extension.
import { describe, expect, it } from 'vitest'
import { assignSlugs, isDeviceName, uniqueSlug } from '@shared/naming'

describe('device names', () => {
  it('recognises Windows device names in any case', () => {
    for (const name of ['Aux', 'aux', 'AUX', 'Con', 'Nul', 'Prn', 'Com0', 'Com1', 'COM9', 'Lpt0', 'lpt9']) expect(isDeviceName(name), name).toBe(true)
    for (const name of ['Auxiliary', 'Aux01', 'Cone', 'Null', 'Print', 'Com', 'Com10', 'Lpt', 'Lpt12', 'Rock', '']) expect(isDeviceName(name), name).toBe(false)
  })

  it('gives a device name the first free number', () => {
    const free = (): boolean => false
    expect(uniqueSlug('Aux', free)).toBe('Aux01')
    expect(uniqueSlug('aux', free)).toBe('Aux01')
    expect(uniqueSlug('con', free)).toBe('Con01')
    expect(uniqueSlug('Nul', free)).toBe('Nul01')
    expect(uniqueSlug('Prn', free)).toBe('Prn01')
    expect(uniqueSlug('Com1', free)).toBe('Com101')
    expect(uniqueSlug('Lpt9', free)).toBe('Lpt901')
    expect(uniqueSlug('Aux', (candidate) => candidate.toLowerCase() === 'aux01')).toBe('Aux02')
    expect(uniqueSlug('Auxiliary', free)).toBe('Auxiliary')
    expect(uniqueSlug('Cone', free)).toBe('Cone')
  })

  it('asks for the original spelling before the numbered one', () => {
    const asked: string[] = []
    uniqueSlug('Aux', (candidate) => {
      asked.push(candidate)
      return false
    })
    expect(asked).toEqual(['Aux', 'Aux01'])
  })

  it('numbers suggested device names and keeps typed ones', () => {
    expect(assignSlugs([{ slug: 'Aux', typed: false }, { slug: 'Aux', typed: false }, { slug: 'Rock', typed: false }])).toEqual([
      { slug: 'Aux01', clash: false },
      { slug: 'Aux02', clash: false },
      { slug: 'Rock', clash: false }
    ])
    expect(assignSlugs([{ slug: 'Con', typed: true }])).toEqual([{ slug: 'Con', clash: false }])
  })
})
