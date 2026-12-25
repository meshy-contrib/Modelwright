// View slots of a multi-view input. 左视图 = the subject's own left side faces the camera.

import type { Rect } from '@shared/common'
import { UI_VIEW_SLOTS, VIEW_SLOTS } from '@shared/domain/image'
import type { ViewSlot } from '@shared/domain/image'
import type { MultiviewCaps } from '@shared/domain/provider'
import { SHEET } from '@/workers/image/thresholds'

/** In display order. Providers with unlabelled images (Meshy) get the first `max` standard slots. */
export function viewSlotsFor(caps: MultiviewCaps | null, modelId: string | null): ViewSlot[] {
  if (!caps) return []
  if (caps.views.length === 0) return UI_VIEW_SLOTS.slice(0, Math.max(1, caps.max))
  const extra = modelId !== null ? (caps.modelViews[modelId] ?? []) : []
  return VIEW_SLOTS.filter((slot) => caps.views.includes(slot) || extra.includes(slot))
}

/** Reading order. 4 = front, left, back, right. 3 = front, left, back. 2 = front, back. null = no slot. */
export function suggestSlots(count: number): Array<ViewSlot | null> {
  const base: Array<ViewSlot | null> =
    count <= 1 ? ['front'] : count === 2 ? ['front', 'back'] : count === 3 ? ['front', 'left', 'back'] : ['front', 'left', 'back', 'right']
  const out: Array<ViewSlot | null> = []
  for (let i = 0; i < count; i++) out.push(base[i] ?? null)
  return out
}

/** Front first (providers treat the first image as the primary view), then the catalog's order. */
export function orderViews<T>(views: Partial<Record<ViewSlot, T>>, caps: MultiviewCaps | null): Array<{ slot: ViewSlot; value: T }> {
  const order: ViewSlot[] = ['front']
  for (const slot of [...(caps?.views ?? []), ...VIEW_SLOTS]) if (!order.includes(slot)) order.push(slot)
  const out: Array<{ slot: ViewSlot; value: T }> = []
  for (const slot of order) {
    const value = views[slot]
    if (value !== undefined) out.push({ slot, value })
  }
  return out
}

export interface ViewSetStatus {
  count: number
  min: number
  max: number
  missing: ViewSlot[]
  unsupported: ViewSlot[]
  ok: boolean
}

export function viewSetStatus(views: Partial<Record<ViewSlot, unknown>>, caps: MultiviewCaps | null, modelId: string | null): ViewSetStatus {
  const filled = VIEW_SLOTS.filter((slot) => views[slot] !== undefined && views[slot] !== null)
  if (!caps) return { count: filled.length, min: 0, max: 0, missing: [], unsupported: filled, ok: false }
  const allowed = viewSlotsFor(caps, modelId)
  const required = caps.views.length === 0 ? (['front'] as ViewSlot[]) : caps.required
  const missing = required.filter((slot) => !filled.includes(slot))
  const unsupported = filled.filter((slot) => !allowed.includes(slot))
  return {
    count: filled.length,
    min: caps.min,
    max: caps.max,
    missing,
    unsupported,
    ok: missing.length === 0 && unsupported.length === 0 && filled.length >= caps.min && filled.length <= caps.max
  }
}

/** Crop of part `index`: its box plus a 2 % margin, at most halfway to a neighbour. */
export function expandPart(parts: readonly Rect[], index: number, sheet: { width: number; height: number }, obstacles: readonly Rect[] = []): Rect {
  const p = parts[index]
  if (!p) return { x: 0, y: 0, w: sheet.width, h: sheet.height }
  const margin = Math.round(SHEET.cropMarginFrac * Math.max(sheet.width, sheet.height))
  let x0 = Math.max(0, p.x - margin)
  let y0 = Math.max(0, p.y - margin)
  let x1 = Math.min(sheet.width, p.x + p.w + margin)
  let y1 = Math.min(sheet.height, p.y + p.h + margin)
  const others = [...parts.filter((_, k) => k !== index), ...obstacles]
  const gap = SHEET.cropClearancePx
  others.forEach((q) => {
    const overlapsY = q.y < y1 && q.y + q.h > y0
    const overlapsX = q.x < x1 && q.x + q.w > x0
    // at most half the gutter, and a few pixels short of the neighbour
    if (overlapsY && q.x >= p.x + p.w) x1 = Math.max(p.x + p.w, Math.min(x1, Math.floor((p.x + p.w + q.x) / 2), q.x - gap))
    else if (overlapsY && q.x + q.w <= p.x) x0 = Math.min(p.x, Math.max(x0, Math.ceil((q.x + q.w + p.x) / 2), q.x + q.w + gap))
    else if (overlapsX && q.y >= p.y + p.h) y1 = Math.max(p.y + p.h, Math.min(y1, Math.floor((p.y + p.h + q.y) / 2), q.y - gap))
    else if (overlapsX && q.y + q.h <= p.y) y0 = Math.min(p.y, Math.max(y0, Math.ceil((q.y + q.h + p.y) / 2), q.y + q.h + gap))
  })
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
}
