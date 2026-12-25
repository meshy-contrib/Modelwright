// Input of the 试机场 and the 靶场. A click asks for the pointer lock, and the game runs while the lock is held.
// Esc, a lost focus or a hidden window releases the mouse, forgets held keys and pauses. A lock granted after its
// request was cancelled is handed back. Shift toggles walk / run on a fresh press and survives a pause.

import { subscribeWindowState } from '@/lib/windowState'

export interface LockInputHooks {
  onEngage(): void
  onRelease(): void
  onLook(dx: number, dy: number): void
  onChange(): void
}

const REFUSE_AFTER_MS = 1500
/** Larger jumps are the cursor warp when the lock engages. */
const WARP_PX = 300
/** A disposed input hands back a late lock for this long. */
const LATE_GRANT_MS = 5000

export class LockInput {
  locked = false
  refused = false
  runMode = false
  readonly keys = new Set<string>()
  private generation = 0
  private wanted = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly unsubscribe: () => void

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: LockInputHooks
  ) {
    document.addEventListener('pointerlockchange', this.onLockChange)
    document.addEventListener('pointerlockerror', this.onLockError)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('blur', this.onWindowBlur)
    canvas.addEventListener('blur', this.onCanvasBlur)
    this.unsubscribe = subscribeWindowState((state) => {
      if (state.minimized) this.release()
    })
  }

  request(): void {
    if (this.locked || this.pending) return
    this.canvas.focus()
    this.refused = false
    const generation = ++this.generation
    this.wanted = generation
    const refuse = (): void => {
      if (generation !== this.wanted) return
      this.wanted = 0
      this.clearTimer()
      this.refused = true
      this.hooks.onRelease()
      this.hooks.onChange()
    }
    this.canvas.requestPointerLock().catch(refuse)
    this.timer = setTimeout(refuse, REFUSE_AFTER_MS)
    this.hooks.onChange()
  }

  get pending(): boolean {
    return this.wanted !== 0 && !this.locked
  }

  release(): void {
    this.wanted = 0
    this.clearTimer()
    this.keys.clear()
    const held = document.pointerLockElement === this.canvas
    this.locked = false
    if (held) document.exitPointerLock()
    this.hooks.onRelease()
    this.hooks.onChange()
  }

  toggleRun(): boolean {
    this.runMode = !this.runMode
    this.hooks.onChange()
    return this.runMode
  }

  resetRun(): void {
    if (!this.runMode) return
    this.runMode = false
    this.hooks.onChange()
  }

  move(event: MouseEvent): void {
    if (!this.locked) return
    if (Math.abs(event.movementX) > WARP_PX || Math.abs(event.movementY) > WARP_PX) return
    this.hooks.onLook(event.movementX, event.movementY)
  }

  dispose(): void {
    this.release()
    document.removeEventListener('pointerlockchange', this.onLockChange)
    document.removeEventListener('pointerlockerror', this.onLockError)
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('blur', this.onWindowBlur)
    this.canvas.removeEventListener('blur', this.onCanvasBlur)
    this.unsubscribe()
    const canvas = this.canvas
    const late = (): void => {
      if (document.pointerLockElement === canvas) document.exitPointerLock()
    }
    document.addEventListener('pointerlockchange', late)
    setTimeout(() => document.removeEventListener('pointerlockchange', late), LATE_GRANT_MS)
  }

  private readonly onLockChange = (): void => {
    const held = document.pointerLockElement === this.canvas
    if (held) {
      if (this.wanted === 0) {
        // granted after the request went stale
        document.exitPointerLock()
        return
      }
      this.wanted = 0
      this.clearTimer()
      this.locked = true
      this.refused = false
      this.hooks.onEngage()
      this.hooks.onChange()
      return
    }
    if (this.locked) {
      this.locked = false
      this.keys.clear()
      this.hooks.onRelease()
      this.hooks.onChange()
    }
  }

  private readonly onLockError = (): void => {
    if (this.wanted === 0) return
    this.wanted = 0
    this.clearTimer()
    this.refused = true
    this.hooks.onRelease()
    this.hooks.onChange()
  }

  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'hidden') this.release()
  }

  private readonly onWindowBlur = (): void => {
    if (this.locked || this.keys.size > 0 || this.pending) this.release()
  }

  private readonly onCanvasBlur = (): void => {
    // Tab moves the focus while the mouse stays captured, and key-ups go to the other element
    if (this.locked) {
      this.release()
      return
    }
    const waiting = this.pending
    this.wanted = 0
    this.clearTimer()
    this.keys.clear()
    this.hooks.onRelease()
    if (waiting) this.hooks.onChange()
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }
}
