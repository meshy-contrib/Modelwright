// Concept images: prompt text -> conformed references -> validate -> adapter run -> library.
// Tripo multiview results are stored view by view, a later pick-up downloads the missing ones.

import { randomBytes } from 'node:crypto'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { appError, AppFailure, errorText, sameText, toAppError } from '@shared/common'
import type { AppError, Clock, ImageId, IsoDateTime, LocalizedText, Logger } from '@shared/common'
import type {
  ConceptImageProgress,
  ConceptImageRequest,
  ConceptImageResult,
  ConceptTemplateId,
  ImageCost,
  ImageModelDescriptor,
  ImageProviderCatalog,
  ImageTaskCollection,
  ImageTaskRecord,
  InputImage,
  ViewSlot
} from '@shared/domain/image'
import { UI_VIEW_SLOTS, VIEW_SLOTS, knownTaskId } from '@shared/domain/image'
import type { ImageProviderId } from '@shared/domain/provider'
import { expiryPassed, expiryText, providerTaskExpiry, retentionEvidence } from '@shared/domain/retention'
import { retiredImageModel } from '@shared/data/retiredModels'
import type { ProviderRegistry } from '../../../services'
import type { PromptDirector } from '../../director/types'
import { ioFailure } from '../../library/errors'
import type { Library } from '../../library/types'
import type { ScratchHolds } from '../../storage/holds'
import { cancelledFailure } from '../llm/shared/http'
import { keyFingerprint } from '../model3d/shared/fingerprint'
import { conformReference } from './conform'
import { isTaskFinalVerdict } from './shared/errors'
import type { ImageTaskResultOutcome, ImageTaskStore } from './tasks'
import type { ConceptImageService, ImageProviderContext, ImageRunFile, ImageRunRequest, ImageRunResult, ResolvedImageRef } from './types'
import { removeTree } from '@main/fsRemove'

export { createGeminiImageProvider } from './gemini'
export { createOpenAiCompatImageProvider } from './openai-compat'
export { createTripoImageProvider } from './tripo-image'

export interface ConceptImageServiceDeps {
  providers: Pick<ProviderRegistry, 'image' | 'imageContext'>
  library: Pick<Library, 'getImage' | 'getImages' | 'abs' | 'adoptImageFile' | 'adoptTaskResult' | 'taskResults'>
  director: Pick<PromptDirector, 'expandConcept'>
  tasks: ImageTaskStore
  clock: Clock
  log: Logger
  scratch?: Pick<ScratchHolds, 'hold'>
}

function fingerprintOf(key: string | null): string | null {
  return key === null ? null : keyFingerprint(key)
}

export function findImageModel(catalog: ImageProviderCatalog, model: string): ImageModelDescriptor | null {
  for (const profile of catalog.profiles) {
    const found = profile.models.find((m) => m.id === model)
    if (found) return found
  }
  return catalog.unlistedModel ? { ...catalog.unlistedModel, id: model, label: sameText(model) } : null
}

/** Providers that run one image task at a time per account. */
const SERIAL_PROVIDERS: ReadonlySet<ImageProviderId> = new Set<ImageProviderId>(['tripo-image'])

function collectsByView(request: ConceptImageRequest | null): boolean {
  return request !== null && request.provider === 'tripo-image' && request.task === 'edit' && request.template === 'multiview_native'
}

const viewOrder = (expected: readonly ViewSlot[]): ViewSlot[] => [...expected, ...VIEW_SLOTS.filter((view) => !expected.includes(view))]

function viewsRecord(held: ReadonlyMap<ViewSlot, InputImage>, expected: readonly ViewSlot[]): { images: InputImage[]; views: Partial<Record<ViewSlot, ImageId>> } {
  const images: InputImage[] = []
  const views: Partial<Record<ViewSlot, ImageId>> = {}
  for (const view of viewOrder(expected)) {
    const image = held.get(view)
    if (image === undefined) continue
    images.push(image)
    views[view] = image.id
  }
  return { images, views }
}

function composeCollection(
  previous: ImageTaskCollection | null,
  listing: { expected: ViewSlot[]; listed: ViewSlot[] } | null,
  collected: Partial<Record<ViewSlot, ImageId>>,
  conflicts: ImageTaskCollection['conflicts']
): ImageTaskCollection {
  const everListed = [...(previous?.everListed ?? [])]
  for (const view of listing?.listed ?? []) if (!everListed.includes(view)) everListed.push(view)
  return {
    expected: listing?.expected ?? previous?.expected ?? [...UI_VIEW_SLOTS],
    listed: listing?.listed ?? previous?.listed ?? null,
    everListed,
    collected,
    conflicts: [...(previous?.conflicts ?? []).filter((old) => !conflicts.some((entry) => entry.view === old.view)), ...conflicts]
  }
}

function waitTurn(turn: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(cancelledFailure())
    const onAbort = (): void => reject(cancelledFailure())
    signal.addEventListener('abort', onAbort, { once: true })
    void turn.then(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    })
  })
}

export function createConceptImageService(deps: ConceptImageServiceDeps): ConceptImageService {
  const log = deps.log.child('concept-image')
  const running = new Map<string, AbortController>()
  const now = (): IsoDateTime => new Date(deps.clock.now()).toISOString() as IsoDateTime

  async function storeResults(request: ConceptImageRequest, template: ConceptTemplateId, prompt: string, files: readonly ImageRunFile[]): Promise<{ images: InputImage[]; views: Partial<Record<ViewSlot, ImageId>> | null }> {
    const images: InputImage[] = []
    const views: Partial<Record<ViewSlot, ImageId>> = {}
    for (const file of files) {
      const view = file.view ?? (request.task === 'edit' && request.template === 'single_view' ? request.view : null)
      const stored = await deps.library.adoptImageFile({
        kind: 'concept',
        path: file.path,
        mime: file.mime,
        origin: { type: 'concept', provider: request.provider, model: request.model, template, prompt, view },
        prep: null
      })
      images.push(stored)
      if (file.view !== null) views[file.view] = stored.id
    }
    return { images, views: Object.keys(views).length > 0 ? views : null }
  }

  function heldViews(requestId: string, provider: ImageProviderId, ledgerViews: Partial<Record<ViewSlot, ImageId>> | null): Map<ViewSlot, InputImage> {
    const held = new Map<ViewSlot, InputImage>()
    const ledger = Object.entries(ledgerViews ?? {}) as Array<[ViewSlot, ImageId]>
    if (ledger.length > 0) {
      const byId = new Map(deps.library.getImages(ledger.map(([, id]) => id)).map((image) => [image.id, image]))
      for (const [view, id] of ledger) {
        const image = byId.get(id)
        if (image === undefined || image.kind !== 'concept' || image.origin.type !== 'concept') continue
        if (image.origin.provider !== provider || image.origin.view !== view) continue
        if (image.origin.collect !== undefined && image.origin.collect.requestId !== requestId) continue
        held.set(view, image)
      }
    }
    for (const image of deps.library.taskResults(requestId)) {
      if (image.origin.type !== 'concept' || image.origin.collect === undefined || image.origin.provider !== provider) continue
      const view = image.origin.collect.key
      const known = held.get(view)
      if (known === undefined) held.set(view, image)
      else if (known.id !== image.id) log.warn('image task: ledger and library differ for a view, using the ledger', { requestId, view, ledger: known.id, library: image.id })
    }
    return held
  }

  async function healthyViews(held: ReadonlyMap<ViewSlot, InputImage>): Promise<Set<ViewSlot>> {
    const healthy = new Set<ViewSlot>()
    for (const [view, image] of held) {
      if (image.origin.type !== 'concept' || image.origin.collect === undefined) {
        healthy.add(view)
        continue
      }
      const file = await stat(deps.library.abs(image.path)).catch(() => null)
      if (file?.isFile() === true) healthy.add(view)
    }
    return healthy
  }

  async function storeCollected(
    requestId: string,
    taskId: string | null,
    request: ConceptImageRequest,
    template: ConceptTemplateId,
    prompt: string,
    result: ImageRunResult,
    held: Map<ViewSlot, InputImage>,
    listing: { expected: ViewSlot[]; listed: ViewSlot[] } | null,
    previous: ImageTaskCollection | null
  ): Promise<{ images: InputImage[]; views: Partial<Record<ViewSlot, ImageId>> | null; collection: ImageTaskCollection; outcome: ImageTaskResultOutcome }> {
    const conflicts: ImageTaskCollection['conflicts'] = []
    const others: InputImage[] = []
    for (const file of result.files) {
      if (file.view === null || taskId === null) {
        const [image] = (await storeResults(request, template, prompt, [file])).images
        if (image === undefined) continue
        if (file.view !== null && !held.has(file.view)) held.set(file.view, image)
        else others.push(image)
        continue
      }
      const adoption = await deps.library.adoptTaskResult({
        kind: 'concept',
        path: file.path,
        mime: file.mime,
        origin: { type: 'concept', provider: request.provider, model: request.model, template, prompt, view: file.view, collect: { requestId, remoteTaskId: taskId, key: file.view } },
        prep: null
      })
      if (adoption.outcome === 'conflict') {
        conflicts.push({ view: file.view })
        log.warn('image task: recovered view differs from the stored image, keeping the stored one', { requestId, view: file.view, imageId: adoption.image.id })
      }
      const known = held.get(file.view)
      if (known === undefined) held.set(file.view, adoption.image)
      else if (known.id !== adoption.image.id) conflicts.push({ view: file.view })
    }
    const expected = listing?.expected ?? previous?.expected ?? [...UI_VIEW_SLOTS]
    const { images, views } = viewsRecord(held, expected)
    const collection = composeCollection(previous, listing, views, conflicts)
    const all = [...images, ...others]
    const complete = expected.every((view) => views[view] !== undefined)
    const viewsOrNull = Object.keys(views).length > 0 ? views : null
    return {
      images: all,
      views: viewsOrNull,
      collection,
      outcome: { status: complete ? 'succeeded' : 'partial', imageIds: all.map((image) => image.id), views: viewsOrNull, collection }
    }
  }

  function holdsAny(requestId: string, provider: ImageProviderId, ledgerViews: Partial<Record<ViewSlot, ImageId>> | null): boolean {
    try {
      return heldViews(requestId, provider, ledgerViews).size > 0
    } catch {
      return false
    }
  }

  function collectingContext(requestId: string, held: ReadonlyMap<ViewSlot, InputImage>, healthy: ReadonlySet<ViewSlot>, previous: ImageTaskCollection | null, keep: (listing: { expected: ViewSlot[]; listed: ViewSlot[] }) => void): Pick<ImageProviderContext, 'onResultsListed' | 'haveResult'> {
    return {
      onResultsListed: (listing) => {
        keep(listing)
        try {
          deps.tasks.setCollection(requestId, composeCollection(previous, listing, viewsRecord(held, listing.expected).views, []))
        } catch (error) {
          log.warn('image task ledger: listing not recorded', { requestId, error: toAppError(error).message })
        }
      },
      haveResult: (view) => healthy.has(view)
    }
  }

  type Stage = 'remote' | 'collect' | 'adopt'

  /** With a known task id only the provider's final verdict is `failed`; `unknown` tasks can be picked up again. */
  function outcomeOf(error: AppError, remoteKnown: boolean, stage: Stage): 'failed' | 'unknown' {
    if (!remoteKnown) return error.kind === 'submit_indeterminate' ? 'unknown' : 'failed'
    if (stage !== 'remote') return 'unknown'
    return isTaskFinalVerdict(error) ? 'failed' : 'unknown'
  }

  /** Adds the retention date to a failed pick-up (Tripo keeps API results 7 days from 2026-12-01). */
  function pastRetention(thrown: unknown, record: ImageTaskRecord): unknown {
    const until = providerTaskExpiry(record.provider, Date.parse(record.createdAt))
    if (!expiryPassed(until, deps.clock.now())) return thrown
    const error = toAppError(thrown)
    const evidence = retentionEvidence(error)
    if (evidence === 'local') return thrown
    const details = error.details !== null && typeof error.details === 'object' && !Array.isArray(error.details) ? error.details : {}
    const gone = evidence === 'gone'
    return new AppFailure(
      {
        ...error,
        message: gone ? `Past the estimated retention (${expiryText(until)}): the result was most likely deleted and cannot be picked up: ${error.message}` : `${error.message} (past the estimated retention of ${expiryText(until)}: the provider may have deleted the result. Try picking it up later)`,
        messageZh: gone
          ? `已过预计保留期（${expiryText(until)}），该任务的结果很可能已被删除，无法找回：${error.messageZh ?? error.message}`
          : `${error.messageZh ?? error.message}（已过预计保留期 ${expiryText(until)}，服务商可能已删除结果，可稍后再次找回）`,
        messageJa: gone ? `保存期間の目安（${expiryText(until)}）を過ぎており、このタスクの結果は削除された可能性が高いため取得できません：${error.messageJa ?? error.message}` : `${error.messageJa ?? error.message}（保存期間の目安 ${expiryText(until)} を過ぎており、プロバイダーが結果を削除した可能性があります。しばらくしてからもう一度取得をお試しください）`,
        details: { ...details, expiresAt: until }
      },
      { cause: thrown }
    )
  }

  function withTaskId(failure: AppFailure, taskId: string | null, recorded: boolean): AppFailure {
    if (taskId === null) return failure
    const details = failure.error.details
    const has = details !== null && typeof details === 'object' && !Array.isArray(details) && 'taskId' in details
    if (has && recorded) return failure
    const merged = details !== null && typeof details === 'object' && !Array.isArray(details) ? { ...details, taskId } : { taskId }
    const said = errorText(failure.error)
    const note: LocalizedText = recorded
      ? sameText('')
      : {
          zh: `（本地记录失败：服务商任务 ${taskId} 已创建，可凭此 ID 找回）`,
          en: ` (not recorded locally: provider task ${taskId} was created and can be picked up by this ID)`,
          ja: `（ローカルに記録できませんでした。プロバイダー側のタスク ${taskId} は作成済みで、この ID で結果を取り戻せます）`
        }
    return new AppFailure({ ...failure.error, details: merged, message: said.en + note.en, messageZh: said.zh + note.zh, messageJa: said.ja + note.ja }, { cause: failure })
  }

  function track(requestId: string, initial: { taskId: string | null; region: string | null; recorded: boolean }) {
    let taskId = initial.taskId
    let region = initial.region
    let recorded = initial.recorded
    let stage: Stage = 'remote'
    let holding = false
    const recordRemote = (): void => {
      if (taskId === null || recorded) return
      try {
        deps.tasks.setRemote(requestId, taskId, region)
        recorded = true
      } catch (error) {
        log.warn('image task ledger: remote id not recorded', { requestId, taskId, error: toAppError(error).message })
      }
    }
    const finish = (outcome: Parameters<ImageTaskStore['finish']>[1]): void => {
      recordRemote()
      try {
        // dismissed while it ran: the dismissal stands
        if (!('imageIds' in outcome) && deps.tasks.get(requestId)?.open === false) return
        deps.tasks.finish(requestId, outcome, now())
      } catch (error) {
        log.warn('image task ledger: outcome not recorded', { requestId, taskId, error: toAppError(error).message })
      }
    }
    return {
      get taskId(): string | null {
        return taskId
      },
      created(id: string, where: string | null): void {
        taskId = id
        region = where
        recorded = false
        recordRemote()
      },
      recordRemote,
      settled(): void {
        stage = 'collect'
      },
      adopting(): void {
        stage = 'adopt'
      },
      holds(): void {
        holding = true
      },
      succeeded(outcome: ImageTaskResultOutcome): void {
        finish(outcome)
      },
      failed(thrown: unknown, aborted: boolean, ledgered: boolean): AppFailure {
        const error = toAppError(ioFailure(thrown, 'Generating the image'))
        // keep the adapter's own `cancelled` and `submit_indeterminate`: the task may still run and be billed
        const plain = aborted && error.kind !== 'submit_indeterminate' && error.kind !== 'cancelled' ? cancelledFailure() : thrown instanceof AppFailure ? thrown : new AppFailure(error, { cause: thrown })
        recordRemote()
        const failure = withTaskId(plain, taskId, recorded)
        const outcome = outcomeOf(error, taskId !== null, stage)
        if (ledgered) finish({ status: outcome === 'unknown' && holding ? 'partial' : outcome, error: toAppError(failure) })
        return failure
      }
    }
  }
  const queues = new Map<ImageProviderId, Promise<void>>()

  /** `ahead` = null when nothing is in front; call `leave` when done. */
  function takeTurn(provider: ImageProviderId): { ahead: Promise<void> | null; leave(): void } {
    if (!SERIAL_PROVIDERS.has(provider)) return { ahead: null, leave: () => undefined }
    const ahead = queues.get(provider) ?? null
    let done: () => void = () => undefined
    const mine = new Promise<void>((resolve) => {
      done = resolve
    })
    const tail = (ahead ?? Promise.resolve()).then(() => mine)
    queues.set(provider, tail)
    return {
      ahead,
      leave() {
        done()
        void tail.then(() => {
          if (queues.get(provider) === tail) queues.delete(provider)
        })
      }
    }
  }

  /** Replaces retired model ids (shared/data/retiredModels.ts) on the provider's own endpoint. */
  function liveRequest<R extends ConceptImageRequest>(asked: R): { request: R; retired: string | null } {
    if (asked.provider !== 'openai-compat') return { request: asked, retired: null }
    const endpoint = deps.providers.imageContext(asked.provider, new AbortController().signal).settings.openaiCompat
    const retired = retiredImageModel(asked.model, endpoint, deps.clock.now())
    if (retired === null) return { request: asked, retired: null }
    return { request: { ...asked, model: retired.replacement }, retired: asked.model }
  }

  async function generate(asked: ConceptImageRequest, onProgress: (p: ConceptImageProgress) => void): Promise<ConceptImageResult> {
    const { request, retired } = liveRequest(asked)
    if (retired !== null) log.info('retired image model replaced', { requestId: request.requestId, asked: retired, used: request.model })
    if (running.has(request.requestId)) {
      throw new AppFailure(
        appError('validation', 'This image request is already running', { messageZh: '该图像请求正在进行中', messageJa: 'この画像リクエストは処理中です' })
      )
    }
    if (deps.tasks.get(request.requestId) !== null) {
      throw new AppFailure(
        appError('validation', 'This request was already submitted. Pick up the result of the original task, or generate again.', { messageZh: '该请求已提交。请找回原任务的结果，或重新生成。', messageJa: 'このリクエストは送信済みです。元のタスクの結果を取り戻すか、新しく生成し直してください。' })
      )
    }
    const controller = new AbortController()
    running.set(request.requestId, controller)
    const turn = takeTurn(request.provider)
    let workDir: string | null = null
    let releaseWork: () => void = () => undefined
    let ledgered = false
    const collects = collectsByView(request)
    const task = track(request.requestId, { taskId: null, region: null, recorded: false })
    try {
      const provider = deps.providers.image(request.provider)
      const ctx = deps.providers.imageContext(request.provider, controller.signal)
      const descriptor = findImageModel(provider.catalog(), request.model)
      if (!descriptor) {
        const { label } = provider.catalog()
        throw new AppFailure(
          appError('validation', `There is no image model named ${request.model} in ${label.en}`, {
            messageZh: `「${label.zh}」没有名为 ${request.model} 的模型`,
            messageJa: `「${label.ja}」に ${request.model} というモデルはありません`
          })
        )
      }

      // `generate` prompts are sent verbatim, edits are expanded from their template
      let prompt: string
      let negativePrompt: string | null
      let template: ConceptTemplateId
      if (request.task === 'generate') {
        prompt = request.prompt
        negativePrompt = request.negativePrompt
        template = 'text_to_concept'
      } else {
        const expanded = deps.director.expandConcept(request)
        prompt = descriptor.promptLang === 'zh' ? expanded.promptZh : expanded.promptEn
        negativePrompt = expanded.negativeEn
        template = request.template
      }

      const work = await workFolder(ctx.tempDir, 'concept-')
      workDir = work.dir
      releaseWork = work.release
      const refsDir = join(workDir, 'refs')
      const outDir = join(workDir, 'out')
      await mkdir(refsDir)
      await mkdir(outDir)

      const refs: ResolvedImageRef[] = []
      if (request.task === 'edit') {
        for (const ref of request.refs) {
          const stored = deps.library.getImage(ref.imageId)
          if (!stored) {
            throw new AppFailure(
              appError('not_found', 'The reference image is no longer in the library. Choose it again.', { messageZh: '参考图已不在资产库中，请重新选择', messageJa: '参考画像がライブラリにありません。もう一度選んでください。' })
            )
          }
          refs.push(await conformReference(stored, deps.library.abs(stored.path), ref.role, descriptor.refImage, refsDir))
          if (controller.signal.aborted) throw cancelledFailure()
        }
      }

      const run: ImageRunRequest = { request, model: descriptor, prompt, negativePrompt, refs }
      const issues = provider.validate(run)
      if (issues.length > 0) {
        const movedZh = retired === null ? '' : `${retired} 已停用，改用 ${descriptor.label.zh} 后当前参数不可用：`
        const movedEn = retired === null ? '' : `${retired} is retired and ${descriptor.label.en} does not accept these settings: `
        const movedJa = retired === null ? '' : `${retired} は提供終了のため ${descriptor.label.ja} に切り替えましたが、このパラメーターには対応していません：`
        throw new AppFailure(
          appError('validation', movedEn + issues.map((i) => i.message.en).join(' '), {
            messageZh: movedZh + issues.map((i) => i.message.zh).join(' '),
            messageJa: movedJa + issues.map((i) => i.message.ja).join(' '),
            details: issues.map((i) => ({ code: i.code, zh: i.message.zh, en: i.message.en })).concat(retired === null ? [] : [{ code: 'model_retired', zh: `${retired} → ${request.model}`, en: `${retired} → ${request.model}` }])
          })
        )
      }

      if (turn.ahead !== null) {
        onProgress({ requestId: request.requestId, stage: 'queued', progress: null })
        await waitTurn(turn.ahead, controller.signal)
      }
      const keySlot = ctx.tripo?.slot ?? (request.provider === 'tripo-image' ? 'tripo' : (`image.${request.provider}` as const))
      deps.tasks.insert({
        requestId: request.requestId,
        provider: request.provider,
        model: request.model,
        template,
        region: ctx.tripo?.region ?? null,
        keyFingerprint: fingerprintOf(await ctx.secrets.get(keySlot as Parameters<typeof ctx.secrets.get>[0]).catch(() => null)),
        request,
        prompt,
        createdAt: now()
      })
      ledgered = true
      let listing: { expected: ViewSlot[]; listed: ViewSlot[] } | null = null
      const collecting = collects ? collectingContext(request.requestId, new Map(), new Set(), null, (value) => (listing = value)) : {}
      const result = await provider.run(
        run,
        outDir,
        {
          ...ctx,
          onTaskCreated: (taskId, region) => task.created(taskId, region),
          onTaskSettled: () => task.settled(),
          ...collecting
        },
        (p) => onProgress({ requestId: request.requestId, ...p })
      )
      if (controller.signal.aborted) throw cancelledFailure()

      task.adopting()
      if (collects) {
        const stored = await storeCollected(request.requestId, task.taskId, request, template, prompt, result, new Map(), listing, null)
        if (stored.images.length > 0) task.holds()
        task.succeeded(stored.outcome)
        log.info('concept images stored', { requestId: request.requestId, provider: request.provider, model: request.model, count: stored.images.length, status: stored.outcome.status })
        return { requestId: request.requestId, images: stored.images, views: stored.views, collection: stored.collection, lost: 0 }
      }
      const { images, views } = await storeResults(request, template, prompt, result.files)
      task.succeeded({ status: 'succeeded', imageIds: images.map((image) => image.id), views })
      log.info('concept images stored', { requestId: request.requestId, provider: request.provider, model: request.model, count: images.length })

      return { requestId: request.requestId, images, views, collection: null, lost: result.lost }
    } catch (thrown) {
      if (collects && ledgered && holdsAny(request.requestId, request.provider, null)) task.holds()
      throw task.failed(thrown, controller.signal.aborted, ledgered)
    } finally {
      running.delete(request.requestId)
      turn.leave()
      if (workDir !== null) {
        await removeTree(workDir).catch((cleanup: unknown) => {
          log.warn('could not remove the concept-image temp directory', { message: cleanup instanceof Error ? cleanup.message : String(cleanup) })
        })
      }
      releaseWork()
    }
  }

  async function workFolder(tempDir: string, prefix: string): Promise<{ dir: string; release: () => void }> {
    const dir = join(tempDir, prefix + randomBytes(6).toString('hex'))
    const release = (await deps.scratch?.hold(dir)) ?? (() => undefined)
    try {
      await mkdir(tempDir, { recursive: true })
      await mkdir(dir)
    } catch (thrown) {
      release()
      throw thrown
    }
    return { dir, release }
  }

  function estimate(asked: ConceptImageRequest): ImageCost | null {
    const { request } = liveRequest(asked)
    return deps.providers.image(request.provider).estimateCost(request)
  }

  async function resume(requestId: string, onProgress: (p: ConceptImageProgress) => void): Promise<ConceptImageResult> {
    const record = deps.tasks.get(requestId)
    if (record === null) throw new AppFailure(appError('not_found', 'This image task was not found', { messageZh: '找不到该图像任务', messageJa: 'この画像タスクが見つかりません' }))
    if (record.status === 'succeeded') throw new AppFailure(appError('validation', 'The task already finished; its images are in the library', { messageZh: '该任务已完成，图片已在资产库中', messageJa: 'このタスクは完了しています。画像はライブラリにあります。' }))
    const taskId = knownTaskId(record)
    if (taskId === null || record.request === null) {
      throw new AppFailure(appError('validation', 'The provider returned no task ID, so the task cannot be queried. It may have been billed. Check the provider console before generating again.', { messageZh: '服务商未返回任务 ID，无法查询。可能已计费。请先在服务商控制台核对，再决定是否重新生成。', messageJa: 'プロバイダーからタスク ID が返されなかったため、照会できません。課金されている可能性があります。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。' }))
    }
    const provider = deps.providers.image(record.provider)
    if (provider.resume === undefined) throw new AppFailure(appError('unsupported', 'This image service cannot pick up a task again', { messageZh: '该图像服务不支持找回任务结果', messageJa: 'この画像サービスは、タスクの結果を取り戻す操作に対応していません' }))
    if (running.has(requestId)) throw new AppFailure(appError('validation', 'This task is being picked up already', { messageZh: '该任务正在找回中', messageJa: 'このタスクの結果を取り戻しています' }))
    const controller = new AbortController()
    running.set(requestId, controller)
    const ctx = deps.providers.imageContext(record.provider, controller.signal)
    try {
      const keySlot = ctx.tripo?.slot ?? (record.provider === 'tripo-image' ? 'tripo' : (`image.${record.provider}` as const))
      const fingerprint = fingerprintOf(await ctx.secrets.get(keySlot as Parameters<typeof ctx.secrets.get>[0]).catch(() => null))
      if ((record.region !== null && ctx.tripo !== null && record.region !== ctx.tripo.region) || (record.keyFingerprint !== null && fingerprint !== null && record.keyFingerprint !== fingerprint)) {
        throw new AppFailure(appError('validation', `The task was created in another account or region (${record.region ?? '?'}). Switch back to pick it up.`, { messageZh: `该任务创建于另一个账户或区域（${record.region ?? '?'}），请切换回原配置后再找回`, messageJa: `このタスクは別のアカウントまたはリージョン（${record.region ?? '?'}）で作成されました。元の設定に戻してから、結果を取り戻してください。` }))
      }
    } catch (refused) {
      running.delete(requestId)
      throw refused
    }
    const turn = takeTurn(record.provider)
    let workDir: string | null = null
    let releaseWork: () => void = () => undefined
    const request = record.request
    const collects = collectsByView(request)
    const task = track(requestId, { taskId, region: record.region, recorded: record.remoteTaskId !== null })
    try {
      const held = collects ? heldViews(requestId, record.provider, record.views) : new Map<ViewSlot, InputImage>()
      if (held.size > 0) task.holds()
      const healthy = await healthyViews(held)
      let listing: { expected: ViewSlot[]; listed: ViewSlot[] } | null = null
      const collecting = collects ? collectingContext(requestId, held, healthy, record.collection, (value) => (listing = value)) : {}

      const work = await workFolder(ctx.tempDir, 'concept-resume-')
      workDir = work.dir
      releaseWork = work.release
      const outDir = join(workDir, 'out')
      await mkdir(outDir)
      task.recordRemote()
      deps.tasks.setResuming(requestId)
      if (turn.ahead !== null) {
        onProgress({ requestId, stage: 'queued', progress: null })
        await waitTurn(turn.ahead, controller.signal)
      }
      const result: ImageRunResult = await provider.resume(taskId, outDir, { ...ctx, onTaskSettled: () => task.settled(), ...collecting }, (p) => onProgress({ requestId, ...p }))
      if (controller.signal.aborted) throw cancelledFailure()
      task.adopting()
      if (collects) {
        const stored = await storeCollected(requestId, taskId, request, record.template, record.prompt, result, held, listing, record.collection)
        task.succeeded(stored.outcome)
        log.info('concept images recovered', { requestId, provider: record.provider, taskId, count: stored.images.length, new: result.files.length, status: stored.outcome.status })
        return { requestId, images: stored.images, views: stored.views, collection: stored.collection, lost: 0 }
      }
      const { images, views } = await storeResults(request, record.template, record.prompt, result.files)
      task.succeeded({ status: 'succeeded', imageIds: images.map((image) => image.id), views })
      log.info('concept images recovered', { requestId, provider: record.provider, taskId, count: images.length })
      return { requestId, images, views, collection: null, lost: result.lost }
    } catch (thrown) {
      if (collects && holdsAny(requestId, record.provider, record.views)) task.holds()
      throw task.failed(controller.signal.aborted ? thrown : pastRetention(thrown, record), controller.signal.aborted, true)
    } finally {
      running.delete(requestId)
      turn.leave()
      if (workDir !== null) await removeTree(workDir).catch(() => undefined)
      releaseWork()
    }
  }

  function withHeld(record: ImageTaskRecord): ImageTaskRecord {
    let held: Map<ViewSlot, InputImage>
    try {
      held = heldViews(record.requestId, record.provider, record.views)
    } catch {
      return record
    }
    if (held.size === 0) return record
    const expected = record.collection?.expected ?? [...UI_VIEW_SLOTS]
    const { images, views } = viewsRecord(held, expected)
    return {
      ...record,
      imageIds: images.map((image) => image.id),
      views,
      collection: composeCollection(record.collection, null, views, [])
    }
  }

  function listTasks(): ImageTaskRecord[] {
    return deps.tasks.list().map((record) => (record.open && collectsByView(record.request) ? withHeld(record) : record))
  }

  function task(requestId: string): { record: ImageTaskRecord | null; active: boolean } {
    const record = deps.tasks.get(requestId)
    return { record: record !== null && record.open && collectsByView(record.request) ? withHeld(record) : record, active: running.has(requestId) }
  }

  function dismissTask(requestId: string): void {
    const record = deps.tasks.get(requestId)
    if (record === null || !record.open) return
    running.get(requestId)?.abort()
    const taskId = knownTaskId(record)
    deps.tasks.finish(requestId, { status: 'failed', error: appError('cancelled', 'The task was dismissed', { messageZh: '已放弃该任务', messageJa: 'このタスクは破棄しました', ...(taskId === null ? {} : { details: { taskId } }) }) }, now())
  }

  function start(): string[] {
    const touched = deps.tasks.sweepAtStart()
    if (touched.length > 0) log.info('image tasks of an earlier run', { count: touched.length, requestIds: touched })
    return touched
  }

  function cancel(requestId: string): void {
    running.get(requestId)?.abort()
  }

  return { generate, estimate, cancel, resume, listTasks, task, dismissTask, start }
}
