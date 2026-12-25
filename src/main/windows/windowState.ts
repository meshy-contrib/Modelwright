/** Screen coordinates (DIP). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowState extends Rect {
  maximized: boolean
}

export const WINDOW_STATE_KEY = 'window.main'

const isCoordinate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 100_000

export function parseWindowState(text: string | null): WindowState | null {
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const { x, y, width, height, maximized } = value as Record<string, unknown>
  if (!isCoordinate(x) || !isCoordinate(y) || !isCoordinate(width) || !isCoordinate(height) || width <= 0 || height <= 0) return null
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), maximized: maximized === true }
}

export function formatWindowState(state: WindowState): string {
  return JSON.stringify({ x: state.x, y: state.y, width: state.width, height: state.height, maximized: state.maximized })
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

const MIN_VISIBLE_SHARE = 0.3

/** Keeps the window on the display it was mostly on. null = that place is gone. */
export function fitWindowBounds(saved: Rect, workAreas: readonly Rect[], min: { width: number; height: number }): Rect | null {
  let best: Rect | null = null
  let bestArea = 0
  for (const area of workAreas) {
    const shared = overlap(saved, area)
    if (shared > bestArea) {
      best = area
      bestArea = shared
    }
  }
  if (best === null || bestArea < saved.width * saved.height * MIN_VISIBLE_SHARE) return null
  const width = Math.min(Math.max(saved.width, min.width), best.width)
  const height = Math.min(Math.max(saved.height, min.height), best.height)
  const x = Math.min(Math.max(saved.x, best.x), best.x + best.width - width)
  const y = Math.min(Math.max(saved.y, best.y), best.y + best.height - height)
  return { x, y, width, height }
}
