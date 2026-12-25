import { expect, it } from 'vitest'
import type { ViewSlot } from '@shared/domain/image'
import { putImage } from '@/workers/image/store'
import type { StoredImage } from '@/workers/image/store'
import { checkViewSet } from '@/workers/image/views'

/** A square canvas with a centred box, sizes in pixels. */
function boxOn(canvas: number, w: number, h: number): StoredImage {
  const rgba = new Uint8ClampedArray(canvas * canvas * 4)
  for (let y = (canvas - h) >> 1; y < (canvas + h) >> 1; y++) for (let x = (canvas - w) >> 1; x < (canvas + w) >> 1; x++) rgba.set([120, 80, 60, 255], (y * canvas + x) * 4)
  return putImage({ width: canvas, height: canvas, rgba, hasAlpha: true, mime: 'image/png', bytes: 0 })
}

it('reports a picture used in several views once per view', () => {
  const image = putImage({ width: 16, height: 16, rgba: new Uint8ClampedArray(16 * 16 * 4).fill(200), hasAlpha: false, mime: 'image/png', bytes: 0 })
  const slots: ViewSlot[] = ['front', 'left', 'back', 'right']
  const findings = checkViewSet(slots.map((slot) => ({ slot, image, mask: null })), 'independent', null)
  expect(findings.filter((finding) => finding.id === 'multiview.duplicate').map((finding) => finding.view).sort()).toEqual(['back', 'left', 'right'])
})

it('compares the heights of views as shares of their canvas', () => {
  const heights = (front: StoredImage, left: StoredImage): unknown[] =>
    checkViewSet([{ slot: 'front', image: front, mask: null }, { slot: 'left', image: left, mask: null }], 'independent', null)
      .filter((finding) => finding.id === 'multiview.height_mismatch')
      .map((finding) => [finding.view, finding.value])
  // a car from the front and from the side, both at 80 % of the canvas
  expect(heights(boxOn(100, 80, 80), boxOn(200, 160, 64))).toEqual([['left', 0.4286]])
  expect(heights(boxOn(100, 32, 32), boxOn(200, 160, 64))).toEqual([])
})
