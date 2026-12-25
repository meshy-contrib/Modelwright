import { useEffect, useRef, useState } from 'react'
import type { AppError, DeliveryId, VersionId } from '@shared/common'
import type { DeliveryOptions, DeliveryPlan, FormatChoice } from '@shared/domain/engine'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { projectKey } from '@/stores'
import { questionKey } from './PlanList'

/** `plan` keeps the previous answer while a new one is loading. */
export interface PlanEntry {
  status: 'loading' | 'ready' | 'error'
  plan: DeliveryPlan | null
  error: AppError | null
  /** The project has a copy that can be updated. */
  previous: boolean
}

const LOADING: PlanEntry = { status: 'loading', plan: null, error: null, previous: false }

/** Groups quick toggles into one round. */
const DEBOUNCE_MS = 120

export interface Plans {
  entries: Record<string, PlanEntry>
  pending: boolean
  retry: () => void
}

/**
 * `signature`: project state the plans depend on. `choices`: picked formats by `questionKey`. `resendOf`: record whose
 * copy is updated.
 */
export function usePlans(
  versionIds: readonly VersionId[],
  projectPath: string | null,
  options: DeliveryOptions,
  choices: Readonly<Record<string, FormatChoice>>,
  signature: string,
  enabled: boolean,
  resendOf: DeliveryId | null
): Plans {
  const [entries, setEntries] = useState<Record<string, PlanEntry>>({})
  const [attempt, setAttempt] = useState(0)
  // by project and version; an `asNewCopy` plan does not report a copy to update
  const previous = useRef(new Map<string, boolean>())

  const idsKey = versionIds.join(',')
  const optionsKey = JSON.stringify([options, choices])
  const active = enabled && projectPath !== null && versionIds.length > 0

  useEffect(() => {
    if (!active) {
      setEntries({})
      return
    }
    let cancelled = false
    setEntries((current) => {
      const next: Record<string, PlanEntry> = {}
      for (const id of versionIds) {
        const had = current[id]
        next[id] = had === undefined ? LOADING : { ...had, status: 'loading', error: null }
      }
      return next
    })

    const planOne = async (versionId: VersionId): Promise<PlanEntry> => {
      const memo = `${projectKey(projectPath)}|${versionId}`
      const dryRun = (asNewCopy: boolean, formatChoice?: FormatChoice): Promise<DeliveryPlan> =>
        invoke('engine:planDelivery', {
          versionId,
          projectPath,
          options: { ...options, asNewCopy },
          ...(resendOf === null ? {} : { resendOf }),
          ...(formatChoice === undefined ? {} : { formatChoice })
        })
      try {
        let plan = await dryRun(options.asNewCopy)
        const choice = plan.decision.action === 'ask' ? choices[questionKey(plan.decision)] : undefined
        if (choice !== undefined) plan = await dryRun(options.asNewCopy, choice)
        const inPlace = options.asNewCopy ? await dryRun(false, choice).catch(() => null) : plan
        if (inPlace !== null) previous.current.set(memo, inPlace.redelivery)
        return { status: 'ready', plan, error: null, previous: previous.current.get(memo) ?? plan.redelivery }
      } catch (thrown) {
        return { status: 'error', plan: null, error: asAppError(thrown), previous: previous.current.get(memo) ?? false }
      }
    }

    const timer = setTimeout(() => {
      for (const versionId of versionIds) {
        void planOne(versionId).then((entry) => {
          if (!cancelled) setEntries((current) => ({ ...current, [versionId]: entry }))
        })
      }
    }, DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [active, idsKey, projectPath, optionsKey, signature, attempt, resendOf])

  const pending =
    active &&
    versionIds.some((id) => {
      const entry = entries[id]
      return entry === undefined || entry.status === 'loading'
    })
  return { entries, pending, retry: () => setAttempt((n) => n + 1) }
}
