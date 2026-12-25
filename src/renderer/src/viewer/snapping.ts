// 组装台: snaps a dragged part's faces and centre to those of the other parts, one axis at a time.

export interface Span {
  min: number
  max: number
}

export interface SnapMatch {
  delta: number
  other: string
}

const SIDES = ['min', 'center', 'max'] as const

function sideOf(span: Span, side: (typeof SIDES)[number]): number {
  return side === 'min' ? span.min : side === 'max' ? span.max : (span.min + span.max) / 2
}

export function snapSpan(moving: Span, others: ReadonlyArray<{ name: string; span: Span }>, threshold: number): SnapMatch | null {
  let best: SnapMatch | null = null
  for (const other of others) {
    for (const own of SIDES) {
      const mine = sideOf(moving, own)
      for (const theirs of SIDES) {
        const delta = sideOf(other.span, theirs) - mine
        if (Math.abs(delta) > threshold) continue
        if (best === null || Math.abs(delta) < Math.abs(best.delta)) best = { delta, other: other.name }
      }
    }
  }
  return best
}

export function worldPerPixel(distance: number, fovDegrees: number, viewportHeightPx: number): number {
  if (viewportHeightPx <= 0) return 0
  return (2 * distance * Math.tan((fovDegrees * Math.PI) / 360)) / viewportHeightPx
}
