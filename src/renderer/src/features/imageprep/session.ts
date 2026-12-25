// One picture in preparation: worker handles, options, and an edit log (the worker undoes, a redo replays the log).

import type { Rect } from '@shared/common'
import type { ImagePrepOptions, ImagePrepResult, PrepLimits } from '@shared/domain/image'
import { TOOLS } from '@/workers/image/thresholds'
import type { CallOptions, ImageAdjustment, ImagePrepEngine, WorkerImage, WorkerMask } from './engine'
import { getImagePrepEngine } from './engine'

export type SessionOp =
  | { kind: 'brush'; points: Float32Array; radius: number; hardness: number; mode: 'restore' | 'erase' }
  | { kind: 'wand'; seed: { x: number; y: number }; tolerance: number; mode: 'add' | 'subtract' }
  | { kind: 'keep'; at: { x: number; y: number } | 'largest' }
  | { kind: 'morph'; op: 'grow' | 'shrink' | 'feather'; px: number }
  | { kind: 'fix'; fix: 'remove-islands' | 'harden-bottom-edge' }
  | { kind: 'levels'; before: ImageAdjustment | null; after: ImageAdjustment | null }

/** Area to redraw in image pixels, null = nothing changed. */
export type Dirty = Rect | 'all' | null

export interface SessionMark {
  readonly log: readonly SessionOp[]
  readonly options: ImagePrepOptions
  readonly epoch: number
}

function changed(rect: Rect): boolean {
  return rect.w > 0 && rect.h > 0
}

export class PrepSession {
  readonly engine: ImagePrepEngine
  readonly image: WorkerImage
  /** null until matting ran (or after it failed). */
  mask: WorkerMask | null = null
  options: ImagePrepOptions
  limits: PrepLimits | null
  adjustment: ImageAdjustment | null = null
  /** Counts changes. A result is current while its `rev` matches. */
  rev = 0
  private undoLog: SessionOp[] = []
  private redoLog: SessionOp[] = []
  /** Holds mask edits older than the undo history. */
  private baked = false
  /** Counts the times mask edits left the undo history for good. */
  private epoch = 0
  private disposed = false

  private constructor(engine: ImagePrepEngine, image: WorkerImage, options: ImagePrepOptions, limits: PrepLimits | null) {
    this.engine = engine
    this.image = image
    this.options = options
    this.limits = limits
  }

  static async open(bytes: Uint8Array, name: string | null, options: ImagePrepOptions, limits: PrepLimits | null, call: CallOptions = {}): Promise<PrepSession> {
    const engine = getImagePrepEngine()
    const image = await engine.decode(bytes, name, { ...call, keep: true })
    return new PrepSession(engine, image, structuredClone(options), limits)
  }

  get canUndo(): boolean {
    return this.undoLog.length > 0
  }

  get canRedo(): boolean {
    return this.redoLog.length > 0
  }

  get edited(): boolean {
    return this.baked || this.undoLog.some((op) => op.kind !== 'levels')
  }

  get lastOp(): SessionOp | null {
    return this.undoLog[this.undoLog.length - 1] ?? null
  }

  mark(): SessionMark {
    return { log: [...this.undoLog], options: this.options, epoch: this.epoch }
  }

  /** False when the way back is gone: matted or mirrored since, or more edits than the undo history holds. */
  async rewind(to: SessionMark): Promise<boolean> {
    if (this.epoch !== to.epoch) return false
    while (this.undoLog.some((op, i) => op !== to.log[i])) await this.undo()
    for (const op of to.log.slice(this.undoLog.length)) {
      await this.run(op)
      this.undoLog.push(op)
    }
    this.redoLog = []
    this.options = to.options
    this.rev++
    return true
  }

  setOptions(patch: { matting?: Partial<ImagePrepOptions['matting']>; frame?: Partial<ImagePrepOptions['frame']> }): void {
    this.options = {
      ...this.options,
      matting: { ...this.options.matting, ...patch.matting },
      frame: { ...this.options.frame, ...patch.frame }
    }
    this.rev++
  }

  async matte(call: CallOptions = {}): Promise<WorkerMask> {
    const previous = this.mask
    const mask = await this.engine.removeBackground(this.image.id, this.options.matting, call)
    if (this.disposed) {
      void this.engine.release(mask.id).catch(() => undefined)
      return mask
    }
    this.mask = mask
    if (previous !== null) void this.engine.release(previous.id).catch(() => undefined)
    this.undoLog = this.undoLog.filter((op) => op.kind === 'levels')
    this.redoLog = []
    this.baked = false
    this.epoch++
    this.rev++
    return mask
  }

  /** The worker flips the masks too and drops their history. */
  async flipHorizontal(call: CallOptions = {}): Promise<void> {
    await this.engine.flipHorizontal(this.image.id, call)
    if (this.disposed) return
    this.baked = this.baked || this.undoLog.some((op) => op.kind !== 'levels')
    this.undoLog = this.undoLog.filter((op) => op.kind === 'levels')
    this.redoLog = []
    this.epoch++
    this.rev++
  }

  private async run(op: SessionOp): Promise<Dirty> {
    if (op.kind === 'levels') {
      await this.engine.adjust(this.image.id, op.after)
      this.adjustment = op.after
      return 'all'
    }
    const mask = this.mask
    if (mask === null) return null
    let rect: Rect | null
    switch (op.kind) {
      case 'brush':
        // transferred: send a copy, keep the original for a redo
        rect = await this.engine.brush(mask.id, { points: new Float32Array(op.points), radius: op.radius, hardness: op.hardness, mode: op.mode })
        break
      case 'wand':
        rect = await this.engine.wand(mask.id, op.seed, { tolerance: op.tolerance, mode: op.mode })
        break
      case 'keep':
        rect = await this.engine.keepComponentAt(mask.id, op.at)
        break
      case 'morph':
        rect = await this.engine.morph(mask.id, op.op, op.px)
        break
      case 'fix':
        rect = await this.engine.applyAutofix(this.image.id, mask.id, op.fix)
        break
    }
    return rect !== null && changed(rect) ? rect : null
  }

  /** An edit that changes nothing leaves no undo step. */
  async apply(op: SessionOp): Promise<Dirty> {
    const dirty = await this.run(op)
    if (dirty === null) return null
    this.undoLog.push(op)
    this.trimLog()
    this.redoLog = []
    this.rev++
    return dirty
  }

  /** The worker keeps a limited number of undo steps per mask. */
  private trimLog(): void {
    let kept = 0
    for (let i = this.undoLog.length - 1; i >= 0; i--) {
      if (this.undoLog[i]?.kind === 'levels') continue
      if (++kept > TOOLS.undoDepth) {
        this.undoLog.splice(i, 1)
        this.baked = true
        this.epoch++
      }
    }
  }

  async autoLevels(on: boolean): Promise<Dirty> {
    const before = this.adjustment
    let after: ImageAdjustment | null = null
    if (on) after = await this.engine.autoLevels(this.image.id, this.mask?.id ?? null)
    else await this.engine.adjust(this.image.id, null)
    if (before?.gamma === after?.gamma && before?.black === after?.black && before?.white === after?.white) return null
    this.adjustment = after
    this.undoLog.push({ kind: 'levels', before, after })
    this.redoLog = []
    this.rev++
    return 'all'
  }

  async undo(): Promise<Dirty> {
    const op = this.undoLog.pop()
    if (op === undefined) return null
    let dirty: Dirty
    if (op.kind === 'levels') {
      await this.engine.adjust(this.image.id, op.before)
      this.adjustment = op.before
      dirty = 'all'
    } else {
      const rect = this.mask !== null ? await this.engine.undo(this.mask.id) : null
      dirty = rect !== null && changed(rect) ? rect : 'all'
    }
    this.redoLog.push(op)
    this.rev++
    return dirty
  }

  async redo(): Promise<Dirty> {
    const op = this.redoLog.pop()
    if (op === undefined) return null
    const dirty = await this.run(op)
    this.undoLog.push(op)
    this.rev++
    return dirty ?? 'all'
  }

  prepare(call: CallOptions = {}): Promise<ImagePrepResult> {
    const mask = this.mask
    if (mask === null) return this.engine.prepare(this.image.id, null, { ...this.options, matting: { ...this.options.matting, method: 'none' } }, this.limits, call)
    return this.engine.prepare(this.image.id, mask.id, this.options, this.limits, call)
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.mask = null
    await this.engine.release(this.image.id).catch(() => undefined)
  }
}
