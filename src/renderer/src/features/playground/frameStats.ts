// Frame timing since the last reset, from the raw interval between animation frames. A pause and the first frame
// after it are not counted.

/** 0.1 ms bins below this, longer intervals are kept one by one. */
const HISTOGRAM_MS = 100
const HISTOGRAM_BINS = HISTOGRAM_MS * 10
const REFRESH_MS = 1000

export interface FrameTiming {
  frames: number
  seconds: number
  fps: number
  /** Percentiles and longest interval, ms. */
  p95: number
  p99: number
  max: number
  over50: number
  over100: number
}

export class FrameStats {
  /** Over the last half second, for the HUD. */
  fps = 0
  private windowMs = 0
  private windowFrames = 0
  private last = -1
  private afterGap = true
  private frames = 0
  private ms = 0
  private max = 0
  private over50 = 0
  private over100 = 0
  private bins = new Uint32Array(HISTOGRAM_BINS)
  private binMax = new Float32Array(HISTOGRAM_BINS)
  private longFrames: number[] = []
  private shown: { at: number; timing: FrameTiming } | null = null

  /** `nowMs` = rAF timestamp. */
  frame(nowMs: number, playing: boolean): void {
    const raw = this.last < 0 ? 0 : Math.max(0, nowMs - this.last)
    this.last = nowMs
    if (!playing || this.afterGap) {
      this.afterGap = !playing
      return
    }
    this.frames++
    this.ms += raw
    if (raw < HISTOGRAM_MS) {
      const bin = Math.floor(raw * 10)
      this.bins[bin]!++
      if (raw > this.binMax[bin]!) this.binMax[bin] = raw
    } else this.longFrames.push(raw)
    if (raw > this.max) this.max = raw
    if (raw > 50) this.over50++
    if (raw > 100) this.over100++
    this.windowMs += raw
    this.windowFrames++
    if (this.windowMs >= 500) {
      this.fps = Math.round((this.windowFrames * 1000) / this.windowMs)
      this.windowMs = 0
      this.windowFrames = 0
    }
  }

  reset(): void {
    this.afterGap = true
    this.windowMs = 0
    this.windowFrames = 0
    this.frames = 0
    this.ms = 0
    this.max = 0
    this.over50 = 0
    this.over100 = 0
    this.bins = new Uint32Array(HISTOGRAM_BINS)
    this.binMax = new Float32Array(HISTOGRAM_BINS)
    this.longFrames = []
    this.shown = null
  }

  /** Worked out at most once a second. */
  timing(): FrameTiming {
    const now = performance.now()
    if (this.shown === null || now - this.shown.at > REFRESH_MS) {
      const timing: FrameTiming = {
        frames: this.frames,
        seconds: Math.round(this.ms / 100) / 10,
        fps: this.ms > 0 ? Math.round((this.frames * 10000) / this.ms) / 10 : 0,
        p95: this.percentile(0.95),
        p99: this.percentile(0.99),
        max: Math.round(this.max * 100) / 100,
        over50: this.over50,
        over100: this.over100
      }
      this.shown = { at: now, timing }
    }
    return this.shown.timing
  }

  private percentile(f: number): number {
    if (this.frames === 0) return 0
    const rank = Math.min(this.frames - 1, Math.floor(this.frames * f))
    let seen = 0
    for (let i = 0; i < HISTOGRAM_BINS; i++) {
      seen += this.bins[i]!
      if (seen > rank) return Math.round(this.binMax[i]! * 100) / 100
    }
    const long = [...this.longFrames].sort((a, b) => a - b)
    return Math.round(long[Math.min(long.length - 1, rank - seen)]! * 100) / 100
  }
}
