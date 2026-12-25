import { expect, it } from 'vitest'
import { measureImage } from '@/workers/image/metrics'
import { putImage } from '@/workers/image/store'
import { applyAdjustment, autoLevels } from '@/workers/image/tools'

it('stretches a muted picture without turning its colours garish', () => {
  const rgba = new Uint8ClampedArray(64 * 64 * 4)
  for (let i = 0; i < 64 * 64; i++) rgba.set(i % 64 < 32 ? [122, 90, 60, 255] : [138, 104, 68, 255], i * 4)
  const image = putImage({ width: 64, height: 64, rgba, hasAlpha: false, mime: 'image/png', bytes: 0 })
  const lowContrast = (): boolean => measureImage(image, null, null).findings.some((finding) => finding.id === 'exposure.low_contrast')
  expect(lowContrast()).toBe(true)
  applyAdjustment(image, autoLevels(image, null))
  const [r, g, b] = image.rgba
  expect(image.rgba[32 * 4]! - r!).toBeGreaterThan(16)
  expect(b! / r!).toBeGreaterThan(0.2)
  expect(g! / r!).toBeGreaterThan(0.6)
  expect(lowContrast()).toBe(false)
})

/** The `exposure.under` finding before and after auto levels, `grey` = value of a pixel by its column. */
function underLevelled(grey: (column: number) => number): unknown[] {
  const rgba = new Uint8ClampedArray(64 * 64 * 4)
  for (let i = 0; i < 64 * 64; i++) rgba.set([grey(i % 64), grey(i % 64), grey(i % 64), 255], i * 4)
  const image = putImage({ width: 64, height: 64, rgba, hasAlpha: false, mime: 'image/png', bytes: 0 })
  const under = (): unknown => measureImage(image, null, null).findings.find((finding) => finding.id === 'exposure.under')
  const before = under()
  applyAdjustment(image, autoLevels(image, null))
  return [before, under()]
}

it('brightens a dark picture to a normal exposure', () => {
  const [before, after] = underLevelled((column) => Math.round((column / 63) * 43))
  expect(before).toMatchObject({ autofix: 'auto-levels' })
  expect(after).toBeUndefined()
})

it('does not offer auto levels again when a picture stays too dark', () => {
  const [before, after] = underLevelled((column) => (column === 0 ? 60 : 2))
  expect(before).toMatchObject({ autofix: 'auto-levels' })
  expect(after).toMatchObject({ autofix: null })
})

it('keeps the shades of a dark picture in a strong colour', () => {
  const rgba = new Uint8ClampedArray(64 * 64 * 4)
  for (let i = 0; i < 64 * 64; i++) rgba.set(i % 64 < 32 ? [90, 8, 8, 255] : [120, 14, 12, 255], i * 4)
  const image = putImage({ width: 64, height: 64, rgba, hasAlpha: false, mime: 'image/png', bytes: 0 })
  applyAdjustment(image, autoLevels(image, null))
  expect(image.rgba[0]).toBeGreaterThan(120)
  expect(image.rgba[32 * 4]).toBeGreaterThan(image.rgba[0]! + 20)
})
