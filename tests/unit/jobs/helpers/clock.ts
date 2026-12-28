// Fake time base. Every simulated app run has its own view; killing a view freezes its sleepers.

import { abortError } from '@shared/common'
import type { Clock } from '@shared/common'

interface Sleeper {
  dueAt: number
  order: number
  resolve(): void
  view: ClockView
  signal: AbortSignal | undefined
  onAbort: (() => void) | undefined
}

export interface ClockView extends Clock {
  kill(): void
}

const SETTLE_MAX_MS = 15_000

/** Lets promise continuations, immediates and file system calls finish (bounded in real time). */
export async function settle(): Promise<void> {
  const deadline = Date.now() + SETTLE_MAX_MS
  let quiet = 0
  while (quiet < 3) {
    await new Promise<void>((resolve) => setImmediate(resolve))
    // `CloseReq`: closing a file read through `fs/promises`
    const busy = process.getActiveResourcesInfo().some((r) => r.startsWith('FSReq') || r === 'CloseReq')
    if (!busy) {
      quiet += 1
      continue
    }
    quiet = 0
    if (Date.now() > deadline) throw new Error(`File system calls were still running after ${SETTLE_MAX_MS} ms`)
  }
}

export class FakeTime {
  private nowMs = Date.parse('2026-10-04T08:00:00.000Z')
  private sleepers: Sleeper[] = []
  private counter = 0

  now(): number {
    return this.nowMs
  }

  view(): ClockView {
    let dead = false
    const view: ClockView = {
      now: () => this.nowMs,
      sleep: (ms: number, signal?: AbortSignal): Promise<void> =>
        new Promise<void>((resolve, reject) => {
          if (signal?.aborted === true) {
            reject(abortError())
            return
          }
          if (dead) return
          const sleeper: Sleeper = {
            dueAt: this.nowMs + Math.max(0, ms),
            order: this.counter++,
            resolve,
            view,
            signal,
            onAbort: undefined
          }
          if (signal !== undefined) {
            sleeper.onAbort = () => {
              this.sleepers = this.sleepers.filter((s) => s !== sleeper)
              reject(abortError())
            }
            signal.addEventListener('abort', sleeper.onAbort, { once: true })
          }
          this.sleepers.push(sleeper)
        }),
      kill: () => {
        dead = true
        this.sleepers = this.sleepers.filter((s) => s.view !== view)
      }
    }
    return view
  }

  private fireDue(): void {
    const due = this.sleepers.filter((s) => s.dueAt <= this.nowMs).sort((a, b) => a.dueAt - b.dueAt || a.order - b.order)
    this.sleepers = this.sleepers.filter((s) => !due.includes(s))
    for (const sleeper of due) {
      if (sleeper.signal !== undefined && sleeper.onAbort !== undefined) sleeper.signal.removeEventListener('abort', sleeper.onAbort)
      sleeper.resolve()
    }
  }

  private nextDue(): number | null {
    let earliest: number | null = null
    for (const s of this.sleepers) if (earliest === null || s.dueAt < earliest) earliest = s.dueAt
    return earliest
  }

  async advance(ms: number): Promise<void> {
    const target = this.nowMs + ms
    await settle()
    for (;;) {
      const next = this.nextDue()
      if (next === null || next > target) break
      this.nowMs = Math.max(this.nowMs, next)
      this.fireDue()
      await settle()
    }
    this.nowMs = target
    await settle()
  }

  /** Jumps from wake-up to wake-up until `done()`, for at most four hours of simulated time. */
  async until(done: () => boolean, describe: () => string = () => ''): Promise<void> {
    const limit = this.nowMs + 4 * 60 * 60 * 1000
    await settle()
    for (;;) {
      if (done()) return
      const next = this.nextDue()
      if (next === null) throw new Error(`Nothing left to wait for, condition not met. ${describe()}`)
      if (next > limit) throw new Error(`Condition not met within four hours of simulated time. ${describe()}`)
      this.nowMs = Math.max(this.nowMs, next)
      this.fireDue()
      await settle()
    }
  }
}
