// Settles finished assembly jobs (parts/settle.ts), including those that ended before a restart.
import { useEffect } from 'react'
import type { PartsPlan } from '@shared/domain/parts'
import { presentError } from '@/lib/present-error'
import { useJobsStore } from '@/stores/jobs'
import { jobsToSettle } from './assemble'
import { settleOpenJobs } from './settle'

export function useAssemblySettlement(plan: PartsPlan | null | undefined): void {
  const jobs = useJobsStore((s) => s.jobs)
  const loaded = useJobsStore((s) => s.status) === 'ready'
  const ids = plan === null || plan === undefined ? [] : jobsToSettle(plan)
  const key = `${plan?.id ?? ''}|${loaded}|${ids.map((id) => `${id}:${jobs[id]?.status ?? 'absent'}`).join('|')}`
  useEffect(() => {
    void settleOpenJobs({ plan, jobs, loaded, onError: (thrown) => void presentError(thrown) })
    // `key` stands for the plan and its open jobs.
  }, [key])
}
