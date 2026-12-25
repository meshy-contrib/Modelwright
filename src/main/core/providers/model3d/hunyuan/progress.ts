// TokenHub reports no percentage. Estimate: p = 95 · (1 − e^(−t/τ)), t = seconds since the job started running.

import type { HunyuanKind } from './catalog'

const ESTIMATE_CAP = 95

/** τ in seconds, about median duration / ln 2; rough for texture and retopology. */
const TAU_SECONDS: Record<HunyuanKind, number> = {
  pro: 360,
  express: 90,
  texture: 150,
  retopology: 150,
  rig: 40,
  motion: 30,
  convert: 12
}

export function estimateProgress(kind: HunyuanKind, elapsedMs: number): number {
  const seconds = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs / 1000 : 0
  const value = ESTIMATE_CAP * (1 - Math.exp(-seconds / TAU_SECONDS[kind]))
  return Math.min(ESTIMATE_CAP, Math.floor(value * 10) / 10)
}
