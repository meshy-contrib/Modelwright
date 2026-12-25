// A flood mask knows the background colour, so C = a·F + (1 − a)·B is solved per pixel. Model masks use a blur-fusion
// foreground estimate (after BiRefNet / Photoroom) at output resolution.

import type { PrepBackground } from '@shared/domain/image'
import { boxMean } from './ops/box'
import { bitGet } from './ops/morph'
import { resample } from './ops/resample'
import type { EdgeMode, Window } from './ops/resample'
import { flattened } from './pixels'
import type { FloodInfo, StoredImage } from './store'

export interface Cutout {
  image: StoredImage
  alpha: Uint8Array | null
  flood: FloodInfo | null
  estimated: boolean
}

type Fill = (y: number, x0: number, count: number, row: Float32Array) => void

/** `resample` with an area-average pre-reduction when the window shrinks 4× or more. */
function shrink(fill: Fill, srcW: number, srcH: number, ch: number, win: Window, dw: number, dh: number, edge: EdgeMode): Float32Array {
  const f = Math.floor(Math.min(win.w / dw, win.h / dh) / 2)
  if (f < 2) return resample(fill, srcW, srcH, ch, win, dw, dh, edge)
  const x0 = Math.min(srcW, Math.max(0, Math.floor(win.x)))
  const y0 = Math.min(srcH, Math.max(0, Math.floor(win.y)))
  const x1 = Math.min(srcW, Math.max(0, Math.ceil(win.x + win.w)))
  const y1 = Math.min(srcH, Math.max(0, Math.ceil(win.y + win.h)))
  if (x1 <= x0 || y1 <= y0) return resample(fill, srcW, srcH, ch, win, dw, dh, edge)
  const span = x1 - x0
  const rows = y1 - y0
  const iw = Math.ceil(span / f)
  const ih = Math.ceil(rows / f)
  const mid = new Float32Array(iw * ih * ch)
  const row = new Float32Array(span * ch)
  for (let y = 0; y < rows; y++) {
    fill(y0 + y, x0, span, row)
    const o = Math.floor(y / f) * iw * ch
    for (let x = 0; x < span; x++) {
      const d = o + Math.floor(x / f) * ch
      const s = x * ch
      for (let c = 0; c < ch; c++) mid[d + c] = mid[d + c]! + row[s + c]!
    }
  }
  for (let j = 0; j < ih; j++) {
    const nr = Math.min(f, rows - j * f)
    for (let i = 0; i < iw; i++) {
      const k = 1 / (nr * Math.min(f, span - i * f))
      const d = (j * iw + i) * ch
      for (let c = 0; c < ch; c++) mid[d + c] = mid[d + c]! * k
    }
  }
  return resample(
    (y, from, count, out) => {
      out.set(mid.subarray((y * iw + from) * ch, (y * iw + from + count) * ch))
    },
    iw,
    ih,
    ch,
    { x: (win.x - x0) / f, y: (win.y - y0) / f, w: win.w / f, h: win.h / f },
    dw,
    dh,
    edge
  )
}

/** Two passes of an alpha-weighted local mean, corrected by the compositing equation. Alpha 0..1, planes 0..255. */
function estimateForeground(planes: [Float32Array, Float32Array, Float32Array], alpha: Float32Array, w: number, h: number): void {
  const n = w * h
  const S = Math.max(w, h)
  const r1 = Math.max(3, Math.round((90 * S) / 1024) >> 1)
  const r2 = Math.max(1, Math.round((6 * S) / 1024) >> 1)
  const blurA1 = boxMean(alpha, w, h, r1)
  const blurA2 = boxMean(alpha, w, h, r2)
  const fa = new Float32Array(n)
  const ba = new Float32Array(n)
  for (const I of planes) {
    for (let i = 0; i < n; i++) {
      fa[i] = I[i]! * alpha[i]!
      ba[i] = I[i]! * (1 - alpha[i]!)
    }
    let blurF = boxMean(fa, w, h, r1)
    let blurB = boxMean(ba, w, h, r1)
    for (let i = 0; i < n; i++) {
      const a = alpha[i]!
      const f = blurF[i]! / (blurA1[i]! + 1e-5)
      const b = blurB[i]! / (1 - blurA1[i]! + 1e-5)
      const est = Math.min(255, Math.max(0, f + a * (I[i]! - a * f - (1 - a) * b)))
      fa[i] = est * a
      ba[i] = b * (1 - a)
    }
    blurF = boxMean(fa, w, h, r2)
    blurB = boxMean(ba, w, h, r2)
    for (let i = 0; i < n; i++) {
      const a = alpha[i]!
      const f = blurF[i]! / (blurA2[i]! + 1e-5)
      const b = blurB[i]! / (1 - blurA2[i]! + 1e-5)
      I[i] = Math.min(255, Math.max(0, f + a * (I[i]! - a * f - (1 - a) * b)))
    }
  }
}

/** Premultiplied RGBA floats, 0..255, transparent outside the picture. */
function sampleCutout(cut: Cutout, win: Window, dw: number, dh: number, decontaminate: boolean): Float32Array {
  const { image, alpha, flood } = cut
  const W = image.width
  const H = image.height
  const n = dw * dh
  const out = new Float32Array(n * 4)

  if (decontaminate && cut.estimated && alpha) {
    const flat = flattened(image)
    const rgb = shrink(
      (y, x0, count, row) => {
        let p = (y * W + x0) * 4
        for (let k = 0; k < count; k++, p += 4) {
          row[k * 3] = flat[p]!
          row[k * 3 + 1] = flat[p + 1]!
          row[k * 3 + 2] = flat[p + 2]!
        }
      },
      W,
      H,
      3,
      win,
      dw,
      dh,
      'clamp'
    )
    const a = shrink(
      (y, x0, count, row) => {
        const o = y * W + x0
        for (let k = 0; k < count; k++) row[k] = alpha[o + k]! / 255
      },
      W,
      H,
      1,
      win,
      dw,
      dh,
      'zero'
    )
    const planes: [Float32Array, Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
    for (let i = 0; i < n; i++) {
      a[i] = Math.min(1, Math.max(0, a[i]!))
      planes[0][i] = Math.min(255, Math.max(0, rgb[i * 3]!))
      planes[1][i] = Math.min(255, Math.max(0, rgb[i * 3 + 1]!))
      planes[2][i] = Math.min(255, Math.max(0, rgb[i * 3 + 2]!))
    }
    estimateForeground(planes, a, dw, dh)
    for (let i = 0; i < n; i++) {
      const k = a[i]!
      out[i * 4] = planes[0][i]! * k
      out[i * 4 + 1] = planes[1][i]! * k
      out[i * 4 + 2] = planes[2][i]! * k
      out[i * 4 + 3] = k * 255
    }
    return out
  }

  const src = image.rgba
  // a picture with its own alpha was flattened before the flood, its colours do not fit
  const unmix = decontaminate && flood !== null && !image.hasAlpha ? flood : null
  const pm = shrink(
    (y, x0, count, row) => {
      let i = y * W + x0
      let p = i * 4
      for (let k = 0, o = 0; k < count; k++, i++, p += 4, o += 4) {
        const a = alpha ? alpha[i]! : src[p + 3]!
        if (a === 0) {
          row[o] = 0
          row[o + 1] = 0
          row[o + 2] = 0
          row[o + 3] = 0
        } else if (a === 255) {
          row[o] = src[p]!
          row[o + 1] = src[p + 1]!
          row[o + 2] = src[p + 2]!
          row[o + 3] = 255
        } else if (unmix && bitGet(unmix.mixed, i)) {
          const rest = (255 - a) / 255
          row[o] = Math.min(a, Math.max(0, src[p]! - rest * unmix.background[0]))
          row[o + 1] = Math.min(a, Math.max(0, src[p + 1]! - rest * unmix.background[1]))
          row[o + 2] = Math.min(a, Math.max(0, src[p + 2]! - rest * unmix.background[2]))
          row[o + 3] = a
        } else {
          const k2 = a / 255
          row[o] = src[p]! * k2
          row[o + 1] = src[p + 1]! * k2
          row[o + 2] = src[p + 2]! * k2
          row[o + 3] = a
        }
      }
    },
    W,
    H,
    4,
    win,
    dw,
    dh,
    'zero'
  )
  // negative kernel lobes overshoot alpha next to edges, scale the colour along to keep the hue
  for (let i = 0; i < n * 4; i += 4) {
    const raw = pm[i + 3]!
    if (raw <= 0) continue
    const a = Math.min(255, raw)
    const k = a / raw
    out[i] = Math.min(a, Math.max(0, pm[i]! * k))
    out[i + 1] = Math.min(a, Math.max(0, pm[i + 1]! * k))
    out[i + 2] = Math.min(a, Math.max(0, pm[i + 2]! * k))
    out[i + 3] = a
  }
  return out
}

const SOLID: Record<'white' | 'gray' | 'black', number> = { white: 255, gray: 128, black: 0 }

function compose(pm: Float32Array, n: number, background: PrepBackground): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(n * 4)
  if (background === 'transparent') {
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const a = Math.round(pm[p + 3]!)
      if (a === 0) {
        out[p] = 255
        out[p + 1] = 255
        out[p + 2] = 255
      } else {
        const k = 255 / pm[p + 3]!
        out[p] = pm[p]! * k
        out[p + 1] = pm[p + 1]! * k
        out[p + 2] = pm[p + 2]! * k
        out[p + 3] = a
      }
    }
    return out
  }
  for (let p = 0; p < n * 4; p += 4) {
    const rest = (1 - pm[p + 3]! / 255) * SOLID[background]
    out[p] = pm[p]! + rest
    out[p + 1] = pm[p + 1]! + rest
    out[p + 2] = pm[p + 2]! + rest
    out[p + 3] = 255
  }
  return out
}

export function renderCutout(cut: Cutout, win: Window, dw: number, dh: number, background: PrepBackground, decontaminate: boolean): Uint8ClampedArray<ArrayBuffer> {
  return compose(sampleCutout(cut, win, dw, dh, decontaminate), dw * dh, background)
}

export function toBitmap(rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): Promise<ImageBitmap> {
  return createImageBitmap(new ImageData(rgba, w, h))
}
