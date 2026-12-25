import type { NeuronAnalysis } from '@shared/mesh/neuronRig'
import type { MotionClip } from '@shared/motion/templates'
import type { RestSkeleton } from '@/viewer'
import { create } from 'zustand'
import { isRecord } from '@shared/common'
import type { AssetId, FolderId, ImageId, JobId, LocalizedText, VersionId } from '@shared/common'
import type { GenerateJobRequest } from '@shared/domain/job'
import type { PostProcessOverrides } from '@shared/domain/postprocess'
import type { PresetSelection } from '@shared/domain/preset'
import { WORKSPACE_MODULES } from '@/lib/paths'
import type { WorkspaceModule } from '@/lib/paths'
import { readStored, writeStored } from '@/lib/storage'
import { registerReset } from '@/stores/registry'

export type GenerateSeed =
  /** Home's entry cards: 高精度模型 / 游戏就绪网格 */
  | { kind: 'intent'; intent: 'hd' | 'game' }
  | { kind: 'text'; prompt: string }
  /** A picture card on Home. `name` null = the file's, `deliverTo` null = library only, undefined = not known yet. */
  | { kind: 'image'; imageId: ImageId; name: string | null; selection: PresetSelection; deliverTo: string | null | undefined }
  /** Pictures dropped on the stage. */
  | { kind: 'files'; files: File[] }
  | { kind: 'recipe'; request: GenerateJobRequest }

export interface ClipSources {
  versionId: VersionId
  fileClips: string[]
  /** Saved recipes that gave no clip on this rig. */
  unplayable: string[]
}

export const RAIL_TABS = ['assets', 'properties', 'history'] as const
export type RailTab = (typeof RAIL_TABS)[number]

/** From the 验收清单 to the 后处理 panel. `reason` = label of the fix, null when only the platform is handed over. */
export interface PostprocessSeed {
  versionId: VersionId
  overrides: Partial<PostProcessOverrides>
  reason: LocalizedText | null
  /** What-if preset of the checklist; null keeps the panel's. */
  preset: PresetSelection | null
}

interface WorkspaceState {
  neuronPreview: { versionId: VersionId; analysis: NeuronAnalysis } | null
  setNeuronPreview: (preview: { versionId: VersionId; analysis: NeuronAnalysis } | null) => void
  restSkeleton: { versionId: VersionId; rest: RestSkeleton } | null
  setRestSkeleton: (value: { versionId: VersionId; rest: RestSkeleton } | null) => void
  motionPreview: { versionId: VersionId; clip: MotionClip } | null
  setMotionPreview: (preview: { versionId: VersionId; clip: MotionClip } | null) => void
  /** Bumped when the user asks for the bind pose; turns the live preview off. */
  restPoseRequests: number
  requestRestPose: () => void
  motionsRevision: number
  bumpMotions: () => void
  /** null until the designed clips have been added. */
  clipSources: ClipSources | null
  setClipSources: (value: ClipSources | null) => void
  /** Version whose 权重整理 card should scroll into view once. */
  weightFixFocus: VersionId | null
  focusWeightFix: (versionId: VersionId | null) => void
  trackedJobId: JobId | null
  trackJob: (jobId: JobId | null) => void
  /** Job the open viewport shows, null while another page or asset is open. */
  stageJobId: JobId | null
  generateSeed: GenerateSeed | null
  seedGenerate: (seed: GenerateSeed) => void
  takeGenerateSeed: () => GenerateSeed | null

  /** Show each version the tracked job commits. Off once the user opens something else. */
  followTracked: boolean
  setFollowTracked: (follow: boolean) => void
  lastShown: { assetId: AssetId; versionId: VersionId | null } | null
  rememberShown: (shown: { assetId: AssetId; versionId: VersionId | null } | null) => void
  resuming: boolean
  setResuming: (resuming: boolean) => void
  lastModule: WorkspaceModule | null
  rememberModule: (module: WorkspaceModule) => void
  railOpen: boolean
  railTab: RailTab
  setRailOpen: (open: boolean) => void
  /** Folder shown in the rail, new assets go into it. null = the whole library. */
  railFolder: FolderId | 'inbox' | null
  setRailFolder: (folder: FolderId | 'inbox' | null) => void
  showRailTab: (tab: RailTab) => void
  compareVersionId: VersionId | null
  setCompareVersion: (versionId: VersionId | null) => void
  postprocessSeed: PostprocessSeed | null
  seedPostprocess: (seed: PostprocessSeed) => void
  takePostprocessSeed: (versionId: VersionId) => PostprocessSeed | null
}

const initial = {
  neuronPreview: null,
  restSkeleton: null,
  motionPreview: null,
  restPoseRequests: 0,
  motionsRevision: 0,
  clipSources: null as ClipSources | null,
  weightFixFocus: null as VersionId | null,
  trackedJobId: null,
  stageJobId: null as JobId | null,
  generateSeed: null,
  followTracked: false,
  lastShown: null,
  resuming: false,
  lastModule: null as WorkspaceModule | null,
  railOpen: true,
  railTab: 'assets' as RailTab,
  railFolder: null,
  compareVersionId: null,
  postprocessSeed: null
}

/** `AssetNaming.folderId` of an asset made in the workspace. */
export function railFolderId({ railFolder }: Pick<WorkspaceState, 'railFolder'>): FolderId | null | undefined {
  if (railFolder === null) return undefined
  return railFolder === 'inbox' ? null : railFolder
}

const STORAGE_KEY = 'modelwright.workspace'

type Remembered = Pick<WorkspaceState, 'lastShown' | 'lastModule' | 'railOpen' | 'railTab'>

function remembered(): Partial<Remembered> {
  const stored = readStored(STORAGE_KEY)
  if (!isRecord(stored)) return {}
  const out: Partial<Remembered> = {}
  const last = stored['lastShown']
  if (isRecord(last) && typeof last['assetId'] === 'string' && last['assetId'] !== '' && (last['versionId'] === null || typeof last['versionId'] === 'string')) {
    out.lastShown = { assetId: last['assetId'] as AssetId, versionId: last['versionId'] as VersionId | null }
  }
  const module = WORKSPACE_MODULES.find((id) => id === stored['lastModule'])
  if (module !== undefined) out.lastModule = module
  if (typeof stored['railOpen'] === 'boolean') out.railOpen = stored['railOpen']
  const tab = RAIL_TABS.find((id) => id === stored['railTab'])
  if (tab !== undefined) out.railTab = tab
  return out
}

export const useWorkspace = create<WorkspaceState>()((set, get) => ({
  ...initial,
  ...remembered(),
  trackJob: (jobId) => set({ trackedJobId: jobId, followTracked: jobId !== null }),
  setNeuronPreview: (preview) => {
    const current = get().neuronPreview
    if (current === preview || (current !== null && preview !== null && current.versionId === preview.versionId && current.analysis === preview.analysis)) return
    set({ neuronPreview: preview })
  },
  setRestSkeleton: (value) => {
    const current = get().restSkeleton
    if (current === value || (current !== null && value !== null && current.versionId === value.versionId && current.rest === value.rest)) return
    set({ restSkeleton: value })
  },
  setMotionPreview: (preview) => {
    if (get().motionPreview === preview) return
    set({ motionPreview: preview })
  },
  requestRestPose: () => set({ motionPreview: null, restPoseRequests: get().restPoseRequests + 1 }),
  bumpMotions: () => set({ motionsRevision: get().motionsRevision + 1 }),
  focusWeightFix: (versionId) => set({ weightFixFocus: versionId }),
  setClipSources: (value) => {
    const current = get().clipSources
    const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, i) => name === b[i])
    if (current === value || (current !== null && value !== null && current.versionId === value.versionId && same(current.fileClips, value.fileClips) && same(current.unplayable, value.unplayable))) return
    set({ clipSources: value })
  },
  seedGenerate: (seed) => set({ generateSeed: seed }),
  takeGenerateSeed: () => {
    const seed = get().generateSeed
    if (seed !== null) set({ generateSeed: null })
    return seed
  },
  setFollowTracked: (follow) => {
    if (get().followTracked !== follow) set({ followTracked: follow })
  },
  rememberShown: (shown) => {
    const last = get().lastShown
    if (last?.assetId === shown?.assetId && last?.versionId === shown?.versionId) return
    set({ lastShown: shown })
  },
  setResuming: (resuming) => {
    if (get().resuming !== resuming) set({ resuming })
  },
  rememberModule: (module) => {
    if (get().lastModule !== module) set({ lastModule: module })
  },
  setRailOpen: (open) => set({ railOpen: open }),
  setRailFolder: (folder) => set({ railFolder: folder }),
  showRailTab: (tab) => set({ railTab: tab, railOpen: true }),
  setCompareVersion: (versionId) => set({ compareVersionId: versionId }),
  seedPostprocess: (seed) => set({ postprocessSeed: seed }),
  takePostprocessSeed: (versionId) => {
    const seed = get().postprocessSeed
    if (seed === null || seed.versionId !== versionId) return null
    set({ postprocessSeed: null })
    return seed
  }
}))

useWorkspace.subscribe((state, previous) => {
  if (state.lastShown === previous.lastShown && state.lastModule === previous.lastModule && state.railOpen === previous.railOpen && state.railTab === previous.railTab) return
  writeStored(STORAGE_KEY, { lastShown: state.lastShown, lastModule: state.lastModule, railOpen: state.railOpen, railTab: state.railTab } satisfies Remembered)
})

registerReset(() => useWorkspace.setState(initial))
