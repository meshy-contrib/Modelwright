import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Brush,
  Check,
  CircleCheck,
  Eraser,
  Focus,
  Hand,
  Info,
  Maximize,
  Minus,
  MousePointer2,
  Plus,
  Redo2,
  ScanSearch,
  Sun,
  TriangleAlert,
  Undo2,
  Wand2
} from 'lucide-react'
import { errorText } from '@shared/common'
import type { AppError, Rect } from '@shared/common'
import type { ImageFinding, ImageFindingId, ImageOrigin, ImagePrepOptions, ImagePrepResult, InputImage, MaskSource, PrepBackground } from '@shared/domain/image'
import type { ImageReview } from '@shared/domain/prompt'
import { ConfirmDialog, ErrorCallout } from '@/features/common'
import { useHotkey } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useProvidersStore, useSettings } from '@/stores'
import {
  Badge,
  Button,
  Callout,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  IconButton,
  Progress,
  Section,
  SegmentedControl,
  Select,
  Slider,
  Spinner,
  Switch,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  ToolbarToggle,
  cn,
  toast
} from '@/ui'
import { overLimit } from '@/workers/image/metrics'
import { EditorCanvas } from './EditorCanvas'
import type { EditorCanvasHandle, Tool, ViewMode } from './EditorCanvas'
import { FRAME_LIMITS, defaultPrepOptions, frameOverlay, isPrepError } from './engine'
import type { PrepStage } from './engine'
import { FindingList } from './FindingList'
import { worstSeverity } from './findings'
import { applySessionFix, discardImages, limitsOf, loadImageBytes, rekeyReview, rememberSession, sessionFor, sourceOf, storePrepared, storeSource } from './pipeline'
import { PrepSession } from './session'
import type { SessionMark, SessionOp } from './session'
import type { ImagePrepOutcome, ImagePrepSource, OpenImagePrepOptions, PreparedInput, PrepFixId } from './types'

export interface PrepRequest {
  id: number
  input: ImagePrepSource
  options: OpenImagePrepOptions
}

type Stage = PrepStage | 'store' | 'review'
type MattingMethod = ImagePrepOptions['matting']['method']
type Background = ImagePrepOptions['frame']['background']

const OUTPUT_SIZES = [512, 768, 1024, 1536, 2048] as const
/** Subjects whose longer side is below this share of the picture open zoomed in. */
const SMALL_SUBJECT = 0.4
const WAND_TOLERANCE = { plain: 24, model: 48 } as const
const TOUCH_UP_FINDINGS: readonly ImageFindingId[] = ['bg.busy', 'mask.uncertain']

function isStored(input: ImagePrepSource): input is InputImage {
  return !(input instanceof Blob)
}

/** Edge sliders, source pixels. */
const EDGE_RANGE = 4
const FEATHER_MAX = 8

export function ImagePrepDialog({
  request,
  onClose,
  onNavigate
}: {
  request: PrepRequest
  onClose: (outcome: ImagePrepOutcome | null) => void
  onNavigate: (to: string) => void
}) {
  const { t } = useTranslation('imageprep')
  const text = useText()
  const f = useFormat()
  const settings = useSettings()
  const statuses = useProvidersStore((s) => s.statuses)
  const provider = request.options.provider ?? settings?.model3d.defaultProvider ?? 'demo'

  const sessionRef = useRef<PrepSession | null>(null)
  const sourceRef = useRef<InputImage | null>(null)
  const currentRef = useRef<PreparedInput | null>(request.options.current ?? null)
  const createdSource = useRef(false)
  const resumed = useRef<SessionMark | null>(null)
  const openedRev = useRef<number | null>(null)
  const canvasRef = useRef<EditorCanvasHandle>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const prepareAbort = useRef<AbortController | null>(null)
  const closed = useRef(false)
  const goAfter = useRef<string | null>(null)
  const refineRef = useRef<{ ops: SessionOp[] } | null>(null)
  const subjectRef = useRef<Rect | null>(null)
  const zoomedOnce = useRef(false)
  const openedView = useRef(false)

  const [phase, setPhase] = useState<'opening' | 'ready' | 'failed'>('opening')
  const [openError, setOpenError] = useState<AppError | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [progress, setProgress] = useState<{ stage: Stage; fraction: number | null } | null>({ stage: 'decode', fraction: null })
  const [session, setSession] = useState<PrepSession | null>(null)
  const [maskSource, setMaskSource] = useState<MaskSource | 'none' | null>(null)
  const [maskVersion, setMaskVersion] = useState(0)
  const [mattingError, setMattingError] = useState<AppError | null>(null)
  const [options, setOptions] = useState<ImagePrepOptions | null>(null)
  const [history, setHistory] = useState({ canUndo: false, canRedo: false })
  const [levels, setLevels] = useState(false)
  const [rev, setRev] = useState(0)
  const [kick, setKick] = useState(0)
  const [result, setResult] = useState<{ rev: number; data: ImagePrepResult } | null>(null)
  const [resultError, setResultError] = useState<AppError | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [output, setOutput] = useState<ImageBitmap | null>(null)
  const [mode, setMode] = useState<ViewMode>('split')
  const [tool, setTool] = useState<Tool>('move')
  const [brush, setBrush] = useState(24)
  const [tolerance, setTolerance] = useState(24)
  const [wandMode, setWandMode] = useState<'add' | 'subtract'>('subtract')
  const [lightBackdrop, setLightBackdrop] = useState(false)
  const [zoom, setZoom] = useState(100)
  const [fixing, setFixing] = useState<PrepFixId | null>(null)
  const [saving, setSaving] = useState(false)
  const [pendingMethod, setPendingMethod] = useState<MattingMethod | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [review, setReview] = useState<ImageReview | null>(currentRef.current?.review ?? null)
  const [reviewState, setReviewState] = useState<{ loading: boolean; error: AppError | null; empty: boolean }>({ loading: false, error: null, empty: false })
  const [lostEdits, setLostEdits] = useState(false)
  const [refine, setRefine] = useState({ edge: 0, feather: 0 })

  const sync = useCallback((): void => {
    const s = sessionRef.current
    if (s === null) return
    // the sliders restart from zero once another edit follows
    const held = refineRef.current
    if (held !== null && held.ops.length > 0 && s.lastOp !== held.ops[held.ops.length - 1]) {
      refineRef.current = null
      setRefine({ edge: 0, feather: 0 })
    }
    setHistory({ canUndo: s.canUndo, canRedo: s.canRedo })
    setOptions(s.options)
    setRev(s.rev)
    setLevels(s.adjustment !== null)
    setMaskSource(s.mask?.source ?? 'none')
  }, [])

  // open: decode, store the source of a new picture, remove the background
  useEffect(() => {
    const controller = new AbortController()
    const report = (p: { stage: PrepStage; fraction: number | null }): void => {
      if (!controller.signal.aborted) setProgress(p)
    }
    const call = { signal: controller.signal, onProgress: report }
    setPhase('opening')
    setOpenError(null)
    setProgress({ stage: 'decode', fraction: null })
    void (async () => {
      const inSlot = (request.options.view ?? null) !== null
      const limits = await limitsOf(provider, inSlot)
      const input = request.input
      let opened: PrepSession
      if (!isStored(input)) {
        const bytes = new Uint8Array(await input.arrayBuffer())
        opened = await PrepSession.open(bytes, input instanceof File ? input.name : null, defaultPrepOptions(provider, limits), limits, call)
        try {
          setProgress({ stage: 'store', fraction: null })
          sourceRef.current = await storeSource(input, bytes, opened.image, request.options.origin, { signal: controller.signal })
          createdSource.current = true
          await opened.matte(call).catch((thrown: unknown) => {
            if (isPrepError(thrown, 'cancelled')) throw thrown
            setMattingError(asAppError(thrown))
          })
        } catch (thrown) {
          await opened.dispose()
          throw thrown
        }
      } else {
        let current = currentRef.current
        if (current === null && input.kind === 'prepared') current = { source: await sourceOf(input).catch(() => null), prepared: input, findings: [], maskSource: null, review: null }
        currentRef.current = current
        if (current !== null) {
          const wasEdited = current.prepared.prep?.manualEdits === true
          const got = await sessionFor(current, provider, call, inSlot)
          opened = got.session
          resumed.current = got.resumed ? opened.mark() : null
          sourceRef.current = current.source
          if (!got.resumed && wasEdited) setLostEdits(true)
        } else {
          const bytes = await loadImageBytes(input, controller.signal)
          opened = await PrepSession.open(bytes, input.origin.type === 'file' ? input.origin.name : null, defaultPrepOptions(provider, limits, { width: input.width, height: input.height }), limits, call)
          sourceRef.current = input
          try {
            await opened.matte(call).catch((thrown: unknown) => {
              if (isPrepError(thrown, 'cancelled')) throw thrown
              setMattingError(asAppError(thrown))
            })
          } catch (thrown) {
            await opened.dispose()
            throw thrown
          }
        }
      }
      if (controller.signal.aborted) {
        await opened.dispose()
        return
      }
      sessionRef.current = opened
      openedRev.current = opened.rev
      setSession(opened)
      setBrush(Math.max(6, Math.round(Math.max(opened.image.width, opened.image.height) * 0.02)))
      // wider tolerance on a photographed background
      setTolerance(opened.mask?.source === 'u2netp' ? WAND_TOLERANCE.model : WAND_TOLERANCE.plain)
      setProgress(null)
      setPhase('ready')
      sync()
    })().catch((thrown: unknown) => {
      if (controller.signal.aborted || isPrepError(thrown, 'cancelled')) return
      setOpenError(asAppError(thrown))
      setProgress(null)
      setPhase('failed')
    })
    return () => controller.abort()
    // One run per request (and per retry).
  }, [request.id, attempt])

  useEffect(
    () => () => {
      prepareAbort.current?.abort()
      const s = sessionRef.current
      sessionRef.current = null
      if (s !== null) void s.dispose()
    },
    []
  )

  // the prepared picture follows every change
  useEffect(() => {
    if (phase !== 'ready') return
    const s = sessionRef.current
    if (s === null) return
    const controller = new AbortController()
    prepareAbort.current = controller
    const timer = setTimeout(() => {
      const at = s.rev
      setPreparing(true)
      s.prepare({ signal: controller.signal }).then(
        (data) => {
          if (controller.signal.aborted) return
          setResult({ rev: at, data })
          setResultError(null)
          setPreparing(false)
        },
        (thrown: unknown) => {
          if (controller.signal.aborted || isPrepError(thrown, 'cancelled')) return
          setResult(null)
          setResultError(asAppError(thrown))
          setPreparing(false)
        }
      )
    }, 220)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [phase, rev, kick])

  // decoded output (the old bitmap stays open until the new one is drawn)
  const outputRef = useRef<ImageBitmap | null>(null)
  useEffect(() => {
    if (result === null) {
      const previous = outputRef.current
      outputRef.current = null
      setOutput(null)
      if (previous !== null) setTimeout(() => previous.close(), 500)
      return
    }
    let stale = false
    void createImageBitmap(new Blob([result.data.bytes.slice()], { type: result.data.mime })).then(
      (bitmap) => {
        if (stale) {
          bitmap.close()
          return
        }
        const previous = outputRef.current
        outputRef.current = bitmap
        setOutput(bitmap)
        if (previous !== null) setTimeout(() => previous.close(), 500)
      },
      () => undefined
    )
    return () => {
      stale = true
    }
  }, [result])
  useEffect(
    () => () => {
      outputRef.current?.close()
      outputRef.current = null
    },
    []
  )

  // operations: one after the other, each followed by a fresh result
  const enqueue = useCallback(
    (work: (s: PrepSession) => Promise<void>, failed: string): void => {
      queue.current = queue.current.then(async () => {
        const s = sessionRef.current
        if (s === null || closed.current) return
        prepareAbort.current?.abort()
        try {
          await work(s)
        } catch (thrown) {
          if (!isPrepError(thrown, 'cancelled')) presentError(thrown, { title: failed, id: 'imageprep-op' })
        } finally {
          if (!closed.current) {
            sync()
            setKick((n) => n + 1)
          }
        }
      })
    },
    [sync]
  )

  const applyOp = useCallback(
    (op: SessionOp): void => {
      enqueue(async (s) => {
        canvasRef.current?.refresh(await s.apply(op))
      }, t('error.edit'))
    },
    [enqueue, t]
  )

  /** Edge sliders (收缩 ↔ 扩张, 羽化): moving one again replaces the latest edit. */
  const commitRefine = (next: { edge: number; feather: number }): void => {
    setRefine(next)
    enqueue(async (s) => {
      const held = refineRef.current
      const mine = held !== null && held.ops.length > 0 && s.lastOp === held.ops[held.ops.length - 1] ? held.ops.length : 0
      for (let i = 0; i < mine; i++) await s.undo()
      const ops: SessionOp[] = []
      const edge: SessionOp = { kind: 'morph', op: next.edge > 0 ? 'grow' : 'shrink', px: Math.abs(next.edge) }
      if (next.edge !== 0 && (await s.apply(edge)) !== null) ops.push(edge)
      const feather: SessionOp = { kind: 'morph', op: 'feather', px: next.feather }
      if (next.feather > 0 && (await s.apply(feather)) !== null) ops.push(feather)
      refineRef.current = { ops }
      canvasRef.current?.refresh('all')
    }, t('error.edit'))
  }

  const undo = (): void => enqueue(async (s) => canvasRef.current?.refresh(await s.undo()), t('error.edit'))
  const redo = (): void => enqueue(async (s) => canvasRef.current?.refresh(await s.redo()), t('error.edit'))

  const runMatting = (method: MattingMethod): void => {
    setMattingError(null)
    enqueue(async (s) => {
      const before = s.options.matting.method
      s.setOptions({ matting: { method } })
      setProgress({ stage: method === 'u2netp' ? 'inference' : 'flood', fraction: null })
      try {
        await s.matte({ onProgress: (p) => setProgress(p) })
        setMaskVersion((n) => n + 1)
      } catch (thrown) {
        s.setOptions({ matting: { method: before } })
        if (!isPrepError(thrown, 'cancelled')) setMattingError(asAppError(thrown))
      } finally {
        setProgress(null)
      }
    }, t('error.matting'))
  }

  const chooseMethod = (method: MattingMethod): void => {
    if (sessionRef.current?.edited === true) setPendingMethod(method)
    else runMatting(method)
  }

  const patchOptions = (patch: Parameters<PrepSession['setOptions']>[0]): void => {
    const s = sessionRef.current
    if (s === null) return
    s.setOptions(patch)
    sync()
  }

  const runFix = (fix: PrepFixId): void => {
    if (fix === 'split-sheet') {
      finishSplit()
      return
    }
    setFixing(fix)
    enqueue(async (s) => {
      try {
        if (fix === 'use-flood') setProgress({ stage: 'flood', fraction: null })
        if (!(await applySessionFix(s, fix, { onProgress: (p) => setProgress(p) }))) toast.info(t('findings.unchanged'), { id: 'imageprep-unchanged' })
        if (fix === 'use-flood') setMaskVersion((n) => n + 1)
        else canvasRef.current?.refresh('all')
      } finally {
        setProgress(null)
        setFixing(null)
      }
    }, t('error.fix'))
  }

  const toggleLevels = (on: boolean): void => {
    enqueue(async (s) => {
      const dirty = await s.autoLevels(on)
      if (dirty === null) toast.info(t('findings.unchanged'), { id: 'imageprep-unchanged' })
      canvasRef.current?.refresh(dirty)
    }, t('error.edit'))
  }

  // leaving
  const leave = (outcome: ImagePrepOutcome | null): void => {
    if (closed.current) return
    closed.current = true
    prepareAbort.current?.abort()
    onClose(outcome)
    if (outcome === null && goAfter.current !== null) onNavigate(goAfter.current)
  }

  const cancel = (): void => {
    const s = sessionRef.current
    sessionRef.current = null
    const current = currentRef.current
    const opened = resumed.current
    if (s !== null && opened !== null && current !== null) {
      void queue.current
        .then(() => s.rewind(opened))
        .catch(() => false)
        .then((kept) => (kept ? rememberSession(current.prepared.id, s) : s.dispose()))
    } else void s?.dispose()
    if (createdSource.current && sourceRef.current !== null) discardImages([sourceRef.current.id])
    leave(null)
  }

  const requestCancel = (to: string | null = null): void => {
    if (saving) return
    goAfter.current = to
    const s = sessionRef.current
    if (s !== null && s.rev !== openedRev.current) setConfirmCancel(true)
    else cancel()
  }

  function finishSplit(): void {
    const source = sourceRef.current
    if (source === null) return
    const s = sessionRef.current
    sessionRef.current = null
    if (s !== null) void s.dispose()
    leave({ action: 'split', source })
  }

  const finish = (): void => {
    const s = sessionRef.current
    if (s === null || saving) return
    const unchanged = currentRef.current
    // unchanged since it opened: 完成 keeps the stored picture, unless the provider now selected takes smaller files
    if (unchanged !== null && openedRev.current === s.rev && (s.limits === null || overLimit(unchanged.prepared.bytes, unchanged.prepared.mime, unchanged.prepared.width, unchanged.prepared.height, s.limits) === null)) {
      sessionRef.current = null
      if (resumed.current !== null) rememberSession(unchanged.prepared.id, s)
      else void s.dispose()
      leave({ action: 'use', ...unchanged, review: review === unchanged.review ? unchanged.review : rekeyReview(review, unchanged.prepared.id) })
      return
    }
    setSaving(true)
    queue.current = queue.current.then(async () => {
      try {
        const data = result !== null && result.rev === s.rev ? result.data : await s.prepare()
        const current = currentRef.current
        const origin: ImageOrigin = current !== null && current.prepared.origin.type === 'sheet_split' ? current.prepared.origin : { type: 'prepared', sourceImageId: sourceRef.current?.id ?? null }
        const stored = await storePrepared(data, origin)
        // session stays alive: reopening continues with this mask
        sessionRef.current = null
        rememberSession(stored.prepared.id, s)
        leave({
          action: 'use',
          source: sourceRef.current,
          prepared: stored.prepared,
          findings: stored.findings,
          maskSource: data.summary.maskSource,
          review: rekeyReview(review, stored.prepared.id)
        })
      } catch (thrown) {
        presentError(thrown, { title: t('error.save'), id: 'imageprep-save' })
        setSaving(false)
      }
    })
  }

  // AI review
  const llm = settings?.llm.defaultProvider ?? null
  const llmReady = llm !== null && statuses.some((row) => row.ref.family === 'llm' && row.ref.id === llm && row.configured)
  const runReview = (): void => {
    const target = sourceRef.current ?? currentRef.current?.prepared ?? null
    if (target === null || settings === null) return
    setReviewState({ loading: true, error: null, empty: false })
    invoke('prompt:direct', {
      requestId: crypto.randomUUID(),
      brief: '',
      platform: settings.defaults.preset.platform,
      style: null,
      assetType: null,
      provider,
      imageIds: [target.id],
      mode: 'llm'
    }).then(
      (answer) => {
        const first = answer.imageReviews[0] ?? null
        setReview(first)
        setReviewState({ loading: false, error: null, empty: first === null })
      },
      (thrown: unknown) => setReviewState({ loading: false, error: asAppError(thrown), empty: false })
    )
  }

  const openSettings = (): void => requestCancel(settingsPath('llm'))

  // tools
  const ready = phase === 'ready' && session !== null
  const editable = ready && !saving && maskSource !== null && maskSource !== 'none'

  const focusSubject = (): void => {
    const box = subjectRef.current
    if (box !== null) canvasRef.current?.focus(box)
  }

  const selectTool = (next: Tool, wand?: 'add' | 'subtract'): void => {
    if (next !== 'move' && !editable) return
    setTool(next)
    if (wand !== undefined) setWandMode(wand)
    if (next === 'move') return
    if (mode !== 'cutout') setMode('cutout')
    if (next !== 'pick' && !zoomedOnce.current && canvasRef.current?.isFit() !== false) {
      zoomedOnce.current = true
      requestAnimationFrame(focusSubject)
    }
  }

  // keyboard
  useHotkey('ctrl+z', undo, { enabled: ready, whileModal: true, inInputs: false })
  useHotkey(['ctrl+y', 'ctrl+shift+z'], redo, { enabled: ready, whileModal: true, inInputs: false })
  useHotkey('v', () => selectTool('move'), { enabled: ready, whileModal: true })
  useHotkey('b', () => selectTool('restore'), { enabled: editable, whileModal: true })
  useHotkey('e', () => selectTool('erase'), { enabled: editable, whileModal: true })
  useHotkey('w', () => selectTool('wand'), { enabled: editable, whileModal: true })
  useHotkey('0', () => canvasRef.current?.fit(), { enabled: ready, whileModal: true })
  useHotkey('[', () => setBrush((r) => Math.max(1, Math.round(r * 0.8))), { enabled: ready, whileModal: true })
  useHotkey(']', () => setBrush((r) => Math.min(600, Math.max(r + 1, Math.round(r * 1.25)))), { enabled: ready, whileModal: true })

  // derived
  const limits = session?.limits ?? null
  const current = result !== null && result.rev === rev ? result.data : null
  const shown = result?.data ?? null
  subjectRef.current = shown?.summary.sourceBBox ?? null
  const findings = shown?.findings ?? []
  const worst = worstSeverity(findings)
  const frame = useMemo(() => {
    const box = shown?.summary.sourceBBox ?? null
    if (box === null || options === null || mode === 'output') return null
    return frameOverlay(box, options.frame, limits).window
  }, [shown, options, limits, mode])
  // for an opaque picture the "own alpha" mask means the whole picture
  const maskText = maskSource === 'input-alpha' && session?.image.hasAlpha === false ? 'none' : maskSource
  const longSide = session !== null ? Math.max(session.image.width, session.image.height) : 1024
  const sizes = useMemo(() => {
    const max = limits?.image.maxSide ?? FRAME_LIMITS.maxSize
    const list = new Set<number>(OUTPUT_SIZES.filter((size) => size <= max && size >= (limits?.image.minSide ?? 0)))
    if (limits !== null) list.add(limits.image.size)
    if (options !== null) list.add(options.frame.size)
    return [...list].sort((a, b) => a - b)
  }, [limits, options])
  const subjectBox = shown?.summary.sourceBBox ?? null
  useEffect(() => {
    if (!ready || subjectBox === null || openedView.current) return
    openedView.current = true
    if (Math.max(subjectBox.w, subjectBox.h) >= SMALL_SUBJECT * longSide) return
    zoomedOnce.current = true
    const target = frame ?? subjectBox
    requestAnimationFrame(() => canvasRef.current?.focus(target))
    // Once per picture, when its first result says where the subject is.
  }, [ready, subjectBox])

  const view = request.options.view ?? null
  const title = view !== null ? `${t('title')} · ${t('forView', { view: t(`view.${view}`) })}` : t('title')
  const backgroundName = (background: PrepBackground): string => t(`framing.backgrounds.${background}`)
  const stageText = progress !== null ? t(`stage.${progress.stage}`) : null

  const tools: Array<{ id: Tool; icon: ReactNode; shortcut?: string }> = [
    { id: 'move', icon: <Hand aria-hidden />, shortcut: 'V' },
    { id: 'erase', icon: <Eraser aria-hidden />, shortcut: 'E' },
    { id: 'restore', icon: <Brush aria-hidden />, shortcut: 'B' },
    { id: 'wand', icon: <Wand2 aria-hidden />, shortcut: 'W' },
    { id: 'pick', icon: <MousePointer2 aria-hidden /> }
  ]

  // u2netp leaves background patches on the subject, the flood fill keeps enclosed gaps
  const touchUp: 'model' | 'flood' | null = !editable ? null : maskSource === 'u2netp' ? 'model' : maskSource === 'flood' ? 'flood' : null

  const touchUpAction = (finding: ImageFinding): ReactNode =>
    editable && TOUCH_UP_FINDINGS.includes(finding.id) ? (
      <Button size="sm" variant="secondary" leadingIcon={<Eraser aria-hidden />} onClick={() => selectTool('erase')}>
        {t('touchUp.start')}
      </Button>
    ) : null

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestCancel()
        }}
      >
        <DialogContent
          hideClose
          className="h-[calc(100vh-48px)] max-h-[880px] max-w-[1360px] app-no-drag"
          // a brush stroke can start just outside the dialog
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className="flex-row items-center gap-4 pr-5 pb-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <DialogTitle className="truncate">{title}</DialogTitle>
              <DialogDescription className="truncate">{t('subtitle')}</DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="mr-1 flex min-w-0 items-center gap-2 text-sm text-muted">
                {current !== null ? (
                  <span className="truncate tabular-nums">{t('footer.output', { size: current.width, bytes: f.bytes(current.bytes.byteLength) })}</span>
                ) : resultError !== null ? (
                  <span className="max-w-[320px] truncate text-danger">{t('footer.notReady', { reason: text(errorText(resultError)) })}</span>
                ) : ready ? (
                  <span className="flex items-center gap-2">
                    <Spinner size="sm" />
                    {t('mode.outputStale')}
                  </span>
                ) : null}
              </div>
              <Button variant="secondary" onClick={() => requestCancel()} aria-disabled={saving || undefined}>
                {t('footer.cancel')}
              </Button>
              <Button variant="primary" leadingIcon={<Check aria-hidden />} loading={saving} disabled={!ready || resultError !== null || (result === null && !preparing)} onClick={finish}>
                {t('footer.done')}
              </Button>
            </div>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 overflow-hidden rounded-b-lg border-t border-line">
            {/* picture */}
            <div className="@container relative flex min-w-0 flex-1 flex-col">
              <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-panel px-2.5">
                <SegmentedControl<ViewMode>
                  size="sm"
                  aria-label={t('mode.label')}
                  value={mode}
                  onValueChange={(next) => {
                    setMode(next)
                    if (next === 'original') setTool('move')
                  }}
                  disabled={!ready}
                  options={[
                    { value: 'split', label: t('mode.split') },
                    { value: 'cutout', label: t('mode.cutout') },
                    { value: 'original', label: t('mode.original') },
                    { value: 'output', label: t('mode.output') }
                  ]}
                />
                <Toolbar floating={false} aria-label={t('tool.label')} className="min-w-0">
                  <ToolbarSeparator />
                  <ToolbarGroup value={tool} onValueChange={(next) => selectTool(next as Tool)} aria-label={t('tool.label')}>
                    {tools.map((entry) => (
                      <ToolbarToggle
                        key={entry.id}
                        value={entry.id}
                        label={t(`tool.${entry.id}`)}
                        shortcut={entry.shortcut}
                        disabled={!ready || (entry.id !== 'move' && !editable)}
                        className="w-auto gap-1 px-1.5 text-sm @[640px]:px-2"
                      >
                        {entry.icon}
                        <span className="hidden @[640px]:inline">{t(`tool.name.${entry.id}`)}</span>
                      </ToolbarToggle>
                    ))}
                  </ToolbarGroup>
                  <ToolbarSeparator />
                  <ToolbarButton label={t('tool.undo')} shortcut={['Ctrl', 'Z']} disabled={!ready || !history.canUndo} onClick={undo}>
                    <Undo2 aria-hidden />
                  </ToolbarButton>
                  <ToolbarButton label={t('tool.redo')} shortcut={['Ctrl', 'Y']} disabled={!ready || !history.canRedo} onClick={redo}>
                    <Redo2 aria-hidden />
                  </ToolbarButton>
                </Toolbar>
              </div>

              <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line bg-panel px-3 text-sm text-muted">
                {!ready ? null : mode === 'output' ? (
                  current !== null ? (
                    <span className="truncate">
                      {t('mode.outputCaption', {
                        size: current.width,
                        background: backgroundName(current.summary.background),
                        ratio: f.percent(Math.round(current.summary.foregroundRatio * 100))
                      })}
                      <span className="pl-2 text-subtle">· {t('mode.outputHint')}</span>
                    </span>
                  ) : (
                    <span>{t('mode.outputStale')}</span>
                  )
                ) : tool === 'restore' || tool === 'erase' ? (
                  <>
                    <div className="flex w-[200px] shrink-0 items-center gap-2">
                      <span className="shrink-0">{t('tool.size')}</span>
                      <Slider
                        aria-label={t('tool.size')}
                        value={brush}
                        min={1}
                        max={Math.max(60, Math.round(longSide * 0.12))}
                        step={1}
                        unit=" px"
                        valueWidth={48}
                        onValueChange={setBrush}
                      />
                    </div>
                    <span className="min-w-0 flex-1 truncate text-subtle" title={t(`tool.hint.${tool}`)}>
                      {t(`tool.hint.${tool}`)}
                    </span>
                  </>
                ) : tool === 'wand' ? (
                  <>
                    <SegmentedControl<'subtract' | 'add'>
                      size="sm"
                      aria-label={t('tool.wandMode')}
                      value={wandMode}
                      onValueChange={setWandMode}
                      options={[
                        { value: 'subtract', label: t('tool.wandSubtract') },
                        { value: 'add', label: t('tool.wandAdd') }
                      ]}
                    />
                    <div className="flex w-[150px] shrink-0 items-center gap-2">
                      <span className="shrink-0">{t('tool.tolerance')}</span>
                      <Slider aria-label={t('tool.tolerance')} value={tolerance} min={2} max={96} step={1} valueWidth={24} onValueChange={setTolerance} />
                    </div>
                    <span className="min-w-0 flex-1 truncate text-subtle" title={t(wandMode === 'subtract' ? 'tool.hint.wand' : 'tool.hint.wandAdd')}>
                      {t(wandMode === 'subtract' ? 'tool.hint.wand' : 'tool.hint.wandAdd')}
                    </span>
                  </>
                ) : tool === 'pick' ? (
                  <span className="truncate text-subtle" title={t('tool.hint.pick')}>
                    {t('tool.hint.pick')}
                  </span>
                ) : touchUp !== null ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {touchUp === 'model' ? <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" /> : <Info aria-hidden className="size-4 shrink-0 text-info" />}
                    <span className={cn('min-w-0 truncate', touchUp === 'model' ? 'text-fg' : 'text-muted')} title={t(`touchUp.${touchUp}`)}>
                      {t(`touchUp.${touchUp}`)}
                    </span>
                    {touchUp === 'model' && (
                      <Button size="sm" variant="secondary" leadingIcon={<Eraser aria-hidden />} className="shrink-0" onClick={() => selectTool('erase')}>
                        {t('touchUp.erase')}
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" leadingIcon={<Wand2 aria-hidden />} className="shrink-0" onClick={() => selectTool('wand', 'subtract')}>
                      {t(touchUp === 'model' ? 'touchUp.wand' : 'touchUp.gap')}
                    </Button>
                  </div>
                ) : (
                  <span className="truncate text-subtle" title={t('tool.hint.move')}>
                    {t('tool.hint.move')}
                  </span>
                )}
              </div>

              {ready ? (
                <EditorCanvas
                  ref={canvasRef}
                  session={session}
                  maskVersion={maskVersion}
                  mode={mode}
                  tool={tool}
                  brushRadius={brush}
                  wandTolerance={tolerance}
                  wandMode={wandMode}
                  decontaminate={options?.matting.decontaminate ?? true}
                  output={output}
                  frame={frame}
                  lightBackdrop={lightBackdrop}
                  locked={!editable || mode === 'original'}
                  labels={{ before: t('mode.before'), after: t('mode.after') }}
                  onOp={applyOp}
                  onZoom={setZoom}
                />
              ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center bg-surface p-8">
                  {phase === 'failed' && openError !== null ? (
                    <ErrorCallout error={openError} title={t('error.open')} onRetry={() => setAttempt((n) => n + 1)} className="max-w-md" />
                  ) : (
                    <div className="flex w-64 flex-col items-center gap-3">
                      <Spinner size="lg" className="text-accent-text" />
                      <Progress
                        variant={progress?.fraction == null ? 'indeterminate' : 'determinate'}
                        value={progress?.fraction != null ? progress.fraction * 100 : null}
                        label={stageText ?? t('stage.decode')}
                        showValue={false}
                      />
                    </div>
                  )}
                </div>
              )}

              {ready && progress !== null && (
                <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center p-3">
                  <div className="flex w-72 items-center gap-2.5 rounded-md border border-line-strong bg-elevated px-3 py-2 shadow-popover">
                    <Spinner className="text-accent-text" />
                    <Progress
                      variant={progress.fraction === null ? 'indeterminate' : 'determinate'}
                      value={progress.fraction !== null ? progress.fraction * 100 : null}
                      label={stageText}
                      showValue={false}
                    />
                  </div>
                </div>
              )}

              {ready && mode !== 'output' && (
                <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-md border border-line-strong/70 bg-panel/85 p-0.5 shadow-toolbar backdrop-blur-md">
                  <IconButton size="sm" label={t('zoom.out')} onClick={() => canvasRef.current?.zoomBy(1 / 1.25)}>
                    <Minus aria-hidden />
                  </IconButton>
                  <span className="w-11 text-center text-sm text-muted tabular-nums">
                    {t('zoom.value', { percent: zoom })}
                  </span>
                  <IconButton size="sm" label={t('zoom.in')} onClick={() => canvasRef.current?.zoomBy(1.25)}>
                    <Plus aria-hidden />
                  </IconButton>
                  <IconButton size="sm" label={t('zoom.fit')} shortcut="0" onClick={() => canvasRef.current?.fit()}>
                    <Maximize aria-hidden />
                  </IconButton>
                  <IconButton size="sm" label={t('zoom.subject')} disabled={shown?.summary.sourceBBox == null} onClick={focusSubject}>
                    <Focus aria-hidden />
                  </IconButton>
                  <IconButton size="sm" label={t('mode.backdrop')} active={lightBackdrop} disabled={mode === 'original'} onClick={() => setLightBackdrop((on) => !on)}>
                    <Sun aria-hidden />
                  </IconButton>
                </div>
              )}
            </div>

            {/* side panel */}
            <aside className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel">
              <Section
                title={t('findings.title')}
                icon={<ScanSearch aria-hidden />}
                summary={
                  !ready ? null : worst === null ? (
                    current !== null ? (
                      t('findings.summaryNone')
                    ) : null
                  ) : (
                    <Badge tone={worst === 'block' ? 'danger' : worst === 'warn' ? 'warning' : 'info'} size="sm">
                      {t('findings.summaryCount', { count: findings.length })}
                    </Badge>
                  )
                }
              >
                {lostEdits && (
                  <Callout tone="info" compact className="mb-2" onDismiss={() => setLostEdits(false)}>
                    {t('footer.resumeLost')}
                  </Callout>
                )}
                {resultError !== null ? (
                  <ErrorCallout error={resultError} title={t('error.prepare')} compact />
                ) : shown === null ? (
                  <p className="flex items-center gap-2 text-sm text-subtle">
                    <Spinner size="sm" />
                    {t('findings.pending')}
                  </p>
                ) : findings.length === 0 ? (
                  <p className="flex items-start gap-2 text-base text-fg">
                    <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                    {t('findings.none')}
                  </p>
                ) : (
                  <FindingList
                    findings={findings}
                    upscaled={options?.frame.allowUpscale ?? false}
                    onFix={runFix}
                    fixing={fixing}
                    hideFixes={sourceRef.current === null || currentRef.current?.prepared.origin.type === 'sheet_split' ? ['split-sheet'] : []}
                    renderAction={touchUpAction}
                  />
                )}

                <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-sm text-muted">{t('ai.hint')}</span>
                    <Button size="sm" variant="secondary" loading={reviewState.loading} disabled={!ready || !llmReady} onClick={runReview}>
                      {review !== null ? t('ai.rerun') : t('ai.run')}
                    </Button>
                  </div>
                  {!llmReady && (
                    <p className="text-sm text-subtle">
                      {t('ai.notConfigured')}{' '}
                      <button type="button" className="cursor-default rounded-xs text-accent-text underline-offset-2 hover:underline" onClick={openSettings}>
                        {t('ai.openSettings')}
                      </button>
                    </p>
                  )}
                  {reviewState.error !== null && <ErrorCallout error={reviewState.error} title={t('ai.failed')} compact onRetry={runReview} />}
                  {reviewState.empty && (
                    <Callout tone="info" compact>
                      {t('ai.noReview')}
                    </Callout>
                  )}
                  {review !== null && <ReviewCard review={review} />}
                </div>
              </Section>

              <Section title={t('matting.title')}>
                <div className="flex flex-col gap-3">
                  <Field label={t('matting.method')} hint={options !== null ? t(`matting.methodHint.${options.matting.method}`) : undefined}>
                    <Select<MattingMethod>
                      size="sm"
                      value={options?.matting.method ?? 'auto'}
                      onValueChange={chooseMethod}
                      disabled={!ready || saving}
                      options={(['auto', 'flood', 'u2netp', 'none'] as const).map((method) => ({ value: method, label: t(`matting.methods.${method}`) }))}
                    />
                  </Field>
                  {maskText !== null && (
                    <p className="flex items-start gap-2 text-sm text-muted">
                      <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
                      <span>{t(`matting.used.${maskText}`)}</span>
                    </p>
                  )}
                  {mattingError !== null && (
                    <ErrorCallout
                      error={mattingError}
                      title={t('matting.failed')}
                      compact
                      action={
                        <Button size="sm" variant="outline" onClick={() => runMatting('none')}>
                          {t('matting.useWhole')}
                        </Button>
                      }
                    />
                  )}
                  <Field layout="inline" label={t('matting.refine')} hint={t('matting.refineHint')}>
                    <Switch
                      size="sm"
                      checked={options?.matting.refine ?? true}
                      disabled={!ready || saving}
                      onCheckedChange={(on) => {
                        patchOptions({ matting: { refine: on } })
                        // only a model mask has an edge to refine
                        if (maskSource === 'u2netp' && sessionRef.current?.edited !== true) runMatting(options?.matting.method ?? 'auto')
                      }}
                    />
                  </Field>
                  <Field layout="inline" label={t('matting.decontaminate')} hint={t('matting.decontaminateHint')}>
                    <Switch size="sm" checked={options?.matting.decontaminate ?? true} disabled={!ready || saving} onCheckedChange={(on) => patchOptions({ matting: { decontaminate: on } })} />
                  </Field>
                  <Field label={t('matting.threshold')} hint={t('matting.thresholdHint')}>
                    <Slider
                      value={options?.frame.alphaThreshold ?? 128}
                      min={8}
                      max={248}
                      step={8}
                      disabled={!ready || saving}
                      onValueChange={(value) => patchOptions({ frame: { alphaThreshold: value } })}
                    />
                  </Field>
                  <Field label={t('matting.edge')} hint={t('matting.edgeHint')}>
                    <Slider
                      value={refine.edge}
                      min={-EDGE_RANGE}
                      max={EDGE_RANGE}
                      step={1}
                      disabled={!editable}
                      formatValue={(value) => t('matting.px', { value: value > 0 ? `+${value}` : String(value) })}
                      marks={[{ value: 0 }]}
                      onValueChange={(value) => setRefine((now) => ({ ...now, edge: value }))}
                      onValueCommit={(value) => commitRefine({ ...refine, edge: value })}
                    />
                  </Field>
                  <Field label={t('matting.feather')}>
                    <Slider
                      value={refine.feather}
                      min={0}
                      max={FEATHER_MAX}
                      step={1}
                      disabled={!editable}
                      formatValue={(value) => t('matting.px', { value: String(value) })}
                      onValueChange={(value) => setRefine((now) => ({ ...now, feather: value }))}
                      onValueCommit={(value) => commitRefine({ ...refine, feather: value })}
                    />
                  </Field>
                  <Field layout="inline" label={t('matting.cleanup')}>
                    <Button size="sm" loading={fixing === 'remove-islands'} disabled={!editable} onClick={() => runFix('remove-islands')}>
                      {t('matting.cleanupRun')}
                    </Button>
                  </Field>
                  <Field layout="inline" label={t('matting.levels')} hint={t('matting.levelsHint')}>
                    <Switch size="sm" checked={levels} disabled={!ready || saving} onCheckedChange={toggleLevels} />
                  </Field>
                </div>
              </Section>

              <Section title={t('framing.title')}>
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-subtle">{t('framing.auto')}</p>
                  <Field
                    label={t('framing.ratio')}
                    hint={limits !== null ? t('framing.ratioHint', { value: f.percent(Math.round(limits.image.foregroundRatio * 100)) }) : undefined}
                  >
                    <Slider
                      value={Math.round((options?.frame.foregroundRatio ?? FRAME_LIMITS.defaultRatio) * 100)}
                      min={FRAME_LIMITS.minRatio * 100}
                      max={FRAME_LIMITS.maxRatio * 100}
                      step={1}
                      unit="%"
                      disabled={!ready || saving}
                      onValueChange={(value) => patchOptions({ frame: { foregroundRatio: value / 100 } })}
                    />
                  </Field>
                  <Field
                    label={t('framing.size')}
                    hint={current !== null && options !== null && current.width < options.frame.size ? t('framing.sizeActual', { size: current.width }) : undefined}
                  >
                    <Select<string>
                      size="sm"
                      value={String(options?.frame.size ?? 1024)}
                      onValueChange={(value) => patchOptions({ frame: { size: Number(value) } })}
                      disabled={!ready || saving}
                      options={sizes.map((size) => ({ value: String(size), label: t('framing.sizeOption', { size }) }))}
                    />
                  </Field>
                  <Field layout="inline" label={t('framing.upscale')}>
                    <Switch
                      size="sm"
                      checked={options?.frame.allowUpscale ?? false}
                      disabled={!ready || saving}
                      onCheckedChange={(on) => patchOptions({ frame: { allowUpscale: on } })}
                    />
                  </Field>
                  <Field
                    label={t('framing.background')}
                    hint={
                      options?.frame.background === 'auto' && current !== null
                        ? t('framing.autoPicked', { background: backgroundName(current.summary.background) })
                        : undefined
                    }
                  >
                    <SegmentedControl<Background>
                      size="sm"
                      fullWidth
                      className="[&>button]:flex-auto"
                      value={options?.frame.background ?? 'auto'}
                      onValueChange={(value) => patchOptions({ frame: { background: value } })}
                      disabled={!ready || saving}
                      options={(['auto', 'white', 'gray', 'transparent'] as const).map((background) => ({ value: background, label: t(`framing.backgrounds.${background}`) }))}
                    />
                  </Field>
                </div>
              </Section>
            </aside>
          </div>

        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={pendingMethod !== null}
        onOpenChange={(open) => {
          if (!open) setPendingMethod(null)
        }}
        title={t('matting.rerunTitle')}
        description={t('matting.rerunBody')}
        confirmLabel={t('matting.rerunConfirm')}
        onConfirm={() => {
          if (pendingMethod !== null) runMatting(pendingMethod)
          setPendingMethod(null)
        }}
      />
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        tone="danger"
        title={t('cancelConfirm.title')}
        description={t('cancelConfirm.body')}
        confirmLabel={t('cancelConfirm.confirm')}
        cancelLabel={t('cancelConfirm.keep')}
        onConfirm={cancel}
      />
    </>
  )
}

function ReviewCard({ review }: { review: ImageReview }) {
  const { t } = useTranslation('imageprep')
  const text = useText()
  const checks: Array<[string, boolean]> = [
    ['singleSubject', review.singleSubject],
    ['fullyInFrame', review.fullyInFrame],
    ['backgroundClean', review.backgroundClean],
    ['lightingFlat', review.lightingFlat],
    ['lowPerspectiveDistortion', review.lowPerspectiveDistortion],
    ['poseRiggable', review.poseRiggable],
    ['noText', !review.hasTextOrWatermark],
    ['noTransparent', !review.hasTransparentOrReflectiveParts],
    ['noThin', !review.hasThinStructures]
  ]
  const failing = checks.filter(([, ok]) => !ok)
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line bg-raised px-2.5 py-2">
      <div className="flex items-center gap-2">
        <Badge tone={review.verdict === 'ready' ? 'success' : review.verdict === 'fix' ? 'warning' : 'danger'}>{t(`ai.verdict.${review.verdict}`)}</Badge>
        <span className="text-sm text-muted tabular-nums">{t('ai.score', { score: Math.round(review.score) })}</span>
      </div>
      <p className="text-sm text-fg" data-selectable>
        {text(review.summary)}
      </p>
      {failing.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {failing.map(([key]) => (
            <Badge key={key} tone="warning" appearance="outline" size="sm">
              {t(`ai.problem.${key}`)}
            </Badge>
          ))}
        </div>
      )}
      {review.fixes.length > 0 && (
        <ul className="flex list-disc flex-col gap-0.5 pl-4 text-sm text-muted">
          {review.fixes.map((fix, index) => (
            <li key={`${fix.code}-${index}`}>{text(fix.reason)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
