// 拆件建模, step three: geometry from the part's views, one texture step from the painted sheet, mesh checks G1–G7.
import { AppFailure, appError } from '@shared/common'
import type { ImageId } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import type { ImageInput, TexturePrompt } from '@shared/domain/provider'
import { faceBudgets, judgeGeometry } from '@shared/data/parts'
import type { GenerateJobRequest, Job } from '@shared/domain/job'
import type { PartEntry, PartGeometryReport, PartModel, PartModelResult, PartsPlan } from '@shared/domain/parts'
import type { PreflightAcks, PreflightReport } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { ChainOpSpec, CostEstimate, Model3dProviderId } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import type { PartNodeReport } from '@shared/mesh/partsReport'
import { blockingChecks, buildGenerateRequest, runPreflight, submitChecked } from '@/features/flows/oneClick'
import { characterDeleted } from './planWrites'
import type { ApplyChange } from './planWrites'

function partBudget(plan: PartsPlan, partId: string, ceiling: number): number {
  const enabled = plan.parts.filter((part) => part.enabled).map((part) => part.spec)
  return faceBudgets(enabled, ceiling).get(partId) ?? ceiling
}

const TEXTURE_VIEWS: readonly ViewSlot[] = ['front', 'left', 'back', 'right']

/** All four views as a multiview prompt, else the front view. */
function textureStepPrompt(views: Partial<Record<ViewSlot, ImageId>> | null): TexturePrompt<ImageInput> | null {
  if (views === null) return null
  if (TEXTURE_VIEWS.every((slot) => views[slot] !== undefined)) {
    const refs: Partial<Record<ViewSlot, ImageInput>> = {}
    for (const slot of TEXTURE_VIEWS) refs[slot] = { kind: 'library', imageId: views[slot]! }
    return { kind: 'multiview', views: refs }
  }
  return views.front === undefined ? null : { kind: 'image', image: { kind: 'library', imageId: views.front } }
}

/** Geometry only (the views show a blank mannequin), then one texture step with the mapper's model and quality. */
function adjustPartRequest(request: GenerateJobRequest, textureViews: Partial<Record<ViewSlot, ImageId>> | null): GenerateJobRequest {
  const mapped = request.chain.find((step) => step.op === 'texture')
  const textured = mapped !== undefined && mapped.op === 'texture' ? mapped : null
  const prompt = textureStepPrompt(textureViews)
  const chain: ChainOpSpec[] =
    prompt === null
      ? []
      : [
          {
            op: 'texture',
            prompt,
            model: textured?.model ?? null,
            pbr: textured?.pbr ?? true,
            textureQuality: textured?.textureQuality ?? 'standard',
            seed: null,
            partNames: null,
            extra: {}
          }
        ]
  return { ...request, params: { ...request.params, texture: false, pbr: false, parts: false }, chain }
}

export function requestedFaces(job: Job): number | null {
  return job.request.kind === 'generate' ? job.request.params.targetFaces : null
}

export function summariseReport(nodes: readonly PartNodeReport[]): PartNodeReport | null {
  const first = nodes[0]
  if (first === undefined) return null
  const biggest = nodes.reduce((a, b) => (b.triangles > a.triangles ? b : a), first)
  if (nodes.length === 1) return biggest
  const sum = (pick: (node: PartNodeReport) => number): number => nodes.reduce((s, node) => s + pick(node), 0)
  const extent = (k: 0 | 1 | 2): number => Math.max(...nodes.map((node) => node.size[k]))
  return {
    name: biggest.name,
    triangles: sum((node) => node.triangles),
    boundaryEdges: sum((node) => node.boundaryEdges),
    shells: sum((node) => node.shells),
    size: [extent(0), extent(1), extent(2)],
    holes: {
      flapTriangles: sum((node) => node.holes.flapTriangles),
      count: sum((node) => node.holes.count),
      loops: nodes
        .flatMap((node) => node.holes.loops)
        .sort((a, b) => b.edges - a.edges)
        .slice(0, 64),
      ambiguousEdges: sum((node) => node.holes.ambiguousEdges)
    },
    relief: biggest.relief,
    paint: biggest.paint,
    waviness: biggest.waviness
  }
}

/** The ready model of a part, kept aside during a regeneration. */
function modelInUse(model: PartModel | null): PartModelResult | null {
  if (model === null || model.status !== 'ready' || model.assetId === null || model.versionId === null) return null
  return { jobId: model.jobId, assetId: model.assetId, versionId: model.versionId, geometry: model.geometry, mould: model.mould ?? null }
}

const MODEL_EVENTS = new Set(['part_submitted', 'part_generated', 'part_failed', 'part_from_library'])

export function regenerationKept(plan: PartsPlan, partId: string): boolean {
  for (let i = plan.log.length - 1; i >= 0; i--) {
    const line = plan.log[i]!
    if (line.partId !== partId || !MODEL_EVENTS.has(line.event)) continue
    return line.event === 'part_failed' && line.data['kept'] === true
  }
  return false
}

function withModel(plan: PartsPlan, partId: string, model: PartModel, event: string | null, kept = false): PartsPlan {
  const parts = plan.parts.map((part) => (part.spec.id === partId ? { ...part, model } : part))
  return { ...plan, parts, log: event === null ? plan.log : [...plan.log, { event, partId, data: kept ? { kept } : {} }] }
}

/** Back to `previous` if there is one, else `status`. */
function withoutModel(plan: PartsPlan, part: PartEntry, status: 'failed' | 'pending' = 'failed'): PartsPlan {
  const previous = part.model.previous ?? null
  if (previous !== null) return withModel(plan, part.spec.id, { status: 'ready', ...previous }, 'part_failed', true)
  return withModel(plan, part.spec.id, { ...part.model, status }, 'part_failed')
}

/** For a job that is gone from the queue, or whose model was deleted. */
export function partModelLost(plan: PartsPlan, partId: string, jobId: string): PartsPlan {
  const part = plan.parts.find((entry) => entry.spec.id === partId)
  if (part === undefined || part.model.status !== 'generating' || part.model.jobId !== jobId) return plan
  return withoutModel(plan, part)
}

/** A failed regeneration restores `previous`, a finished job records asset, version and check results. */
export function partModelAfterJob(plan: PartsPlan, partId: string, job: Job, report: PartNodeReport | null, ceiling: number, sheetAspect: number | null): PartsPlan {
  const part = plan.parts.find((entry) => entry.spec.id === partId)
  if (part === undefined || part.model.status !== 'generating' || part.model.jobId !== job.id) return plan
  if (job.status === 'failed' || job.status === 'cancelled') return withoutModel(plan, part, job.status === 'cancelled' ? 'pending' : 'failed')
  if (job.status !== 'succeeded') return plan
  const versionId = job.versionIds[job.versionIds.length - 1] ?? null
  // G3 compares with the requested face count, else with the part's share
  const geometry = report === null ? null : judgedGeometry(part.spec, report, requestedFaces(job) ?? partBudget(plan, partId, ceiling), sheetAspect)
  return withModel(plan, partId, { status: 'ready', jobId: job.id, assetId: job.assetId, versionId, geometry }, 'part_generated')
}

function judgedGeometry(spec: PartEntry['spec'], report: PartNodeReport, budget: number, sheetAspect: number | null): PartGeometryReport {
  return {
    triangles: report.triangles,
    openEdges: report.boundaryEdges,
    shells: report.shells,
    checks: judgeGeometry({ report, spec, budget, sheetAspect })
  }
}

/** Judges a ready part again. `requested` = faces its job asked for, null = the part's share. */
export function partModelRechecked(plan: PartsPlan, partId: string, report: PartNodeReport, requested: number | null, ceiling: number, sheetAspect: number | null): PartsPlan {
  const part = plan.parts.find((entry) => entry.spec.id === partId)
  if (part === undefined || part.model.status !== 'ready') return plan
  const geometry = judgedGeometry(part.spec, report, requested ?? partBudget(plan, partId, ceiling), sheetAspect)
  return withModel(plan, partId, { ...part.model, geometry }, null)
}

export interface GeneratePartInput {
  plan: PartsPlan
  part: PartEntry
  settings: AppSettings
  provider: Model3dProviderId
  ceiling: number
  characterName: string
  acks: PreflightAcks | null
  apply: ApplyChange
}

export type GeneratePartOutcome =
  | { status: 'submitted' }
  | { status: 'needs_confirmation'; cost: CostEstimate | null; rights: boolean }
  | { status: 'blocked'; report: PreflightReport }

/** Generates one part at the SHOWCASE ceiling. The platform budget is applied at assembly. null = the character was deleted. */
export async function generatePart(input: GeneratePartInput): Promise<GeneratePartOutcome | null> {
  const { plan, part } = input
  const partId = part.spec.id
  const views = part.sheets.geometry.views
  if (part.sheets.geometry.status !== 'approved' || views === null || Object.keys(views).length === 0) {
    throw new AppFailure(appError('validation', 'The geometry sheet of this part is not approved yet.', { messageZh: '此部件的几何用图尚未通过审核。', messageJa: 'このパーツのジオメトリ用画像はまだ承認されていません。' }))
  }
  const textureViews = part.sheets.texture.status === 'approved' ? part.sheets.texture.views : null
  const built = await buildGenerateRequest(
    {
      provider: input.provider,
      input: { mode: 'multiview', views },
      selection: {
        assetType: plan.assetType,
        platform: 'showcase',
        style: plan.style,
        overrides: { ...NO_PRESET_OVERRIDES, rig: false, quad: false, parts: false }
      },
      name: `${input.characterName}·${part.spec.label.zh}`,
      postprocess: false,
      deliverTo: null,
      targetAssetId: null
    },
    input.settings
  )
  const request = adjustPartRequest(built.request, textureViews)
  const report = await runPreflight(request, [])
  if (await characterDeleted(plan.assetId)) return null
  // the button shows a price for Tripo only
  if (input.acks === null && input.provider !== 'tripo' && blockingChecks(report).length === 0 && (report.cost?.amount ?? 0) > 0) {
    return { status: 'needs_confirmation', cost: report.cost, rights: report.checks.some((check) => check.id === 'PF-ACC-04' && check.status === 'fail') }
  }
  const outcome = await submitChecked(report, input.acks)
  if (outcome.status === 'blocked') return { status: 'blocked', report: outcome.report }
  if (outcome.status === 'needs_confirmation') return { status: 'needs_confirmation', cost: outcome.report.cost, rights: outcome.rights }
  const next = await input.apply((latest) =>
    withModel(
      latest,
      partId,
      { status: 'generating', jobId: outcome.job.id, assetId: null, versionId: null, geometry: null, previous: modelInUse(latest.parts.find((entry) => entry.spec.id === partId)?.model ?? null) },
      'part_submitted'
    )
  )
  if (next === null) {
    throw new AppFailure(appError('validation', 'The parts plan was discarded or replaced. The task continues, but is not recorded in the plan.', { messageZh: '拆件方案已被放弃或替换。生成任务会继续进行，但不再记入方案。', messageJa: 'パーツ分けプランが破棄または置き換えられました。タスクは続行しますが、プランには記録されません。' }))
  }
  return { status: 'submitted' }
}
