import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppError, LocalizedText } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import type { Job, ModelOpJobRequest } from '@shared/domain/job'
import type { PreflightAcks, PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import { MODEL3D_PROVIDER_IDS, specOf } from '@shared/domain/provider'
import type { ChainOpSpec, CostEstimate, Model3dOpCaps, Model3dProviderCatalog, Model3dProviderId, ParamIssue, PostOp, PostOpRequest } from '@shared/domain/provider'
import { announceJobCreated } from '@/features/queue'
import { useAsync, useAsyncCallback } from '@/hooks'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { isJobActive, useJobsForAsset, useProviderCatalogs, useProvidersStore } from '@/stores'
import { useDebounced } from '../../frame/useDebounced'
import { lineageProvider } from '../../frame/useShown'
import type { Shown } from '../../frame/useShown'
import { useWorkspace } from '../../store'

export type PanelOp = Extract<PostOp, 'texture' | 'remesh' | 'rig' | 'animate' | 'convert'>
export type SpecOf<O extends PostOp> = Extract<ChainOpSpec, { op: O }>

export type Unavailable =
  | 'loading'
  /** Only the demo provider is configured, it runs no model ops. */
  | 'noKey'
  | 'unsupported'

export interface OpProviders<O extends PanelOp> {
  candidates: Model3dProviderId[]
  /** The asset's own provider when possible, else the first candidate. */
  provider: Model3dProviderId | null
  setProvider: (provider: Model3dProviderId) => void
  /** Provider behind the version, null for imports. */
  own: Model3dProviderId | null
  catalog: Model3dProviderCatalog | null
  caps: NonNullable<Model3dOpCaps[O]> | null
  unavailable: Unavailable | null
}

export function useOpProviders<O extends PanelOp>(op: O, version: AssetVersion, shown: Pick<Shown, 'versions' | 'asset'>): OpProviders<O> {
  const catalogs = useProviderCatalogs()
  const statuses = useProvidersStore((s) => s.statuses)
  const statusState = useProvidersStore((s) => s.statusState)
  const [picked, setPicked] = useState<{ versionId: string; provider: Model3dProviderId } | null>(null)
  const own = lineageProvider(version, shown.versions, shown.asset)

  return useMemo(() => {
    const loading = catalogs === null || statusState === 'idle' || statusState === 'loading'
    const configured = statuses.filter((row) => row.ref.family === 'model3d' && row.configured)
    const candidates = MODEL3D_PROVIDER_IDS.filter((id) => {
      const status = configured.find((row) => row.ref.id === id)
      const catalog = catalogs?.model3d.find((entry) => entry.id === id)
      return status !== undefined && status.ops !== null && status.ops.includes(op) && catalog?.opCaps[op] !== undefined
    })
    const wanted = picked !== null && picked.versionId === version.id ? picked.provider : own
    const provider = wanted !== null && candidates.includes(wanted) ? wanted : (candidates[0] ?? null)
    const catalog = provider === null ? null : (catalogs?.model3d.find((entry) => entry.id === provider) ?? null)
    const caps = (catalog?.opCaps[op] ?? null) as NonNullable<Model3dOpCaps[O]> | null
    let unavailable: Unavailable | null = null
    if (provider === null) {
      const onlyDemo = configured.every((row) => row.ref.id === 'demo')
      unavailable = loading ? 'loading' : onlyDemo ? 'noKey' : 'unsupported'
    }
    return {
      candidates,
      provider,
      setProvider: (next: Model3dProviderId) => setPicked({ versionId: version.id, provider: next }),
      own,
      catalog,
      caps,
      unavailable
    }
  }, [catalogs, statuses, statusState, picked, own, op, version.id])
}

export interface Confirmation {
  check: PreflightCheck
  label: LocalizedText
  checked: boolean
  toggle: (checked: boolean) => void
}

export interface CloudOpState {
  issues: ParamIssue[]
  fixes: ParamIssue[]
  cost: CostEstimate | null
  blockers: PreflightCheck[]
  warnings: PreflightCheck[]
  /** Account rows that were not evaluated (no balance API, no price data). */
  notes: PreflightCheck[]
  confirmations: Confirmation[]
  checking: boolean
  /** A cloud op on this asset is queued or running, submit waits for it. */
  busy: boolean
  error: AppError | null
  retry: () => void
  canSubmit: boolean
  submitting: boolean
  submit: () => void
}

interface Checked<O extends PanelOp> {
  key: string
  fixedSpec: SpecOf<O>
  issues: ParamIssue[]
  cost: CostEstimate | null
  report: PreflightReport
}

function stableKey(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return item
    const sorted: Record<string, unknown> = {}
    for (const name of Object.keys(item).sort()) sorted[name] = (item as Record<string, unknown>)[name]
    return sorted
  })
}

const NO_ISSUES: ParamIssue[] = []
const NO_CHECKS: PreflightCheck[] = []

/** `spec` null = form incomplete. `onFixed` gets the spec with the provider's auto-fixes. */
export function useCloudOp<O extends PanelOp>(options: {
  op: O
  version: AssetVersion
  provider: Model3dProviderId | null
  spec: SpecOf<O> | null
  onFixed: (spec: SpecOf<O>) => void
  onSubmitted?: (job: Job) => void
}): CloudOpState {
  const { version, provider, spec, onFixed } = options
  const onSubmitted = useRef(options.onSubmitted)
  onSubmitted.current = options.onSubmitted
  const [ackCost, setAckCost] = useState<number | null>(null)
  const [ackRights, setAckRights] = useState(false)
  const [fixes, setFixes] = useState<{ key: string; issues: ParamIssue[] } | null>(null)

  const specKey = spec === null || provider === null ? null : stableKey([provider, version.id, spec])
  const acks = useMemo<PreflightAcks | null>(
    () => (ackCost === null && !ackRights ? null : { costAmount: ackCost, contentRights: ackRights }),
    [ackCost, ackRights]
  )
  const liveKey = specKey === null ? null : `${specKey}|${stableKey(acks)}`
  const key = useDebounced(liveKey, 300)

  const scope = `${version.id}|${provider ?? ''}`
  useEffect(() => {
    setAckCost(null)
    setAckRights(false)
    setFixes(null)
  }, [scope])

  const latest = useRef({ spec, provider, acks, onFixed, liveKey })
  latest.current = { spec, provider, acks, onFixed, liveKey }

  const checked = useAsync<Checked<O> | null>(
    async () => {
      const { spec: current, provider: currentProvider, acks: currentAcks, liveKey: currentKey } = latest.current
      if (key === null || key !== currentKey || current === null || currentProvider === null) return null
      const request = { ...current, provider: currentProvider, source: { kind: 'version', versionId: version.id } } as PostOpRequest
      const job: ModelOpJobRequest = { kind: 'modelOp', provider: currentProvider, versionId: version.id, op: current, postprocess: null, deliver: null, acks: currentAcks }
      const [validated, cost, report] = await Promise.all([
        invoke('providers:validate', { requests: [request] }),
        invoke('providers:estimateCost', { requests: [request] }).catch(() => null),
        invoke('preflight:run', { request: job, imageFindings: [], director: null })
      ])
      const validation = validated.validations[0]!
      return {
        key,
        fixedSpec: specOf(validation.request as PostOpRequest) as SpecOf<O>,
        issues: validation.issues,
        cost: cost !== null && cost.basis !== 'unknown' ? cost : null,
        report
      }
    },
    [key],
    { enabled: key !== null }
  )

  const data = checked.data ?? null
  const appliedFor = useRef<string | null>(null)
  useEffect(() => {
    if (data === null || data.key !== liveKey || appliedFor.current === data.key) return
    appliedFor.current = data.key
    const applied = data.issues.filter((issue) => issue.fix !== null)
    if (applied.length === 0) return
    const fixedKey = stableKey([latest.current.provider, version.id, data.fixedSpec])
    setFixes({ key: fixedKey, issues: applied })
    latest.current.onFixed(data.fixedSpec)
  }, [data, liveKey, version.id])

  const current = data !== null && data.key === liveKey ? data : null
  const report = current?.report
  const failing = report?.checks.filter((check) => check.status === 'fail') ?? NO_CHECKS
  const isConfirmation = (check: PreflightCheck): boolean => check.autoFix?.kind === 'acknowledge'

  // Ticking changes `acks` and re-runs the check. Keep the previous rows until the new ones arrive.
  const previous = data !== null && specKey !== null && data.key.startsWith(`${specKey}|`) ? data : null
  const rows = (current ?? previous)?.report
  const costRow = rows?.checks.find((check) => check.id === 'PF-ACC-03')
  const rightsRow = rows?.checks.find((check) => check.id === 'PF-ACC-04')
  // confirmation texts by row id, passing rows have none
  const asked = useRef<{ scope: string; labels: Partial<Record<string, LocalizedText>> }>({ scope, labels: {} })
  if (asked.current.scope !== scope) asked.current = { scope, labels: {} }
  const labelOf = (check: PreflightCheck): LocalizedText => {
    if (check.autoFix !== null && check.autoFix.kind === 'acknowledge') asked.current.labels[check.id] = check.autoFix.label
    return asked.current.labels[check.id] ?? check.label
  }

  const confirmations: Confirmation[] = []
  if (costRow !== undefined && (ackCost !== null || (costRow.status === 'fail' && isConfirmation(costRow)))) {
    confirmations.push({
      check: costRow,
      label: labelOf(costRow),
      checked: current !== null ? costRow.status !== 'fail' : ackCost !== null,
      toggle: (value) => setAckCost(value ? (rows?.cost?.max ?? rows?.cost?.amount ?? 0) : null)
    })
  }
  if (rightsRow !== undefined && (ackRights || (rightsRow.status === 'fail' && isConfirmation(rightsRow)))) {
    confirmations.push({ check: rightsRow, label: labelOf(rightsRow), checked: current !== null ? rightsRow.status !== 'fail' : ackRights, toggle: setAckRights })
  }

  const blockers = failing.filter((check) => check.severity === 'block' && !isConfirmation(check))
  const warnings = failing.filter((check) => check.severity === 'warn' && !isConfirmation(check))
  const notes = report?.checks.filter((check) => check.skipReason === 'not_evaluated' && check.group === 'account') ?? NO_CHECKS
  const issues = current?.issues.filter((issue) => issue.fix === null) ?? NO_ISSUES
  const checking = liveKey !== null && (current === null || checked.loading)

  const create = useAsyncCallback(
    async (request: ModelOpJobRequest) => {
      const { job } = await invoke('jobs:create', { request })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        useWorkspace.getState().trackJob(job.id)
        setAckCost(null)
        onSubmitted.current?.(job)
      },
      onError: (error) => {
        presentError(error, { id: 'cloud-op-submit' })
        checked.retry()
      }
    }
  )

  const busy = useJobsForAsset(version.assetId).some((job) => job.kind === 'modelOp' && isJobActive(job))
  const canSubmit =
    !checking &&
    !busy &&
    report !== undefined &&
    report.blocking === 0 &&
    issues.every((issue) => issue.severity !== 'block') &&
    confirmations.every((confirmation) => confirmation.checked) &&
    !create.loading

  const submit = useCallback(() => {
    const fixed = report?.fixedRequest
    if (!canSubmit || fixed === undefined || fixed.kind !== 'modelOp') return
    void create.run(fixed)
  }, [canSubmit, report, create])

  return {
    issues,
    fixes: fixes !== null && fixes.key === specKey ? fixes.issues : NO_ISSUES,
    cost: current?.cost ?? null,
    blockers,
    warnings,
    notes,
    confirmations,
    checking,
    busy,
    error: checked.error,
    retry: checked.retry,
    canSubmit,
    submitting: create.loading,
    submit
  }
}
