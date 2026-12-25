/** Longer side at most `cap`, aspect ratio kept, no enlarging. */
export function fitWithinCap(width: number, height: number, cap: number): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= cap) return { width, height }
  const k = cap / longest
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}
