// Summary of a post-processing run ("减面到 5,000 三角面 · 2 级 LOD · 盒体碰撞体"), from `presets:postprocessOptions`.

import { PIVOT_RULE_LABELS } from '@shared/data/presets'
import { SIMPLIFY_ERROR_DEFAULT, morphTargetsKept } from '@shared/domain/postprocess'
import type { MeshStats } from '@shared/domain/asset'
import type { PostProcessOptions } from '@shared/domain/postprocess'
import type { Formatters } from '@/i18n'
import { pickText } from '@/i18n'
import { tolerancePercent } from './postprocessOutcome'

type Translate = (key: string, values?: Record<string, unknown>) => string

export function expressionsOutcome(options: PostProcessOptions, source: Pick<MeshStats, 'triangles' | 'maxMeshVertices' | 'morphTargets'> | null): { count: number; kept: boolean } | null {
  const count = source?.morphTargets ?? 0
  if (source === null || count === 0) return null
  return { count, kept: morphTargetsKept(options, source) }
}

export interface SummaryItem {
  id: 'triangles' | 'tolerance' | 'textures' | 'lods' | 'expressions' | 'collider' | 'pivot' | 'size' | 'yaw'
  text: string
  changes: boolean
}

export function summarizePostprocess(options: PostProcessOptions, sourceTriangles: number | null, t: Translate, f: Formatters, source: Pick<MeshStats, 'triangles' | 'maxMeshVertices' | 'morphTargets' | 'size'> | null = null): SummaryItem[] {
  const items: SummaryItem[] = []
  const budget = options.triangleBudget
  if (budget === null) items.push({ id: 'triangles', text: t('postprocess.summary.noBudget'), changes: false })
  else if (sourceTriangles === null) items.push({ id: 'triangles', text: t('postprocess.summary.budget', { target: f.number(budget.target) }), changes: true })
  else if (sourceTriangles > budget.max) items.push({ id: 'triangles', text: t('postprocess.summary.decimate', { target: f.number(budget.target) }), changes: true })
  else items.push({ id: 'triangles', text: t('postprocess.summary.keepTriangles', { triangles: f.number(sourceTriangles) }), changes: false })
  const decimates = budget !== null && (sourceTriangles === null || sourceTriangles > budget.max)
  if (decimates && Math.abs(options.simplifyError - SIMPLIFY_ERROR_DEFAULT) > 1e-9) {
    items.push({ id: 'tolerance', text: t('postprocess.summary.tolerance', { percent: tolerancePercent(options.simplifyError) }), changes: true })
  }

  if (options.textures.maxSize !== null) items.push({ id: 'textures', text: t('postprocess.summary.textures', { size: options.textures.maxSize }), changes: true })

  const levels = options.lods.levels.length
  items.push({ id: 'lods', text: levels > 0 ? t('postprocess.summary.lods', { count: levels }) : t('postprocess.summary.noLods'), changes: levels > 0 })

  const expressions = expressionsOutcome(options, source)
  if (expressions !== null) {
    items.push({ id: 'expressions', text: t(expressions.kept ? 'postprocess.summary.keepExpressions' : 'postprocess.summary.dropExpressions', { count: expressions.count }), changes: !expressions.kept })
  }

  items.push({ id: 'collider', text: t(`postprocess.collider.${options.collider.mode}.summary`), changes: options.collider.mode !== 'none' })

  items.push({
    id: 'pivot',
    text: options.normalize.pivot === 'keep-origin' ? t('postprocess.summary.keepPivot') : t('postprocess.summary.pivot', { rule: pickText(PIVOT_RULE_LABELS[options.normalize.pivot], f.locale).toLowerCase() }),
    changes: options.normalize.pivot !== 'keep-origin'
  })

  const scale = options.normalize.scale
  if (scale === null) items.push({ id: 'size', text: t('postprocess.summary.keepSize'), changes: false })
  else {
    const size = f.meters(scale.meters)
    const from = source === null ? size : f.meters(scale.axis === 'height' ? source.size[1] : Math.max(...source.size))
    items.push({ id: 'size', text: t(`postprocess.summary.${from === size ? 'size' : 'resize'}.${scale.axis}`, { from, size }), changes: true })
  }

  if (options.normalize.yawDegrees !== 0) items.push({ id: 'yaw', text: t('postprocess.summary.yaw', { degrees: options.normalize.yawDegrees }), changes: true })
  return items
}
