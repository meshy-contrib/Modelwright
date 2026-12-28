import { describe, expect, it } from 'vitest'
import { ImageLayers, TILE } from '@/viewer/paint/layers'

describe('ImageLayers', () => {
  const picture = (width: number, height: number): Uint8Array => {
    const base = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) base.set([10 + (i % 7), 60, 200, 255 - (i % 3)], i * 4)
    return base
  }
  const same = (a: Uint8Array, b: Uint8Array): boolean => a.every((v, i) => v === b[i])
  const rgbAt = (layers: ImageLayers, texel: number): number[] => [...layers.work.subarray(texel * 4, texel * 4 + 3)]

  it('takes one stroke as one step for cancel, undo and redo, and leaves alpha alone', () => {
    const base = picture(200, 150)
    const layers = new ImageLayers(200, 150, base)
    const snapshot = new Uint8Array(base)

    layers.beginStroke()
    layers.healAt(5 * 200 + 5, 1, 255, 0, 0)
    layers.compositePending()
    expect(layers.work[(5 * 200 + 5) * 4]).toBe(255)
    layers.composite(layers.cancelStroke())
    expect(same(layers.work, snapshot)).toBe(true)
    expect(layers.hasEdits).toBe(false)

    layers.beginStroke()
    layers.healAt(5 * 200 + 5, 1, 255, 0, 0)
    layers.healAt(5 * 200 + 5, 0.5, 0, 0, 0) // a weaker dab of the same stroke changes nothing
    layers.paintAt(100 * 200 + 130, 0.5, 0, 255, 0)
    const record = layers.commitStroke()
    expect(record).not.toBeNull()
    layers.composite(record!.after.keys())
    const painted = new Uint8Array(layers.work)
    expect(rgbAt(layers, 5 * 200 + 5)).toEqual([255, 0, 0])
    // half strength of pure green over (10 + i % 7, 60, 200)
    expect(painted[(100 * 200 + 130) * 4 + 1]).toBe(Math.round(60 + (255 - 60) * (128 / 255)))
    for (let i = 3; i < painted.length; i += 4) expect(painted[i]).toBe(snapshot[i])
    expect(same(base, snapshot)).toBe(true)

    layers.composite(layers.restore(record!.before))
    expect(same(layers.work, snapshot)).toBe(true)
    layers.composite(layers.restore(record!.after))
    expect(same(layers.work, painted)).toBe(true)
  })

  it('does not count a stroke that changes nothing', () => {
    const layers = new ImageLayers(64, 64, picture(64, 64))
    layers.beginStroke()
    expect(layers.commitStroke()).toBeNull()
    layers.beginStroke()
    layers.eraseAt(10, 1)
    expect(layers.commitStroke()).toBeNull()
  })

  it('fades both layers back to the base when erasing', () => {
    const base = picture(64, 64)
    const layers = new ImageLayers(64, 64, base)
    layers.beginStroke()
    layers.healAt(70, 1, 250, 250, 250)
    layers.paintAt(71, 1, 1, 2, 3)
    layers.composite(layers.commitStroke()!.after.keys())
    layers.beginStroke()
    layers.eraseAt(70, 1)
    layers.eraseAt(71, 1)
    layers.composite(layers.commitStroke()!.after.keys())
    expect(same(layers.work, base)).toBe(true)
  })

  it('shows a fill over what was painted there before', () => {
    const base = picture(64, 64)
    const layers = new ImageLayers(64, 64, base)
    layers.beginStroke()
    layers.paintAt(70, 1, 0, 255, 0)
    layers.paintAt(71, 1, 0, 255, 0)
    layers.composite(layers.commitStroke()!.after.keys())
    expect(rgbAt(layers, 70)).toEqual([0, 255, 0])

    layers.beginStroke()
    layers.healAt(70, 1, 200, 100, 50)
    layers.healAt(71, 0.5, 200, 100, 50)
    const record = layers.commitStroke()!
    layers.composite(record.after.keys())
    expect(rgbAt(layers, 70)).toEqual([200, 100, 50])
    // half a fill under half of the paint
    const filled = (was: number, fill: number): number => was + (fill - was) * (128 / 255)
    const half = (was: number, fill: number, paint: number): number => Math.round(filled(was, fill) + (paint - filled(was, fill)) * (Math.round(255 * (1 - 128 / 255)) / 255))
    expect(rgbAt(layers, 71)).toEqual([half(base[71 * 4]!, 200, 0), half(60, 100, 255), half(200, 50, 0)])

    layers.composite(layers.restore(record.before))
    expect(rgbAt(layers, 70)).toEqual([0, 255, 0])
    expect(rgbAt(layers, 71)).toEqual([0, 255, 0])
  })

  it('hands a save the changed texels as runs that rebuild the picture from the base', () => {
    const base = picture(200, 150)
    const layers = new ImageLayers(200, 150, base)
    layers.beginStroke()
    for (const texel of [0, 1, 2, 63, 64, 65, 199, 200, 149 * 200 + 199]) layers.paintAt(texel, 1, 250, 251, 252)
    layers.composite(layers.commitStroke()!.after.keys())
    const { runs, rgb } = layers.changes()
    expect(rgb.length / 3).toBe(9)
    const rebuilt = new Uint8Array(base)
    let cursor = 0
    for (let i = 0; i < runs.length; i += 2) {
      for (let t = runs[i]!; t < runs[i]! + runs[i + 1]!; t++) {
        rebuilt.set([rgb[cursor]!, rgb[cursor + 1]!, rgb[cursor + 2]!], t * 4)
        cursor += 3
      }
    }
    expect(same(rebuilt, layers.work)).toBe(true)
    // in row order, never overlapping
    for (let i = 2; i < runs.length; i += 2) expect(runs[i]!).toBeGreaterThanOrEqual(runs[i - 2]! + runs[i - 1]!)
  })

  it('lets a changed texel bleed two texels into the gutter and takes that back on undo', () => {
    const width = TILE * 2
    const base = picture(width, 8)
    const layers = new ImageLayers(width, 8, base)
    // texels x < 4 belong to a triangle, the rest is gutter
    const owners = new Uint8Array(width * 8)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) owners[y * width + x] = 1
    layers.owners = owners
    layers.beginStroke()
    layers.paintAt(3 * width + 3, 1, 9, 8, 7)
    const record = layers.commitStroke()!
    layers.composite(record.after.keys())
    const at = (x: number, y: number): number[] => rgbAt(layers, y * width + x)
    const baseAt = (x: number, y: number): number[] => [...base.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]
    expect(at(3, 3)).toEqual([9, 8, 7])
    expect(at(4, 3)).toEqual([9, 8, 7])
    expect(at(5, 3)).toEqual([9, 8, 7])
    expect(at(6, 3)).toEqual(baseAt(6, 3))
    // a neighbour with an owner keeps its colour
    expect(at(2, 3)).toEqual(baseAt(2, 3))
    layers.composite(layers.restore(record.before))
    expect(same(layers.work, base)).toBe(true)
    expect(layers.changes().rgb).toHaveLength(0)
  })
})
