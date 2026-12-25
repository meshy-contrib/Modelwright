import { describe, expect, it } from 'vitest'
import { putImage, putMask, undoLast } from '@/workers/image/store'
import { brushStroke } from '@/workers/image/tools'

describe('mask undo', () => {
  it('restores the alpha and the blend bits a brush stroke cleared', () => {
    const width = 21
    const height = 20
    const image = putImage({ width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(255), hasAlpha: false, mime: 'image/png', bytes: 0 })
    const mixed = new Uint8Array((width * height + 7) >> 3).fill(0b10110101)
    const alpha = new Uint8Array(width * height).fill(255)
    const mask = putMask({ image, alpha, source: 'flood', refined: true, flood: { background: [255, 255, 255], mixed }, rawUncertainty: null, noSubject: false })
    const before = { mixed: mixed.slice(), alpha: alpha.slice() }
    brushStroke(image, mask, { points: new Float32Array([10, 10, 1]), radius: 4, hardness: 1, mode: 'erase' })
    expect(mask.alpha).not.toEqual(before.alpha)
    expect(mask.flood!.mixed).not.toEqual(before.mixed)
    undoLast(mask)
    expect(mask.alpha).toEqual(before.alpha)
    expect(mask.flood!.mixed).toEqual(before.mixed)
  })
})
