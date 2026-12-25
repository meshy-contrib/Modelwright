// Everything the panel derives from the draft. Asynchronous steps, newest answer wins:
//   presets:map                      -> numbers of step ②, parameters of step ③
//   providers:validate + estimate    -> auto-fixes, notes, cost per step
//   buildGenerateRequest + preflight -> checklist of step ④, the request to submit

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppError, AssetId } from '@shared/common'
import type { AssetCategory } from '@shared/domain/asset'
import { ASSET_TYPE_CATEGORY } from '@shared/domain/asset'
import type { UnityProject } from '@shared/domain/engine'
import type { ViewSlot } from '@shared/domain/image'
import type { GenerateJobRequest } from '@shared/domain/job'
import type { PreflightAcks, PreflightReport } from '@shared/domain/preflight'
import type { PresetSelection, PresetTables, ProviderPresetMapping, ResolvedPreset } from '@shared/domain/preset'
import { isGenerateRequest } from '@shared/domain/provider'
import type {
  ChainOpSpec,
  CostEstimate,
  GenerateOp,
  GenerationParams,
  Model3dDescriptor,
  Model3dProviderCatalog,
  Model3dProviderId,
  ParamIssue,
  ProviderConfigStatus
} from '@shared/domain/provider'
import type { AppSettings, OneClickOptions } from '@shared/domain/settings'
import { baseMotionsFor, buildGenerateRequest, runPreflight } from '@/features/flows'
import type { GenerateIntent } from '@/features/flows'
import { railFolderId, useWorkspace } from '@/features/workspace/store'
import { useLocale, pickText } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { useWorkspaceLocation } from '@/lib/paths'
import { automaticDelivery, findProject, useAssetDetail, usePresetTables, useBalance, useProvidersStore, useEngineStore, useSettings, useUnityProjects } from '@/stores'
import { useAvailableSlugs } from './availableSlugs'
import {
  NAME_MAX,
  SLUG_RE,
  autoName,
  cleanTags,
  describeAutoSlug,
  directorCurrent,
  directorOf,
  draftChain,
  draftGenerateRequest,
  findingsOf,
  inputOf,
  isInputIssue,
  mergeParams,
  multiviewSlots,
  opOf,
  presetInputMode,
  requestBrief
} from './model'
import type { InputIssue } from './model'
import { useDraft } from './store'
import type { DraftState } from './store'
import { draftSteps } from './chain'

export interface ChainEntry {
  spec: ChainOpSpec
  removed: boolean
  kept: boolean
  issues: ParamIssue[]
}

export interface Naming {
  name: string
  nameAuto: boolean
  slug: string
  slugAuto: boolean
  slugPinyin: boolean
  /** Name before the library numbered it. */
  slugWished: string
  /** Who holds the wished name, null = free. */
  slugHeldBy: 'asset' | 'job' | null
  slugStoredAs: string | null
  slugValid: boolean
  category: AssetCategory
  tags: string[]
  /** Asset that gets a new version, null = new asset. */
  targetAssetId: AssetId | null
  targetGone: boolean
}

export interface Plan {
  settings: AppSettings
  tables: PresetTables
  catalogs: Model3dProviderCatalog[]
  statuses: ProviderConfigStatus[]
  configured: Model3dProviderId[]
  provider: Model3dProviderId
  catalog: Model3dProviderCatalog
  status: ProviderConfigStatus | undefined
  selection: PresetSelection
  op: GenerateOp
  /** Empty = no multi-view for this model. */
  viewSlots: ViewSlot[]
  inputIssue: InputIssue | null
  // step ② / ③
  resolved: ResolvedPreset | null
  mapping: ProviderPresetMapping | null
  mapError: AppError | null
  /** Parameters after the provider's auto-fixes, null until the mapping arrived. */
  params: GenerationParams | null
  model: Model3dDescriptor | null
  issues: ParamIssue[]
  chain: ChainEntry[]
  validating: boolean
  /** Price of the current parameters, null while unknown. */
  cost: CostEstimate | null
  /** The price of the current parameters is being worked out. */
  pricing: boolean
  naming: Naming
  // footer
  oneClick: OneClickOptions
  project: UnityProject | undefined
  postprocess: boolean
  /** null = the result stays in the library */
  deliverTo: string | null
  // step ④
  report: PreflightReport | null
  reportCurrent: boolean
  checking: boolean
  preflightError: AppError | null
  shared: Pick<GenerateIntent, 'provider' | 'selection' | 'category' | 'tags' | 'folderId' | 'postprocess' | 'deliverTo'>
  evaluate: (acks?: PreflightAcks) => Promise<PreflightReport | null>
}

interface Keyed<T> {
  key: string | null
  value: T | null
  error: AppError | null
  loading: boolean
}

/** Runs `fn` when `key` changes and keeps the newest answer. null key = nothing to compute. */
function useKeyed<T>(key: string | null, fn: () => Promise<T>, delayMs = 0): Keyed<T> {
  const [state, setState] = useState<Keyed<T>>({ key: null, value: null, error: null, loading: key !== null })
  const latest = useRef(fn)
  latest.current = fn
  useEffect(() => {
    if (key === null) {
      setState((previous) => (previous.loading ? { ...previous, loading: false } : previous))
      return
    }
    let stale = false
    setState((previous) => ({ ...previous, loading: true }))
    const timer = setTimeout(() => {
      latest.current().then(
        (value) => {
          if (!stale) setState({ key, value, error: null, loading: false })
        },
        (thrown: unknown) => {
          if (!stale) setState((previous) => ({ key, value: previous.value, error: asAppError(thrown), loading: false }))
        }
      )
    }, delayMs)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [key, delayMs])
  return state
}

type ParamEdits = Pick<DraftState, 'paramEdits' | 'extraEdits' | 'removedChain' | 'chainKept'>

/** `buildGenerateRequest` with the panel's parameter and chain edits on top. */
export async function composeRequest(intent: GenerateIntent, settings: AppSettings, edits: ParamEdits, acks: PreflightAcks | null): Promise<GenerateJobRequest> {
  const built = await buildGenerateRequest(intent, settings)
  const models = useProvidersStore.getState().catalogs?.model3d.find((entry) => entry.id === built.mapping.provider)?.models ?? []
  const chain = draftSteps(built.mapping.chain, edits)
  return {
    ...built.request,
    params: mergeParams(built.mapping.params, edits.paramEdits, edits.extraEdits, models),
    chain,
    // the rig step may have been removed
    motions: built.request.motions == null ? null : baseMotionsFor(built.resolved, chain),
    acks
  }
}

export function usePlan(): Plan | null {
  const draft = useDraft()
  const settings = useSettings()
  const tables = usePresetTables()
  const catalogs = useProvidersStore((s) => s.catalogs)
  const statuses = useProvidersStore((s) => s.statuses)
  const projects = useUnityProjects()
  const missingProjects = useEngineStore((s) => s.missingProjects)
  const [where] = useWorkspaceLocation()
  const openAsset = useAssetDetail(where.assetId)
  const locale = useLocale()

  // provider
  const configured = useMemo(
    () => statuses.flatMap((row) => (row.ref.family === 'model3d' && row.configured ? [row.ref.id] : [])),
    [statuses]
  )
  const fallbackProvider = settings?.model3d.defaultProvider ?? 'demo'
  const wantedProvider = draft.providerForOne ?? draft.provider ?? fallbackProvider
  const provider: Model3dProviderId = configured.includes(wantedProvider) ? wantedProvider : configured.includes(fallbackProvider) ? fallbackProvider : (configured[0] ?? 'demo')
  const catalog = catalogs?.model3d.find((entry) => entry.id === provider) ?? null
  const status = statuses.find((row) => row.ref.family === 'model3d' && row.ref.id === provider)
  const balance = useBalance(provider).balance?.available ?? null

  const selection = draft.selection ?? settings?.defaults.preset ?? null
  const op = opOf(draft.mode, draft)
  const inputMode = presetInputMode(draft)

  // presets:map
  const mapKey = selection !== null && catalog !== null ? JSON.stringify([selection, provider, inputMode]) : null
  const mapped = useKeyed(mapKey, () => invoke('presets:map', { selection: selection as PresetSelection, provider, input: inputMode }))
  // may lag one answer behind
  const mapping = mapped.value !== null && mapped.value.mapping.provider === provider ? mapped.value.mapping : null
  const resolved = mapping !== null ? (mapped.value?.resolved ?? null) : null

  const wanted = useMemo(() => (mapping === null ? null : mergeParams(mapping.params, draft.paramEdits, draft.extraEdits, catalog?.models ?? [])), [mapping, draft.paramEdits, draft.extraEdits, catalog])
  const steps = useMemo(() => (mapping === null ? [] : draftSteps(mapping.chain, draft)), [mapping, draft.removedChain, draft.chainKept])
  const draftRequests = useMemo(() => {
    if (wanted === null) return null
    return draftChain(provider, draftGenerateRequest(draft, provider, op, wanted), steps)
  }, [wanted, steps, provider, op, draft.mode, draft.prompt, draft.negativePrompt, draft.image, draft.views])
  const validateKey = draftRequests !== null ? JSON.stringify(draftRequests) : null
  // without prompt and picture, so the price stays on the button while the user types
  const priceKey = JSON.stringify([provider, op, wanted, steps])
  const validated = useKeyed(
    validateKey,
    async () => {
      const requests = draftRequests ?? []
      const { validations } = await invoke('providers:validate', { requests })
      const cost = await invoke('providers:estimateCost', { requests: validations.map((v) => v.request) }).catch(() => null)
      return { validations, cost: cost?.basis === 'unknown' ? null : cost, priceKey }
    },
    120
  )
  const validation = validated.key === validateKey ? validated.value : null
  const first = validation?.validations[0]?.request
  const params = first !== undefined && isGenerateRequest(first) ? first.params : wanted
  const model = catalog !== null && params !== null ? (catalog.models.find((entry) => entry.id === params.model) ?? null) : null
  const issues = useMemo(() => (validation?.validations[0]?.issues ?? []).filter((issue) => !isInputIssue(issue)), [validation])
  const chain = useMemo<ChainEntry[]>(() => {
    if (mapping === null) return []
    let kept = 0
    return mapping.chain.map((spec) => {
      const removed = draft.removedChain.includes(spec.op)
      const issuesOfStep = removed ? [] : (validation?.validations[++kept]?.issues ?? [])
      const own = draft.chainKept[spec.op]
      return { spec: own ?? spec, removed, kept: own !== undefined, issues: issuesOfStep }
    })
  }, [mapping, draft.removedChain, draft.chainKept, validation])

  const modelPinned = draft.paramEdits.model !== undefined
  const viewSlots = useMemo(() => (catalog === null ? [] : multiviewSlots(catalog, model, modelPinned)), [catalog, model, modelPinned])
  const base = inputOf(draft, catalog?.multiview ?? null, model?.id ?? null)
  const usable = configured.includes(provider)
  const inputIssue: InputIssue | null = !usable ? 'provider' : mapping !== null && !mapping.supported ? 'unsupported' : base.issue
  const input = inputIssue === null ? base.input : null
  const findings = useMemo(() => findingsOf(draft), [draft])

  // naming
  const typeRow = tables?.assetTypes.find((row) => row.id === selection?.assetType)
  const typeLabel = typeRow === undefined ? '' : pickText(typeRow, locale)
  const directorForName = directorCurrent(draft) ? draft.director : null
  const nameAuto = draft.name === null
  const automaticName = autoName(draft, directorForName, typeLabel || 'Asset', locale)
  const name = (draft.name ?? automaticName).slice(0, NAME_MAX)
  // A typed name equal to the automatic one counts as automatic.
  const suggested = describeAutoSlug(draft.name !== null && draft.name.trim() === automaticName.trim() ? { ...draft, name: null } : draft, directorForName, typeRow?.en ?? 'Asset')
  const slugAuto = draft.slug === null || draft.slug === ''
  const slugWished = slugAuto ? suggested.slug : (draft.slug as string)
  const brief = requestBrief(draft)
  const targetAssetId = draft.toCurrentAsset && where.assetId !== null ? where.assetId : null
  const targetGone = targetAssetId !== null && openAsset.asset === null && !openAsset.loading
  // Name the library would store now (MuTong -> MuTong01). A new version keeps the asset's name.
  const names = useAvailableSlugs(SLUG_RE.test(slugWished) && targetAssetId === null && draft.mode !== 'batch' ? [slugWished] : [])
  const answer = names.answers[0] ?? null
  const slugHeldBy = answer !== null && (answer.heldBy === 'asset' || answer.heldBy === 'job') ? answer.heldBy : null
  const slug = slugAuto && answer !== null ? answer.slug : slugWished
  const naming: Naming = {
    name,
    nameAuto,
    slug,
    slugAuto,
    slugPinyin: slugAuto && suggested.pinyin,
    slugWished,
    slugHeldBy,
    slugStoredAs: !slugAuto && slugHeldBy !== null && answer !== null ? answer.slug : null,
    slugValid: SLUG_RE.test(slug),
    category: draft.category ?? (selection !== null ? ASSET_TYPE_CATEGORY[selection.assetType] : 'prop'),
    tags: cleanTags(draft.tags),
    targetAssetId,
    targetGone
  }

  // one-click
  const oneClick = draft.oneClickForOne ?? draft.oneClick ?? settings?.defaults.oneClick ?? { enabled: false, postprocess: true, deliver: true, projectPath: null }
  // Project named here or in the settings, else the pinned one, else that of the only open editor.
  const preferredProject = oneClick.projectPath ?? settings?.defaults.oneClick.projectPath ?? null
  const delivery = useMemo(() => automaticDelivery(projects, preferredProject, missingProjects), [projects, preferredProject, missingProjects])
  const project = delivery.reason === 'missing' ? undefined : findProject(projects, delivery.path)
  const postprocess = oneClick.postprocess
  const deliverTo = oneClick.enabled && oneClick.deliver ? delivery.path : null

  const folderId = useWorkspace(railFolderId)
  const intent = useMemo<GenerateIntent | null>(() => {
    if (input === null || selection === null) return null
    return {
      provider,
      input,
      selection,
      name: naming.name.trim().length > 0 ? naming.name.trim() : typeLabel || 'Asset',
      slug: naming.slugValid ? naming.slug : null,
      brief,
      category: draft.category,
      tags: naming.tags,
      folderId,
      targetAssetId,
      postprocess,
      deliverTo
    }
    // The JSON strings compare these objects by value.
  }, [JSON.stringify(input), JSON.stringify(selection), provider, naming.name, naming.slug, naming.slugValid, brief, draft.category, JSON.stringify(naming.tags), folderId, targetAssetId, postprocess, deliverTo, typeLabel])
  const acks = useMemo<PreflightAcks>(
    () => ({ costAmount: draft.costConfirmed, contentRights: draft.rightsConfirmed }),
    [draft.costConfirmed, draft.rightsConfirmed]
  )
  const director = useMemo(() => directorOf(draft), [draft])
  // plus what main reads itself: confirmation settings, key, balance, target asset, project state
  const preflightKey =
    intent === null || settings === null
      ? null
      : JSON.stringify([
          intent,
          draft.paramEdits,
          draft.extraEdits,
          draft.removedChain,
          draft.chainKept,
          acks,
          findings,
          director,
          settings.defaults.confirmCostAboveCredits,
          settings.defaults.contentRightsAcknowledged,
          status?.keyHint ?? null,
          status?.keyRejected ?? false,
          balance,
          targetGone,
          deliverTo !== null ? (project ?? null) : null,
          // the delivery format depends on the view and the format setting (`automaticDeliveryOptions`)
          deliverTo !== null ? [settings.ui.advanced, settings.unity.delivery.format] : null
        ])

  const context = useRef({ intent, settings, draft, acks, findings, director, key: preflightKey, namesSettled: names.settled })
  context.current = { intent, settings, draft, acks, findings, director, key: preflightKey, namesSettled: names.settled }
  const run = useRef(0)
  const [evaluated, setEvaluated] = useState<{ key: string; report: PreflightReport } | null>(null)
  const [checking, setChecking] = useState(false)
  const [preflightError, setPreflightError] = useState<AppError | null>(null)

  const evaluate = useCallback(async (explicit?: PreflightAcks) => {
    await context.current.namesSettled()
    const now = context.current
    if (now.intent === null || now.settings === null || now.key === null) return null
    const mine = ++run.current
    setChecking(true)
    try {
      const request = await composeRequest(now.intent, now.settings, now.draft, explicit ?? now.acks)
      const report = await runPreflight(request, now.findings, now.director)
      if (mine === run.current) {
        if (explicit === undefined) setEvaluated({ key: now.key, report })
        setPreflightError(null)
      }
      return report
    } catch (thrown) {
      if (mine === run.current) setPreflightError(asAppError(thrown))
      throw thrown
    } finally {
      if (mine === run.current) setChecking(false)
    }
  }, [])

  useEffect(() => {
    if (preflightKey === null) {
      run.current++
      setChecking(false)
      return
    }
    const timer = setTimeout(() => void evaluate().catch(() => undefined), 300)
    return () => clearTimeout(timer)
  }, [preflightKey, evaluate])

  if (settings === null || tables === null || catalogs === null || catalog === null || selection === null) return null

  const reportCurrent = evaluated !== null && evaluated.key === preflightKey
  return {
    settings,
    tables,
    catalogs: catalogs.model3d,
    statuses,
    configured,
    provider,
    catalog,
    status,
    selection,
    op,
    viewSlots,
    inputIssue,
    resolved,
    mapping,
    mapError: mapped.key === mapKey ? mapped.error : null,
    params,
    model,
    issues,
    chain,
    validating: validated.loading || mapped.loading,
    cost: validated.value?.priceKey === priceKey ? validated.value.cost : null,
    pricing: mapped.key !== mapKey || (validateKey !== null && validated.key !== validateKey && validated.value?.priceKey !== priceKey),
    naming,
    oneClick,
    project,
    postprocess,
    deliverTo,
    report: preflightKey !== null ? (evaluated?.report ?? null) : null,
    reportCurrent,
    checking: checking || (preflightKey !== null && !reportCurrent),
    preflightError: preflightKey !== null ? preflightError : null,
    shared: { provider, selection, category: draft.category, tags: naming.tags, folderId, postprocess, deliverTo },
    evaluate
  }
}
