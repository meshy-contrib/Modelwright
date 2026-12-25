// Picture area of the editor: original and cut-out behind a draggable divider, zoom and pan, mask tools.
// The worker renders both once into off-screen canvases (long side at most 2048 px), zoom and pan redraw those.
// A brush stroke is an overlay until the pointer is released, then one edit in the worker.

import { useEffect, useImperativeHandle, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent, Ref } from 'react'
import type { Rect } from '@shared/common'
import { cn } from '@/ui'
import { clipToImage, expandRect } from './engine'
import type { Dirty, PrepSession, SessionOp } from './session'

export type ViewMode = 'split' | 'cutout' | 'original' | 'output'
export type Tool = 'move' | 'restore' | 'erase' | 'wand' | 'pick'

export interface EditorCanvasHandle {
  refresh(dirty: Dirty): void
  fit(): void
  zoomBy(factor: number): void
  /** Zoom in on a rectangle, in image pixels. */
  focus(rect: Rect): void
  isFit(): boolean
}

export interface EditorCanvasProps {
  session: PrepSession
  maskVersion: number
  mode: ViewMode
  tool: Tool
  /** Brush radius in image pixels. */
  brushRadius: number
  wandTolerance: number
  wandMode: 'add' | 'subtract'
  decontaminate: boolean
  output: ImageBitmap | null
  /** Framing guide: source square that becomes the output, in image pixels. null = none. */
  frame: Rect | null
  lightBackdrop: boolean
  locked: boolean
  labels: { before: string; after: string }
  onOp: (op: SessionOp) => void
  onZoom: (percent: number) => void
  ref?: Ref<EditorCanvasHandle>
  className?: string
}

const PREVIEW_MAX_SIDE = 2048
const MIN_ZOOM = 0.25
const MAX_ZOOM = 24
const SPLIT_GRAB = 10
const BRUSH_HARDNESS = 0.75
/** Opacity of the original under the cut-out with the restore brush. */
const GHOST_ALPHA = 0.3
/** Share of the longer side. */
const FOCUS_MARGIN = 0.14

interface Tokens {
  surface: string
  checkerA: string
  checkerB: string
  lightA: string
  lightB: string
  line: string
  accent: string
  fg: string
  restore: string
  erase: string
  panel: string
}

function readTokens(): Tokens {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string): string => style.getPropertyValue(name).trim()
  return {
    surface: token('--color-surface'),
    checkerA: token('--color-elevated'),
    checkerB: token('--color-active'),
    lightA: token('--color-fg'),
    lightB: token('--color-muted'),
    line: token('--color-line-strong'),
    accent: token('--color-accent'),
    fg: token('--color-fg'),
    restore: token('--color-success'),
    erase: token('--color-danger'),
    panel: token('--color-panel')
  }
}

function checkerPattern(ctx: CanvasRenderingContext2D, a: string, b: string, cell: number): CanvasPattern | null {
  const tile = document.createElement('canvas')
  tile.width = cell * 2
  tile.height = cell * 2
  const t = tile.getContext('2d')
  if (t === null) return null
  t.fillStyle = a
  t.fillRect(0, 0, cell * 2, cell * 2)
  t.fillStyle = b
  t.fillRect(0, 0, cell, cell)
  t.fillRect(cell, cell, cell, cell)
  return ctx.createPattern(tile, 'repeat')
}

interface Live {
  props: EditorCanvasProps
  tokens: Tokens
  /** Device pixels of the visible canvas. */
  width: number
  height: number
  dpr: number
  /** Zoom relative to "fit", then the image point at the canvas centre. */
  zoom: number
  cx: number
  cy: number
  split: number
  before: HTMLCanvasElement | null
  after: HTMLCanvasElement | null
  /** Preview pixels per image pixel. */
  ps: number
  pointer: { x: number; y: number } | null
  drag:
    | { kind: 'pan'; startX: number; startY: number; cx: number; cy: number }
    | { kind: 'split' }
    | { kind: 'stroke'; mode: 'restore' | 'erase'; points: number[] }
    | null
  space: boolean
  frameRequest: number
  generation: number
}

export function EditorCanvas(props: EditorCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const live = useRef<Live | null>(null)
  if (live.current === null) {
    live.current = {
      props,
      tokens: readTokens(),
      width: 1,
      height: 1,
      dpr: 1,
      zoom: 1,
      cx: props.session.image.width / 2,
      cy: props.session.image.height / 2,
      split: 0.5,
      before: null,
      after: null,
      ps: 1,
      pointer: null,
      drag: null,
      space: false,
      frameRequest: 0,
      generation: 0
    }
  }
  const state = live.current
  state.props = props

  // geometry
  const fitScale = (): number => {
    const image = state.props.session.image
    const margin = 32 * state.dpr
    return Math.max(0.0001, Math.min((state.width - margin) / image.width, (state.height - margin) / image.height))
  }
  const scale = (): number => fitScale() * state.zoom
  const toCanvas = (x: number, y: number): { x: number; y: number } => {
    const s = scale()
    return { x: state.width / 2 + (x - state.cx) * s, y: state.height / 2 + (y - state.cy) * s }
  }
  const toImage = (x: number, y: number): { x: number; y: number } => {
    const s = scale()
    return { x: state.cx + (x - state.width / 2) / s, y: state.cy + (y - state.height / 2) / s }
  }

  // drawing
  const draw = (): void => {
    state.frameRequest = 0
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d') ?? null
    if (canvas === null || ctx === null) return
    const { session, mode, output, frame, lightBackdrop, labels } = state.props
    const tokens = state.tokens
    const { width, height, dpr } = state
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = tokens.surface
    ctx.fillRect(0, 0, width, height)

    if (mode === 'output') {
      // a closed bitmap has width 0
      if (output !== null && output.width > 0) {
        const side = Math.min(width, height) - 48 * dpr
        const k = Math.min(1, side / output.width)
        const w = output.width * k
        const h = output.height * k
        const x = (width - w) / 2
        const y = (height - h) / 2
        const pattern = checkerPattern(ctx, tokens.checkerA, tokens.checkerB, 8 * dpr)
        if (pattern !== null) {
          ctx.fillStyle = pattern
          ctx.fillRect(x, y, w, h)
        }
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(output, x, y, w, h)
        ctx.strokeStyle = tokens.line
        ctx.lineWidth = dpr
        ctx.strokeRect(x - 0.5 * dpr, y - 0.5 * dpr, w + dpr, h + dpr)
      }
      return
    }

    const image = session.image
    const s = scale()
    const origin = toCanvas(0, 0)
    const w = image.width * s
    const h = image.height * s
    const splitX = mode === 'split' ? Math.round(state.split * width) : mode === 'original' ? width : 0
    ctx.imageSmoothingEnabled = s < 3
    ctx.imageSmoothingQuality = 'high'

    // original, left of the divider
    if (splitX > 0 && state.before !== null) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, splitX, height)
      ctx.clip()
      ctx.drawImage(state.before, origin.x, origin.y, w, h)
      ctx.restore()
    }
    // cut-out over the checkerboard
    if (splitX < width) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(splitX, 0, width - splitX, height)
      ctx.clip()
      const pattern = lightBackdrop ? checkerPattern(ctx, tokens.lightA, tokens.lightB, 8 * dpr) : checkerPattern(ctx, tokens.checkerA, tokens.checkerB, 8 * dpr)
      if (pattern !== null) {
        ctx.fillStyle = pattern
        ctx.fillRect(origin.x, origin.y, w, h)
      }
      // faint original under the restore brush
      if (state.props.tool === 'restore' && state.before !== null && state.after !== null) {
        ctx.globalAlpha = GHOST_ALPHA
        ctx.drawImage(state.before, origin.x, origin.y, w, h)
        ctx.globalAlpha = 1
      }
      const cutout = state.after ?? state.before
      if (cutout !== null) ctx.drawImage(cutout, origin.x, origin.y, w, h)
      if (frame !== null) {
        const a = toCanvas(frame.x, frame.y)
        ctx.setLineDash([6 * dpr, 4 * dpr])
        ctx.strokeStyle = tokens.accent
        ctx.lineWidth = 1.5 * dpr
        ctx.strokeRect(a.x, a.y, frame.w * s, frame.h * s)
        ctx.setLineDash([])
      }
      ctx.restore()
    }
    ctx.imageSmoothingEnabled = true

    const drag = state.drag
    if (drag !== null && drag.kind === 'stroke' && drag.points.length >= 3) {
      ctx.save()
      ctx.globalAlpha = 0.4
      ctx.strokeStyle = drag.mode === 'restore' ? tokens.restore : tokens.erase
      ctx.fillStyle = ctx.strokeStyle
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = Math.max(1, state.props.brushRadius * 2 * s)
      ctx.beginPath()
      for (let i = 0; i < drag.points.length; i += 3) {
        const p = toCanvas(drag.points[i]!, drag.points[i + 1]!)
        if (i === 0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
      if (drag.points.length === 3) {
        const p = toCanvas(drag.points[0]!, drag.points[1]!)
        ctx.arc(p.x, p.y, Math.max(0.5, state.props.brushRadius * s), 0, Math.PI * 2)
        ctx.fill()
      } else ctx.stroke()
      ctx.restore()
    }

    // divider, handle, captions
    if (mode === 'split') {
      ctx.fillStyle = tokens.fg
      ctx.fillRect(splitX - dpr, 0, 2 * dpr, height)
      const r = 13 * dpr
      ctx.beginPath()
      ctx.arc(splitX, height / 2, r, 0, Math.PI * 2)
      ctx.fillStyle = tokens.fg
      ctx.fill()
      ctx.strokeStyle = tokens.surface
      ctx.lineWidth = 1.75 * dpr
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const dir of [-1, 1]) {
        ctx.beginPath()
        ctx.moveTo(splitX + dir * 3 * dpr, height / 2 - 4 * dpr)
        ctx.lineTo(splitX + dir * 7 * dpr, height / 2)
        ctx.lineTo(splitX + dir * 3 * dpr, height / 2 + 4 * dpr)
        ctx.stroke()
      }
      const caption = (text: string, x: number, align: 'left' | 'right'): void => {
        ctx.font = `${12 * dpr}px 'Segoe UI', 'Microsoft YaHei UI', sans-serif`
        const tw = ctx.measureText(text).width
        const bw = tw + 16 * dpr
        const bx = align === 'left' ? x : x - bw
        if (bw + 24 * dpr > (align === 'left' ? splitX : width - splitX)) return
        ctx.fillStyle = tokens.panel
        ctx.globalAlpha = 0.86
        ctx.beginPath()
        ctx.roundRect(bx, 12 * dpr, bw, 22 * dpr, 6 * dpr)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.fillStyle = tokens.fg
        ctx.textBaseline = 'middle'
        ctx.fillText(text, bx + 8 * dpr, 23.5 * dpr)
      }
      caption(labels.before, 12 * dpr, 'left')
      caption(labels.after, width - 12 * dpr, 'right')
    }

    // brush outline
    const { tool } = state.props
    if ((tool === 'restore' || tool === 'erase') && state.pointer !== null && state.drag?.kind !== 'pan' && state.drag?.kind !== 'split' && !state.space) {
      const radius = Math.max(2 * dpr, state.props.brushRadius * s)
      ctx.beginPath()
      ctx.arc(state.pointer.x, state.pointer.y, radius, 0, Math.PI * 2)
      ctx.strokeStyle = tokens.surface
      ctx.lineWidth = 3 * dpr
      ctx.stroke()
      ctx.strokeStyle = tool === 'restore' ? tokens.restore : tokens.erase
      ctx.lineWidth = 1.5 * dpr
      ctx.stroke()
    }
  }

  const requestDraw = (): void => {
    if (state.frameRequest !== 0) return
    state.frameRequest = requestAnimationFrame(draw)
  }

  const reportZoom = (): void => {
    state.props.onZoom(Math.round((scale() / state.dpr) * 100))
  }

  const fit = (): void => {
    const image = state.props.session.image
    state.zoom = 1
    state.cx = image.width / 2
    state.cy = image.height / 2
    reportZoom()
    requestDraw()
  }

  const zoomAt = (factor: number, x: number, y: number): void => {
    const anchor = toImage(x, y)
    state.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, state.zoom * factor))
    const s = scale()
    state.cx = anchor.x - (x - state.width / 2) / s
    state.cy = anchor.y - (y - state.height / 2) / s
    reportZoom()
    requestDraw()
  }

  const focus = (rect: Rect): void => {
    if (rect.w <= 0 || rect.h <= 0) return
    const pad = Math.max(rect.w, rect.h) * FOCUS_MARGIN
    const margin = 32 * state.dpr
    const wanted = Math.min((state.width - margin) / (rect.w + pad * 2), (state.height - margin) / (rect.h + pad * 2))
    state.zoom = Math.min(MAX_ZOOM, Math.max(1, wanted / fitScale()))
    state.cx = rect.x + rect.w / 2
    state.cy = rect.y + rect.h / 2
    reportZoom()
    requestDraw()
  }

  // worker renders
  const previewCanvas = (): HTMLCanvasElement => {
    const image = state.props.session.image
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * state.ps))
    canvas.height = Math.max(1, Math.round(image.height * state.ps))
    return canvas
  }

  const renderInto = async (target: HTMLCanvasElement, masked: boolean, dirty: Rect | null): Promise<void> => {
    const { session, decontaminate } = state.props
    const generation = state.generation
    const image = session.image
    const ps = state.ps
    // whole preview pixels, to line up with the existing canvas
    let px0 = 0
    let py0 = 0
    let px1 = target.width
    let py1 = target.height
    if (dirty !== null) {
      const padded = clipToImage(expandRect(dirty, 6 / ps + 6), image)
      if (padded === null) return
      px0 = Math.max(0, Math.floor(padded.x * ps))
      py0 = Math.max(0, Math.floor(padded.y * ps))
      px1 = Math.min(target.width, Math.ceil((padded.x + padded.w) * ps))
      py1 = Math.min(target.height, Math.ceil((padded.y + padded.h) * ps))
    }
    if (px1 <= px0 || py1 <= py0) return
    const region = { x: (px0 / target.width) * image.width, y: (py0 / target.height) * image.height, w: ((px1 - px0) / target.width) * image.width, h: ((py1 - py0) / target.height) * image.height }
    const maskId = masked ? (session.mask?.id ?? null) : null
    const bitmap = await session.engine.previewRegion(image.id, maskId, region, px1 - px0, py1 - py0, masked && decontaminate)
    if (generation !== state.generation) {
      bitmap.close()
      return
    }
    const ctx = target.getContext('2d')
    if (ctx !== null) {
      ctx.clearRect(px0, py0, px1 - px0, py1 - py0)
      ctx.drawImage(bitmap, px0, py0)
    }
    bitmap.close()
    requestDraw()
  }

  const rebuild = (what: 'both' | 'after'): void => {
    const image = state.props.session.image
    state.ps = Math.min(1, PREVIEW_MAX_SIDE / Math.max(image.width, image.height))
    if (what === 'both' || state.before === null) {
      const before = previewCanvas()
      state.before = before
      void renderInto(before, false, null).catch(() => undefined)
    }
    const after = previewCanvas()
    void renderInto(after, true, null)
      .then(() => {
        state.after = after
        requestDraw()
      })
      .catch(() => undefined)
  }

  useImperativeHandle(props.ref, () => ({
    refresh(dirty) {
      if (dirty === null) return
      if (dirty === 'all' || state.after === null) rebuild('after')
      else void renderInto(state.after, true, dirty).catch(() => undefined)
    },
    fit,
    zoomBy(factor) {
      zoomAt(factor, state.width / 2, state.height / 2)
    },
    focus,
    isFit() {
      const image = state.props.session.image
      return state.zoom === 1 && state.cx === image.width / 2 && state.cy === image.height / 2
    }
  }))

  const sessionRef = useRef<PrepSession | null>(null)
  useEffect(() => {
    const fresh = sessionRef.current !== props.session
    sessionRef.current = props.session
    if (fresh) {
      state.generation++
      state.before = null
      state.after = null
      fit()
    }
    rebuild(fresh ? 'both' : 'after')
  }, [props.session, props.maskVersion, props.decontaminate])

  useEffect(() => {
    requestDraw()
  })

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (container === null || canvas === null) return
    const resize = (): void => {
      const rect = container.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      state.dpr = dpr
      state.width = Math.max(1, Math.round(rect.width * dpr))
      state.height = Math.max(1, Math.round(rect.height * dpr))
      canvas.width = state.width
      canvas.height = state.height
      reportZoom()
      draw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    resize()
    return () => {
      observer.disconnect()
      if (state.frameRequest !== 0) cancelAnimationFrame(state.frameRequest)
      state.frameRequest = 0
      state.generation++
    }
  }, [])

  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || event.repeat) return
      const target = event.target
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'BUTTON' || target.isContentEditable)) return
      state.space = true
      requestDraw()
    }
    const up = (event: KeyboardEvent): void => {
      if (event.code !== 'Space') return
      state.space = false
      requestDraw()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  // pointer
  const local = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (rect === undefined) return { x: 0, y: 0 }
    return { x: (event.clientX - rect.left) * state.dpr, y: (event.clientY - rect.top) * state.dpr }
  }

  const nearSplit = (x: number): boolean => state.props.mode === 'split' && Math.abs(x - state.split * state.width) <= SPLIT_GRAB * state.dpr

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const { mode, tool, locked } = state.props
    if (mode === 'output') return
    const p = local(event)
    state.pointer = p
    event.currentTarget.setPointerCapture(event.pointerId)
    if (event.button === 0 && nearSplit(p.x)) {
      state.drag = { kind: 'split' }
    } else if (event.button === 1 || event.button === 2 || tool === 'move' || state.space) {
      state.drag = { kind: 'pan', startX: p.x, startY: p.y, cx: state.cx, cy: state.cy }
    } else if (event.button === 0 && !locked) {
      const at = toImage(p.x, p.y)
      if (tool === 'restore' || tool === 'erase') {
        state.drag = { kind: 'stroke', mode: tool, points: [at.x, at.y, event.pressure > 0 && event.pointerType === 'pen' ? event.pressure : 0] }
      } else if (tool === 'wand') {
        state.props.onOp({ kind: 'wand', seed: at, tolerance: state.props.wandTolerance, mode: state.props.wandMode })
      } else if (tool === 'pick') {
        state.props.onOp({ kind: 'keep', at })
      }
    }
    requestDraw()
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const p = local(event)
    state.pointer = p
    const drag = state.drag
    if (drag !== null) {
      if (drag.kind === 'split') {
        state.split = Math.min(0.97, Math.max(0.03, p.x / state.width))
      } else if (drag.kind === 'pan') {
        const s = scale()
        state.cx = drag.cx - (p.x - drag.startX) / s
        state.cy = drag.cy - (p.y - drag.startY) / s
      } else {
        const at = toImage(p.x, p.y)
        const n = drag.points.length
        const dx = at.x - drag.points[n - 3]!
        const dy = at.y - drag.points[n - 2]!
        // one point per quarter radius, the worker interpolates
        if (Math.hypot(dx, dy) >= Math.max(0.5, state.props.brushRadius * 0.25)) {
          drag.points.push(at.x, at.y, event.pressure > 0 && event.pointerType === 'pen' ? event.pressure : 0)
        }
      }
    }
    const canvas = event.currentTarget
    const { tool, mode } = state.props
    canvas.style.cursor =
      mode === 'output'
        ? 'default'
        : drag?.kind === 'split' || (drag === null && nearSplit(p.x))
          ? 'ew-resize'
          : drag?.kind === 'pan'
            ? 'grabbing'
            : tool === 'move' || state.space
              ? 'grab'
              : tool === 'restore' || tool === 'erase'
                ? 'none'
                : 'crosshair'
    requestDraw()
  }

  const endDrag = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = state.drag
    state.drag = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (drag !== null && drag.kind === 'stroke' && event.type !== 'pointercancel') {
      state.props.onOp({ kind: 'brush', points: Float32Array.from(drag.points), radius: state.props.brushRadius, hardness: BRUSH_HARDNESS, mode: drag.mode })
    }
    requestDraw()
  }

  // non-passive, to keep the page from scrolling
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const onWheel = (event: WheelEvent): void => {
      if (state.props.mode === 'output') return
      event.preventDefault()
      const p = local(event)
      zoomAt(Math.exp(-event.deltaY * 0.0015), p.x, p.y)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])

  return (
    <div ref={containerRef} className={cn('relative min-h-0 min-w-0 flex-1 overflow-hidden bg-surface', props.className)}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => {
          if (state.drag === null) {
            state.pointer = null
            requestDraw()
          }
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
    </div>
  )
}
