// ASCII PascalCase names, Chinese in pinyin (石头 → ShiTou), numbered on a clash among live assets (Rock01).
// Case is ignored, like in Windows folders and Unity paths. The rules live in shared/naming.ts.

import type { AssetId } from '@shared/common'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import { isDerivedSlug, uniqueSlug } from '@shared/naming'

export { isDerivedSlug, uniqueSlug }

/** Slugs requested by unsettled jobs whose asset does not exist yet, oldest job first. */
export function slugsOnTheWay(jobs: readonly Pick<Job, 'request' | 'status' | 'assetId' | 'createdAt'>[], hasAsset: (assetId: AssetId) => boolean): string[] {
  const place = (job: Pick<Job, 'request'>): number => (job.request.kind === 'generate' ? (job.request.batch?.index ?? 0) : 0)
  return jobs
    .filter((job) => {
      if (isJobSettled(job.status)) return false
      if (job.request.kind === 'generate' ? job.request.targetAssetId !== null : job.request.kind !== 'import') return false
      return job.assetId === null || !hasAsset(job.assetId)
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : place(a) - place(b)))
    .flatMap((job) => {
      const slug = job.request.kind === 'generate' || job.request.kind === 'import' ? job.request.naming.slug : null
      return slug !== null && slug.trim().length > 0 ? [slug] : []
    })
}

export function normaliseTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().slice(0, 40)
    const key = tag.toLowerCase()
    if (tag.length === 0 || seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= 32) break
  }
  return out
}
