// Quick-drop items, kept in a store: preparation and submission go on while another page is open.
//
//   preparing --> ready --(生成)--> submitting --> job
//       |           ^  \                |
//       v           |   `-> confirm <---'      (content rights / cost limit)
//    refused        `------ blocked or failed submission

import { create } from 'zustand'
import type { AppError, ImageId, JobId } from '@shared/common'
import type { ImageOrigin, InputImage } from '@shared/domain/image'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import type { PreflightAcks, PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import type { PresetSelection } from '@shared/domain/preset'
import type { Model3dProviderId } from '@shared/domain/provider'
import { autoPrepareImage, blockingChecks, buildGenerateRequest, oneClick, runPreflight, submitChecked } from '@/features/flows'
import type { AutoPrepareProgress, AutoPrepareResult, BuiltRequest, GenerateIntent, PixelSize, SubmitOutcome } from '@/features/flows'
import { isPrepError, noSubjectError } from '@/features/imageprep/engine'
import { loadImageBytes } from '@/features/imageprep/pipeline'
import { translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { registerImageHolder, releaseImages, unheldImages } from '@/lib/imageHolds'
import { readStored, writeStored } from '@/lib/storage'
import { projectKey, useEngineStore, useJobsStore, useProvidersStore, useSettingsStore } from '@/stores'
import { registerReset } from '@/stores/registry'
import { baseName, slugOfDrop } from './naming'

export type DropPhase = 'preparing' | 'refused' | 'ready' | 'submitting' | 'job'

export interface DropProgress {
  stage: AutoPrepareProgress['stage'] | 'fetch'
  /** Whole preparation 0..1, monotonic; null = unknown. */
  fraction: number | null
}

export interface DropCheck {
  status: 'loading' | 'ready' | 'error'
  report: PreflightReport | null
  built: BuiltRequest | null
  error: AppError | null
}

export interface DropConfirm {
  report: PreflightReport
  rights: boolean
  /** Above `defaults.confirmCostAboveCredits`, or no estimate (PF-ACC-03). */
  cost: boolean
}

export interface DropItem {
  id: string
  createdAt: number
  provider: Model3dProviderId
  name: string
  fileName: string | null
  /** Clipboard or web address, null = file. */
  origin: ImageOrigin | null
  previewUrl: string | null
  phase: DropPhase
  progress: DropProgress | null
  prepared: AutoPrepareResult | null
  error: AppError | null
  sourceImageId: ImageId | null
  /** Pixel size of the file when it was stored smaller, null = as given. */
  reducedFrom: PixelSize | null
  selection: PresetSelection
  /** Project path, `null` = library only, `undefined` = default. */
  target: string | null | undefined
  check: DropCheck | null
  confirm: DropConfirm | null
  submitError: AppError | null
  jobId: JobId | null
  job: Job | null
  /** Shown by the queue at least once. The card goes when the job leaves the queue. */
  jobSeen: boolean
}

interface QuickDropState {
  /** Newest first. */
  items: DropItem[]
}

const initial: QuickDropState = { items: [] }

export const useQuickDrop = create<QuickDropState>()(() => initial)

// what outlives the window

const STORAGE_KEY = 'm3d.home.quickdrop'

interface Remembered {
  jobs: JobId[]
  images: ImageId[]
}

function readRemembered(): Remembered {
  const strings = <T extends string>(value: unknown): T[] => (Array.isArray(value) ? value.filter((entry): entry is T => typeof entry === 'string') : [])
  const stored = readStored(STORAGE_KEY) as Partial<Remembered> | null
  return { jobs: strings<JobId>(stored?.jobs), images: strings<ImageId>(stored?.images) }
}

const remembered = readRemembered()

// Bookkeeping that is not render state.
const controllers = new Map<string, AbortController>()
const checkRuns = new Map<string, number>()
let counter = 0
const tracked = new Set<JobId>(remembered.jobs)
const owned = new Set<ImageId>()
/** Pictures left by waiting drops of the last session. */
let leftovers: ImageId[] = remembered.images
let restored = false

function remember(): void {
  const value: Remembered = { jobs: [...tracked], images: [...new Set([...leftovers, ...owned])] }
  writeStored(STORAGE_KEY, value)
}

registerReset(() => {
  for (const controller of controllers.values()) controller.abort()
  controllers.clear()
  checkRuns.clear()
  tracked.clear()
  owned.clear()
  leftovers = []
  restored = false
  remember()
  for (const item of useQuickDrop.getState().items) if (item.previewUrl !== null) URL.revokeObjectURL(item.previewUrl)
  useQuickDrop.setState(initial)
})

function find(id: string): DropItem | undefined {
  return useQuickDrop.getState().items.find((item) => item.id === id)
}

function patch(id: string, change: Partial<DropItem>): void {
  useQuickDrop.setState((state) => ({ items: state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) }))
}

function remove(id: string): void {
  checkRuns.delete(id)
  useQuickDrop.setState((state) => ({ items: state.items.filter((item) => item.id !== id) }))
}

// stored pictures of a drop

function imagesOf(item: DropItem): ImageId[] {
  if (item.prepared !== null) return [item.prepared.source.id, item.prepared.prepared.id]
  return item.sourceImageId !== null ? [item.sourceImageId] : []
}

/** The library stores equal bytes once: two drops of one file share pictures. */
function usedElsewhere(imageId: ImageId, itemId: string): boolean {
  return useQuickDrop.getState().items.some((item) => item.id !== itemId && item.phase !== 'job' && imagesOf(item).includes(imageId))
}

/** False for a picture the library already had (same bytes). */
function createdSince(image: InputImage, since: number): boolean {
  return Date.parse(image.createdAt) >= since - 2000
}

function claim(images: readonly InputImage[], since: number): void {
  let changed = false
  for (const image of images) {
    if (!createdSince(image, since) || owned.has(image.id)) continue
    owned.add(image.id)
    changed = true
  }
  if (changed) remember()
}

/** Deletes pictures no other screen uses. `images:delete` keeps those of asset versions and queued jobs. */
function discardImages(ids: readonly ImageId[], itemId: string): void {
  const gone = ids.filter((id) => owned.has(id) && !usedElsewhere(id, itemId))
  if (gone.length === 0) return
  for (const id of gone) owned.delete(id)
  remember()
  releaseImages(gone, { by: 'home' })
}

registerImageHolder('home', () => useQuickDrop.getState().items.flatMap(imagesOf))

function handOn(ids: readonly ImageId[]): void {
  let changed = false
  for (const id of ids) changed = owned.delete(id) || changed
  if (changed) remember()
}

function sweepLeftovers(): void {
  if (leftovers.length === 0) return
  const ids = unheldImages(leftovers, 'home')
  if (ids.length === 0) return
  invoke('images:delete', { ids })
    .then(() => {
      leftovers = leftovers.filter((id) => !ids.includes(id))
      remember()
    })
    // retried at the next start
    .catch(() => undefined)
}

// reading a pre-flight report

export interface ReportReading {
  blocks: PreflightCheck[]
  warnings: PreflightCheck[]
  notes: PreflightCheck[]
  cost: PreflightCheck | null
  rights: PreflightCheck | null
}

/** PF-ACC-03 and -04 clear on confirmation, PF-ACC-05 (delivery target) stops only for a missing project folder. */
function stopsQuickDrop(check: PreflightCheck, targetGone: boolean): boolean {
  return targetGone && check.id === 'PF-ACC-05' && check.severity === 'warn'
}

export function isGoneTarget(path: string | null | undefined, missing = useEngineStore.getState().missingProjects): boolean {
  if (path === null || path === undefined) return false
  const key = projectKey(path)
  return missing.some((project) => projectKey(project.path) === key)
}

export function readReport(report: PreflightReport, targetGone = false): ReportReading {
  const failing = report.checks.filter((check) => check.status === 'fail')
  return {
    blocks: [...blockingChecks(report), ...failing.filter((check) => stopsQuickDrop(check, targetGone))],
    warnings: failing.filter((check) => check.severity === 'warn' && check.id !== 'PF-ACC-04' && !stopsQuickDrop(check, targetGone)),
    notes: failing.filter((check) => check.severity === 'info'),
    cost: failing.find((check) => check.id === 'PF-ACC-03') ?? null,
    rights: failing.find((check) => check.id === 'PF-ACC-04') ?? null
  }
}

// preparing

// decode -> store the original -> `prepare` call (matting, framing, encoding, measuring) -> store the result
const BAR = {
  decodeEnd: 0.1,
  storedSource: 0.12,
  callStart: 0.15,
  callSpan: 0.8,
  /** Loading the matting model (`model`, `session`) is outside the 0..1 scale of the call. */
  setupModel: 0.08,
  setupSession: 0.12,
  storedResult: 0.97
} as const

/** Maps the reports onto one monotonic bar. null = change too small to render. */
function prepareBar(): (reported: AutoPrepareProgress) => DropProgress | null {
  let shown: DropProgress | null = null
  let setupFrom: number | null = null
  let stores = 0
  return (reported) => {
    const at = shown?.fraction ?? 0
    let fraction: number
    switch (reported.stage) {
      case 'decode':
        fraction = BAR.decodeEnd * (reported.fraction ?? 0.5)
        break
      case 'store':
        stores += 1
        fraction = stores === 1 ? BAR.storedSource : BAR.storedResult
        break
      case 'model':
        setupFrom ??= at
        fraction = setupFrom + BAR.setupModel * (reported.fraction ?? 0)
        break
      case 'session':
        setupFrom ??= at
        fraction = setupFrom + BAR.setupSession
        break
      default:
        fraction = BAR.callStart + BAR.callSpan * (reported.fraction ?? 0)
    }
    const progress: DropProgress = { stage: reported.stage, fraction: Math.max(fraction, at) }
    if (shown !== null && shown.stage === progress.stage && (progress.fraction ?? 0) - (shown.fraction ?? 0) < 0.02) return null
    shown = progress
    return progress
  }
}

/** `again` = previous result when the picture is prepared for another provider. */
async function prepare(id: string, file: Blob, controller: AbortController, provider: Model3dProviderId, again: AutoPrepareResult | null = null): Promise<void> {
  const item = find(id)
  if (item === undefined) return
  const since = Date.now()
  const origin = again?.source.origin ?? item.origin
  const bar = prepareBar()
  let sourceId: ImageId | null = again?.source.id ?? null

  try {
    const prepared = await autoPrepareImage(file, {
      provider,
      // Chromium invents a file name for a pasted bitmap
      ...(origin !== null ? { origin } : {}),
      signal: controller.signal,
      onProgress: (reported) => {
        const progress = bar(reported)
        if (progress !== null) patch(id, { progress })
      },
      onSourceStored: (source) => {
        sourceId = source.id
        claim([source], since)
        if (find(id)?.phase === 'preparing') patch(id, { sourceImageId: source.id })
      }
    })
    claim([prepared.source, prepared.prepared], since)
    const current = find(id)
    if (current === undefined) {
      discardImages([prepared.source.id, prepared.prepared.id], id)
      return
    }
    if (current.previewUrl !== null) URL.revokeObjectURL(current.previewUrl)
    patch(id, {
      phase: 'ready',
      provider,
      prepared,
      reducedFrom: again !== null ? current.reducedFrom : prepared.reducedFrom,
      progress: null,
      previewUrl: null,
      sourceImageId: null,
      error: null
    })
    if (again !== null) discardImages([again.source.id, again.prepared.id].filter((old) => old !== prepared.source.id && old !== prepared.prepared.id), id)
    const wanted = useSettingsStore.getState().settings?.model3d.defaultProvider
    if (wanted !== undefined && wanted !== provider) void retarget(id, wanted)
    else void checkDrop(id)
  } catch (thrown) {
    const noSubject = isPrepError(thrown, 'no_subject')
    const error = noSubject ? noSubjectError() : asAppError(thrown)
    const current = find(id)
    if (current === undefined) {
      if (sourceId !== null) discardImages([sourceId], id)
      return
    }
    if (error.kind === 'cancelled') {
      dismissDrop(id)
      return
    }
    if (again !== null) discardImages([again.prepared.id], id)
    if (noSubject && sourceId !== null) discardImages([sourceId], id)
    patch(id, { phase: 'refused', error, progress: null, prepared: null, sourceImageId: noSubject ? null : sourceId, check: null, confirm: null })
  } finally {
    if (controllers.get(id) === controller) controllers.delete(id)
  }
}

/** `pasted` = clipboard bitmap. Returns null while the settings are not loaded. */
export function addDrop(file: Blob, options: { pasted?: boolean } = {}): string | null {
  const fileName = options.pasted !== true && file instanceof File && file.name !== '' ? file.name : null
  const started = begin({
    name: fileName !== null ? baseName(fileName) : translate('home:drop.pastedName'),
    fileName,
    origin: fileName === null ? { type: 'clipboard' } : null,
    previewUrl: URL.createObjectURL(file),
    progress: null
  })
  if (started === null) return null
  void prepare(started.id, file, started.controller, started.provider)
  return started.id
}

export function addRemoteDrop(url: string): string | null {
  let fileName: string | null = null
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop()
    fileName = last !== undefined && last !== '' ? decodeURIComponent(last) : null
  } catch {
    fileName = null
  }
  const started = begin({
    name: fileName !== null ? baseName(fileName) : translate('home:drop.pastedName'),
    fileName,
    origin: { type: 'url', url },
    previewUrl: null,
    progress: { stage: 'fetch', fraction: null }
  })
  if (started === null) return null
  const { id, controller, provider } = started
  void (async () => {
    try {
      const fetched = await invoke('images:fetchRemote', { url })
      if (controller.signal.aborted) return
      const file = new File([fetched.bytes as Uint8Array<ArrayBuffer>], fetched.name, { type: fetched.mime })
      patch(id, { fileName: fetched.name, name: baseName(fetched.name), previewUrl: URL.createObjectURL(file) })
      await prepare(id, file, controller, provider)
    } catch (thrown) {
      controllers.delete(id)
      if (find(id) !== undefined) patch(id, { phase: 'refused', error: asAppError(thrown), progress: null })
    }
  })()
  return id
}

function begin(start: Pick<DropItem, 'name' | 'fileName' | 'origin' | 'previewUrl' | 'progress'>): { id: string; controller: AbortController; provider: Model3dProviderId } | null {
  const settings = useSettingsStore.getState().settings
  if (settings === null) {
    if (start.previewUrl !== null) URL.revokeObjectURL(start.previewUrl)
    return null
  }
  const id = `drop-${++counter}`
  const controller = new AbortController()
  controllers.set(id, controller)
  const provider = settings.model3d.defaultProvider
  const item: DropItem = {
    id,
    createdAt: Date.now(),
    provider,
    ...start,
    phase: 'preparing',
    prepared: null,
    error: null,
    sourceImageId: null,
    reducedFrom: null,
    selection: settings.defaults.preset,
    target: undefined,
    check: null,
    confirm: null,
    submitError: null,
    jobId: null,
    job: null,
    jobSeen: false
  }
  useQuickDrop.setState((state) => ({ items: [item, ...state.items] }))
  return { id, controller, provider }
}

// following the default provider

function sameImageLimits(a: Model3dProviderId, b: Model3dProviderId): boolean {
  const catalogs = useProvidersStore.getState().catalogs?.model3d
  const first = catalogs?.find((catalog) => catalog.id === a)
  const second = catalogs?.find((catalog) => catalog.id === b)
  if (first === undefined || second === undefined) return false
  return JSON.stringify(first.image) === JSON.stringify(second.image)
}

async function storedFile(image: InputImage, signal: AbortSignal): Promise<File> {
  const bytes = (await loadImageBytes(image, signal)) as Uint8Array<ArrayBuffer>
  const name = image.origin.type === 'file' ? image.origin.name : (image.path.split('/').pop() ?? 'image')
  return new File([bytes], name, { type: image.mime })
}

/** Moves a waiting picture to another provider, and prepares it again when the image limits differ. */
async function retarget(id: string, provider: Model3dProviderId): Promise<void> {
  const item = find(id)
  if (item === undefined || item.phase !== 'ready' || item.prepared === null || item.provider === provider) return
  checkRuns.set(id, (checkRuns.get(id) ?? 0) + 1)
  if (sameImageLimits(item.provider, provider)) {
    patch(id, { provider, check: null, confirm: null, submitError: null })
    void checkDrop(id)
    return
  }
  const previous = item.prepared
  const controller = new AbortController()
  controllers.set(id, controller)
  patch(id, { phase: 'preparing', provider, progress: null, check: null, confirm: null, submitError: null })
  let file: File
  try {
    file = await storedFile(previous.source, controller.signal)
  } catch (thrown) {
    if (controllers.get(id) === controller) controllers.delete(id)
    if (!controller.signal.aborted) patch(id, { phase: 'refused', error: asAppError(thrown), progress: null })
    return
  }
  if (controller.signal.aborted) return
  await prepare(id, file, controller, provider, previous)
}

useSettingsStore.subscribe((state, before) => {
  const provider = state.settings?.model3d.defaultProvider
  if (provider !== undefined && before.settings !== null && provider !== before.settings.model3d.defaultProvider) {
    for (const item of useQuickDrop.getState().items) void retarget(item.id, provider)
  }
  followJobs()
})

// checking

function intentOf(item: DropItem, prepared: AutoPrepareResult, deliverTo: string | null | undefined): GenerateIntent {
  const name = item.name.trim()
  return {
    provider: item.provider,
    input: { mode: 'image', imageId: prepared.prepared.id },
    selection: item.selection,
    name: name !== '' ? name : translate('home:drop.untitled'),
    slug: slugOfDrop(item).slug,
    brief: item.fileName !== null ? baseName(item.fileName) : null,
    deliverTo
  }
}

export async function checkDrop(id: string): Promise<void> {
  const item = find(id)
  const settings = useSettingsStore.getState().settings
  if (item === undefined || item.prepared === null || item.phase === 'preparing' || settings === null) return
  const run = (checkRuns.get(id) ?? 0) + 1
  checkRuns.set(id, run)
  patch(id, { check: { status: 'loading', report: item.check?.report ?? null, built: item.check?.built ?? null, error: null } })
  try {
    const built = await buildGenerateRequest(intentOf(item, item.prepared, item.target), settings)
    const report = await runPreflight(built.request, item.prepared.findings)
    if (checkRuns.get(id) !== run) return
    patch(id, { check: { status: 'ready', report, built, error: null } })
  } catch (thrown) {
    if (checkRuns.get(id) !== run) return
    patch(id, { check: { status: 'error', report: null, built: null, error: asAppError(thrown) } })
  }
}

export function renameDrop(id: string, name: string): void {
  patch(id, { name })
}

export function setDropSelection(id: string, selection: PresetSelection): void {
  patch(id, { selection, check: null, submitError: null })
  void checkDrop(id)
}

/** `null` = keep the result in the library only. */
export function setDropTarget(id: string, target: string | null): void {
  patch(id, { target, submitError: null })
  void checkDrop(id)
}

// submitting

function applyOutcome(id: string, outcome: SubmitOutcome, built: BuiltRequest): void {
  if (outcome.status === 'submitted') {
    const item = find(id)
    if (item !== undefined) handOn(imagesOf(item))
    tracked.add(outcome.job.id)
    remember()
    patch(id, { phase: 'job', jobId: outcome.job.id, job: outcome.job, jobSeen: false, confirm: null, submitError: null })
    followJobs()
    expectJob(id, outcome.job.id)
    return
  }
  patch(id, {
    phase: 'ready',
    check: { status: 'ready', report: outcome.report, built, error: null },
    confirm: outcome.status === 'needs_confirmation' ? { report: outcome.report, rights: outcome.rights, cost: outcome.cost } : null
  })
}

export function shownTarget(item: DropItem): string | null | undefined {
  return item.target !== undefined ? item.target : item.check?.built?.deliverTo
}

export async function submitDrop(id: string): Promise<void> {
  const item = find(id)
  const settings = useSettingsStore.getState().settings
  if (item === undefined || item.prepared === null || settings === null || item.phase !== 'ready') return
  const report = item.check?.report ?? null
  if (report !== null) {
    const reading = readReport(report, isGoneTarget(shownTarget(item)))
    if (reading.blocks.length > 0) return
    if (reading.cost !== null || reading.rights !== null) {
      patch(id, { confirm: { report, rights: reading.rights !== null, cost: reading.cost !== null }, submitError: null })
      return
    }
  }
  patch(id, { phase: 'submitting', submitError: null })
  try {
    const outcome = await oneClick(intentOf(item, item.prepared, shownTarget(item)), item.prepared.findings, settings)
    if (find(id) !== undefined) applyOutcome(id, outcome, outcome.built)
  } catch (thrown) {
    if (find(id) === undefined) return
    patch(id, { phase: 'ready', submitError: asAppError(thrown) })
    void checkDrop(id)
  }
}

export function cancelConfirm(id: string): void {
  patch(id, { confirm: null })
}

export async function confirmDrop(id: string, remember = false): Promise<void> {
  const item = find(id)
  const settings = useSettingsStore.getState().settings
  if (item === undefined || item.prepared === null || item.confirm === null || item.phase !== 'ready' || settings === null) return
  const asked = item.confirm
  patch(id, { phase: 'submitting', confirm: null, submitError: null })
  const acks: PreflightAcks = { costAmount: asked.cost ? (asked.report.cost?.max ?? 0) : null, contentRights: asked.rights || settings.defaults.contentRightsAcknowledged }
  try {
    if (asked.rights && remember) await useSettingsStore.getState().patch({ defaults: { contentRightsAcknowledged: true } }).catch(() => undefined)
    const built = await buildGenerateRequest(intentOf(item, item.prepared, shownTarget(item)), settings)
    const report = await runPreflight({ ...built.request, acks }, item.prepared.findings)
    const outcome = await submitChecked(report, acks)
    if (find(id) !== undefined) applyOutcome(id, outcome, built)
  } catch (thrown) {
    if (find(id) === undefined) return
    patch(id, { phase: 'ready', submitError: asAppError(thrown) })
    void checkDrop(id)
  }
}

// job cards follow the queue

/** Time for the queue to show a new job before its card is removed. */
const JOB_SEEN_WITHIN_MS = 5000

function dropJobCard(item: DropItem): void {
  if (item.jobId !== null && tracked.delete(item.jobId)) remember()
  remove(item.id)
}

function restoreJobs(): void {
  const queue = useJobsStore.getState()
  const settings = useSettingsStore.getState().settings
  if (restored || queue.status !== 'ready' || settings === null) return
  restored = true
  const shown = new Set(useQuickDrop.getState().items.map((item) => item.jobId))
  const cards: DropItem[] = []
  let forgot = false
  for (const jobId of [...tracked]) {
    const job = queue.jobs[jobId]
    if (job === undefined || isJobSettled(job.status)) {
      if (!shown.has(jobId)) forgot = tracked.delete(jobId) || forgot
      continue
    }
    if (shown.has(jobId)) continue
    cards.push({
      id: `drop-${++counter}`,
      createdAt: Date.parse(job.createdAt),
      provider: job.provider ?? settings.model3d.defaultProvider,
      name: job.title,
      fileName: null,
      origin: null,
      previewUrl: null,
      phase: 'job',
      progress: null,
      prepared: null,
      error: null,
      sourceImageId: null,
      reducedFrom: null,
      selection: (job.request.kind === 'generate' ? job.request.preset : null) ?? settings.defaults.preset,
      target: undefined,
      check: null,
      confirm: null,
      submitError: null,
      jobId,
      job,
      jobSeen: true
    })
  }
  if (forgot) remember()
  if (cards.length === 0) return
  cards.sort((a, b) => b.createdAt - a.createdAt)
  useQuickDrop.setState((state) => ({ items: [...state.items, ...cards] }))
}

function followJobs(): void {
  const queue = useJobsStore.getState()
  if (queue.status !== 'ready') return
  restoreJobs()
  for (const item of useQuickDrop.getState().items) {
    if (item.phase !== 'job' || item.jobId === null) continue
    if (queue.jobs[item.jobId] !== undefined) {
      if (!item.jobSeen) patch(item.id, { jobSeen: true })
    } else if (item.jobSeen) {
      dropJobCard(item)
    }
  }
}

/** The answer of `jobs:create` and the queue event arrive in no fixed order. */
function expectJob(id: string, jobId: JobId): void {
  setTimeout(() => {
    const item = find(id)
    if (item === undefined || item.jobId !== jobId || item.jobSeen || useJobsStore.getState().status !== 'ready') return
    dropJobCard(item)
  }, JOB_SEEN_WITHIN_MS)
}

useJobsStore.subscribe(followJobs)

// leaving

/** Deletes the pictures of a drop without a job, unless `keepImages` (前往工作台调整). */
export function dismissDrop(id: string, options: { keepImages?: boolean } = {}): void {
  const item = find(id)
  if (item === undefined) return
  controllers.get(id)?.abort()
  controllers.delete(id)
  if (item.previewUrl !== null) URL.revokeObjectURL(item.previewUrl)
  if (item.phase === 'job') {
    dropJobCard(item)
    return
  }
  if (options.keepImages === true) handOn(imagesOf(item))
  else discardImages(imagesOf(item), id)
  remove(id)
}

export function handoverImage(item: DropItem): ImageId | null {
  return item.prepared?.source.id ?? item.sourceImageId
}

// start

sweepLeftovers()
followJobs()
