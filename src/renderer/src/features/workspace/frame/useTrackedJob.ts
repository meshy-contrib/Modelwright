// Follows `useWorkspace().trackedJobId`: shows each version the job commits. Without an asset in the URL it opens the
// job's result, else what was shown last.

import { useCallback, useEffect, useRef } from 'react'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import { resultTarget } from '@/features/queue'
import { invoke, isIpcError } from '@/ipc/client'
import { isJobActive, useJob, useJobsStore } from '@/stores'
import { selectJobList } from '@/stores/jobs'
import { registerReset } from '@/stores/registry'
import { useWorkspace } from '../store'
import type { Shown } from './useShown'

/** A generation left over from the last run is picked up once per start, so 关闭 on its card holds. */
let pickedUp = false

registerReset(() => {
  pickedUp = false
})

export interface TrackedJob {
  job: Job
  /**
   * `docked`     the job's asset is on screen
   * `full`       nothing to show yet, the viewport waits for the job
   * `elsewhere`  the user opened another asset
   */
  placement: 'docked' | 'full' | 'elsewhere'
  show: () => void
  /** Stop following; the job goes on. */
  dismiss: () => void
}

export function useTrackedJob(shown: Shown): TrackedJob | null {
  const trackedJobId = useWorkspace((s) => s.trackedJobId)
  const follow = useWorkspace((s) => s.followTracked)
  const job = useJob(trackedJobId)
  const jobsReady = useJobsStore((s) => s.status === 'ready')
  const { assetId, urlVersionId, urlModule, setWhere } = shown
  const target = job === undefined ? null : resultTarget(job)
  const targetAsset = target?.assetId ?? null
  const targetVersion = target?.versionId ?? null
  const jobId = job?.id ?? null
  const settled = job !== undefined && isJobSettled(job.status)

  useEffect(() => {
    if (trackedJobId !== null && job === undefined && jobsReady) useWorkspace.getState().trackJob(null)
  }, [trackedJobId, job, jobsReady])

  useEffect(() => {
    if (pickedUp || !jobsReady) return
    pickedUp = true
    if (trackedJobId !== null || assetId !== null) return
    const running = selectJobList(useJobsStore.getState()).find((row) => row.kind === 'generate' && row.batchId === null && isJobActive(row))
    if (running !== undefined) useWorkspace.getState().trackJob(running.id)
  }, [jobsReady, trackedJobId, assetId])

  // on arrival a link to another asset or version wins over the followed job
  const arrived = useRef(false)
  useEffect(() => {
    if (arrived.current || !jobsReady) return
    arrived.current = true
    const state = useWorkspace.getState()
    const otherVersion = urlVersionId !== null && targetVersion !== null && urlVersionId !== targetVersion
    if (assetId !== null && state.followTracked && (assetId !== targetAsset || otherVersion)) state.setFollowTracked(false)
  }, [jobsReady, assetId, urlVersionId, targetAsset, targetVersion])

  // no asset in the URL (工作台 link): the job's asset, else the last one shown unless it was trashed or deleted
  useEffect(() => {
    if (!jobsReady || !arrived.current || assetId !== null) return
    const state = useWorkspace.getState()
    const module = urlModule === null && state.lastModule !== null ? { module: state.lastModule } : {}
    const following = follow && jobId !== null
    if (following && targetAsset === null && !settled) return
    const result = following && targetAsset !== null ? { assetId: targetAsset, versionId: targetVersion } : null
    const target = result ?? state.lastShown
    if (target === null) return
    let cancelled = false
    state.setResuming(true)
    const resume = (): void => {
      if (cancelled) return
      useWorkspace.getState().setResuming(false)
      setWhere({ ...target, ...module })
    }
    const forget = (): void => {
      if (cancelled) return
      const now = useWorkspace.getState()
      now.setResuming(false)
      if (now.lastShown?.assetId === target.assetId) now.rememberShown(null)
      if (result !== null) now.setFollowTracked(false)
    }
    invoke('library:get', { assetId: target.assetId }).then(
      (detail) => (detail.asset.deletedAt === null ? resume() : forget()),
      // other errors are shown by the page, with a retry
      (thrown: unknown) => (isIpcError(thrown, 'not_found') ? forget() : resume())
    )
    return () => {
      cancelled = true
      useWorkspace.getState().setResuming(false)
    }
  }, [jobsReady, assetId, urlModule, follow, jobId, settled, targetAsset, targetVersion, setWhere])

  // show each committed version once
  const applied = useRef<string | null>(null)
  useEffect(() => {
    // the arrival effect above may have ended the following in this same commit
    if (!useWorkspace.getState().followTracked || !arrived.current || jobId === null || targetAsset === null || targetVersion === null) return
    const key = `${jobId}:${targetVersion}`
    if (applied.current === key) return
    applied.current = key
    if (assetId !== targetAsset || urlVersionId !== targetVersion) setWhere({ assetId: targetAsset, versionId: targetVersion })
  }, [follow, jobsReady, jobId, targetAsset, targetVersion, assetId, urlVersionId, setWhere])

  const show = useCallback(() => {
    applied.current = null
    useWorkspace.getState().setFollowTracked(true)
    if (targetAsset !== null) setWhere({ assetId: targetAsset, versionId: targetVersion })
  }, [targetAsset, targetVersion, setWhere])

  const dismiss = useCallback(() => useWorkspace.getState().trackJob(null), [])

  if (job === undefined) return null
  const onScreen = job.assetId !== null && job.assetId === assetId
  return { job, placement: onScreen ? 'docked' : follow ? 'full' : 'elsewhere', show, dismiss }
}
