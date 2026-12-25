// 拆件建模, step four: fits the parts onto the base (one GLB), imports it as a new asset and records the fits.
import { AppFailure, appError } from '@shared/common'
import type { VersionId, AssetId } from '@shared/common'
import { assemblyNominal, assemblyMethod, partOpening, partWraps } from '@shared/data/parts'
import { isJobSettled } from '@shared/domain/job'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import type { Job } from '@shared/domain/job'
import type { PartsLayout, PartsLogEntry, PartsPlan } from '@shared/domain/parts'
import type { AssetTypeId } from '@shared/domain/preset'
import type { AssemblyResult, ManualPlacement, SlotPlacement } from '@shared/mesh/assembly'
import { suggestSlug } from '@shared/naming'
import { errorMessage, translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { assemblableParts, withSources } from './layout'
import { updatePlan } from './planWrites'

export interface AssembleInput {
  plan: PartsPlan
  baseVersionId: VersionId
  characterName: string
  assetType: AssetTypeId
  /** 组装台: placement by part id, other parts use their rule. */
  manual?: Record<string, ManualPlacement>
  /** Old boxes for replaced parts, by part id. `manual` wins. */
  slots?: Record<string, SlotPlacement>
  expect?: Record<string, string | null>
  expectBase?: string | null
  /** Layout confirmed on the bench */
  confirm?: PartsLayout
  replay?: PartsLayout
}

/** The job, and how each part was fitted. */
function assemblyLog(result: AssemblyResult, jobId: string): PartsLogEntry {
  const data: PartsLogEntry['data'] = { jobId }
  for (const fit of result.fits) {
    data[`${fit.id}_scale`] = +fit.scale.toFixed(4)
    data[`${fit.id}_rms`] = +fit.rms.toFixed(4)
    data[`${fit.id}_method`] = fit.method ?? 'icp'
    if (fit.opened !== undefined) data[`${fit.id}_opened`] = fit.opened
  }
  return { event: 'assembled', partId: null, data }
}

export async function assembleParts(input: AssembleInput): Promise<PartsPlan> {
  const { plan } = input
  const ready = assemblableParts(plan)
  if (ready.length === 0) throw new AppFailure(appError('validation', 'There are no generated parts to assemble.', { messageZh: '没有可组装的已生成部件。', messageJa: '組み立てできる生成済みのパーツがありません。' }))
  const recorded = input.confirm ?? input.replay
  if (recorded !== undefined) {
    const ids = new Set(Object.keys(recorded.parts))
    const off = ready.filter((part) => !ids.has(part.spec.id) || recorded.parts[part.spec.id]!.versionId !== part.model.versionId).map((part) => part.spec.id)
    const gone = [...ids].filter((id) => !ready.some((part) => part.spec.id === id))
    if (off.length > 0 || gone.length > 0) {
      throw new AppFailure(appError('validation', `The layout does not match the parts to assemble (${[...off, ...gone].join(', ')}). Load the actual parts, check them and confirm again.`, { messageZh: `此摆放与要组装的部件不一致（${[...off, ...gone].join('、')}），请先载入实际部件，检查后再确认。`, messageJa: `この配置は組み立てるパーツと一致しません（${[...off, ...gone].join('、')}）。実際のパーツを読み込み、確認してから確定してください。`, details: { parts: [...off, ...gone].join(',') } }))
    }
  }
  const { filePath, result } = await invoke('library:assembleParts', {
    baseVersionId: input.baseVersionId,
    parts: ready.map((part) => ({
      partId: part.spec.id,
      versionId: part.model.versionId as VersionId,
      nominal: assemblyNominal(part.spec),
      nests: part.spec.nests,
      wraps: partWraps(part.spec),
      method: assemblyMethod(part.spec),
      opening: partOpening(part.spec),
      manual: input.manual?.[part.spec.id] ?? null,
      slot: input.manual?.[part.spec.id] === undefined ? (input.slots?.[part.spec.id] ?? null) : null,
      expectSha256: input.expect?.[part.spec.id] ?? null
    })),
    expectBaseSha256: input.expectBase ?? null
  })
  const assembled = translate('workspace:assemble.assembledName', { name: input.characterName })
  const earlier = plan.log.filter((line) => line.event === 'assembled').length
  const name = earlier === 0 ? assembled : `${assembled} ${earlier + 1}`
  const { job } = await invoke('jobs:create', {
    request: {
      kind: 'import',
      filePath,
      naming: { name, slug: suggestSlug({ name }), category: null, tags: [ASSEMBLED_ASSET_TAG, `part-of:${plan.assetId}`] },
      assetType: input.assetType,
      postprocess: null
    }
  })
  const line = assemblyLog(result, job.id)
  // a newer confirmation replaces a pending one, a plain assembly leaves it alone
  const draft = recorded !== undefined ? { jobId: job.id, kind: input.replay !== undefined ? ('replay' as const) : ('confirm' as const), layout: withSources(recorded, result.sources, result.baseSha256), status: 'importing' as const, error: null } : null
  const stored = await updatePlan(plan.assetId, plan.id, (latest) => ({ ...latest, log: [...latest.log, line], pendingLayout: draft ?? latest.pendingLayout ?? null }))
  if (stored === null) {
    throw new AppFailure(appError('validation', 'The parts plan was discarded or replaced. The assembled model is still imported, but not recorded in the plan.', { messageZh: '拆件方案已被放弃或替换，组装结果仍会导入，但不再记入方案。', messageJa: 'パーツ分けプランが破棄または置き換えられました。組み立て結果はインポートされますが、プランには記録されません。' }))
  }
  return stored
}

export function planAssetOf(asset: { tags: readonly string[] }): AssetId | null {
  const tag = asset.tags.find((entry) => entry.startsWith('part-of:'))
  return tag === undefined || tag.length <= 'part-of:'.length ? null : (tag.slice('part-of:'.length) as AssetId)
}

export function latestAssemblyJob(plan: PartsPlan): string | null {
  for (let i = plan.log.length - 1; i >= 0; i--) {
    const line = plan.log[i]!
    if (line.event === 'assembled' && typeof line.data['jobId'] === 'string') return line.data['jobId']
  }
  return null
}

/** Older plans wrote one event per outcome: `assembly_imported`, `assembly_import_failed`… */
export function settledInLog(plan: PartsPlan, jobId: string): boolean {
  return plan.log.some((line) => line.event.startsWith('assembly_') && line.data['jobId'] === jobId)
}

/** The pending layout's job and the latest assembly's. */
export function jobsToSettle(plan: PartsPlan): string[] {
  const out: string[] = []
  const pending = plan.pendingLayout ?? null
  if (pending !== null && pending.status === 'importing') out.push(pending.jobId)
  const latest = latestAssemblyJob(plan)
  if (latest !== null && !out.includes(latest) && !settledInLog(plan, latest)) out.push(latest)
  return out
}

function settled(plan: PartsPlan, jobId: string, change: Partial<PartsPlan>): PartsPlan {
  return { ...plan, ...change, log: [...plan.log, { event: 'assembly_settled', partId: null, data: { jobId } }] }
}

/** The pending layout is confirmed when its own job succeeded, else it stays a draft. */
export function assembledAfterJob(plan: PartsPlan, job: Job): PartsPlan {
  if (!isJobSettled(job.status)) return plan
  const pending = plan.pendingLayout ?? null
  const mine = pending !== null && pending.status === 'importing' && pending.jobId === job.id
  if (!mine && settledInLog(plan, job.id)) return plan
  const latest = latestAssemblyJob(plan) === job.id
  if (job.status !== 'succeeded') {
    return settled(plan, job.id, mine ? { pendingLayout: { ...pending, status: 'failed', error: job.error !== null ? errorMessage(job.error).slice(0, 500) : job.status } } : {})
  }
  const versionId = (job.versionIds[job.versionIds.length - 1] ?? null) as VersionId | null
  if (versionId === null) {
    if (!mine) return plan
    return settled(plan, job.id, { pendingLayout: { ...pending, status: 'failed', error: 'import:noVersion' } })
  }
  const assembled = latest ? { assembledVersionId: versionId } : {}
  return settled(plan, job.id, mine ? { ...assembled, layout: { ...pending.layout, assembledVersionId: versionId }, pendingLayout: null } : assembled)
}

/** The pending layout's job vanished from the queue: keep it as a failed draft. */
export function pendingJobLost(plan: PartsPlan, jobId: string): PartsPlan {
  const pending = plan.pendingLayout ?? null
  if (pending === null || pending.status !== 'importing' || pending.jobId !== jobId) return plan
  return settled(plan, jobId, { pendingLayout: { ...pending, status: 'failed', error: 'job:lost' } })
}
