// 动作配方 (motion recipes): template, parameters, clip name and joint corrections, saved as `motions.json` next to the
// model. The viewer and the 试机场 sample the clips from it, the mesh worker bakes them into a GLB.

import { isVec3 } from '../common'
import type { Vec3 } from './math'
import type { JointRole, JointSide, MappingOverrides, RigGraph, SkeletonInput } from './rigGraph'
import { JOINT_ROLES, mapSkeleton } from './rigGraph'
import type { MotionClip, MotionParams, MotionStance, MotionTemplateId, MotionTrack, WalkInfeasibility } from './templates'
import { LEGACY_MOTION_REVISION, MOTION_STANCES, MOTION_TEMPLATE_IDS, MotionInfeasibleError, isKnownRevision, normaliseParams, sampleClip } from './templates'

export const MOTIONS_SCHEMA = 'modelwright.motions/1'
export const MOTIONS_FILE_NAME = 'motions.json'
/** Copies kept beside the motions file: the first one replaced, and the last one. */
export const MOTIONS_BACKUP_ORIGINAL = 'motions.backup-original.json'
export const MOTIONS_BACKUP_PREVIOUS = 'motions.backup-previous.json'
export const CLIP_NAME_MAX = 40
export const RECIPES_MAX = 32

export interface MotionRecipe {
  id: string
  name: string
  template: MotionTemplateId
  params: MotionParams
  /** Absent in older files = `rest`. */
  stance?: MotionStance
  /** Template revision, absent in older files = 1. Unknown revisions stay in the file but do not play. */
  revision?: number
  createdAt: string
}

/** Stands for a revision field that is not a positive whole number. Such a recipe is kept but does not play. */
export const INVALID_MOTION_REVISION = 0

export function recipeRevision(recipe: Pick<MotionRecipe, 'revision'>): number {
  return recipe.revision ?? LEGACY_MOTION_REVISION
}

function parsedRevision(value: unknown): number | undefined {
  if (value === undefined) return undefined
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : INVALID_MOTION_REVISION
}

export function recipeStance(recipe: Pick<MotionRecipe, 'stance'>): MotionStance {
  return recipe.stance ?? 'rest'
}

export function sameClipName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

export function upgradesLegacyStance(file: Pick<MotionsFile, 'recipes'>, name: string, stance: MotionStance): boolean {
  if (stance !== 'natural') return false
  const replaced = file.recipes.find((recipe) => sameClipName(recipe.name, name))
  return replaced !== undefined && recipeStance(replaced) === 'rest'
}

export function upgradesRevision(file: Pick<MotionsFile, 'recipes'>, name: string, revision: number): boolean {
  const replaced = file.recipes.find((recipe) => sameClipName(recipe.name, name))
  return replaced !== undefined && (recipeRevision(replaced) < revision || !isKnownRevision(recipeRevision(replaced)))
}

export interface MotionMapping {
  joints: Record<string, { role: JointRole; side: JointSide }>
  /** Facing direction in the model frame, null = automatic. */
  forward: Vec3 | null
}

export const IMPORTED_MAX = 32
/** Two minutes at 30 keys/s. */
export const IMPORTED_KEYS_MAX = 3600

export interface ImportedTrack {
  joint: string
  path: 'rotation' | 'translation'
  /** 4 (local xyzw) or 3 (local position) per key. Key k is at k / fps, or at `times[k]`. */
  values: number[]
  /** Own key times in seconds, increasing from 0. For stepped curves whose jumps fall between the clip's keys. */
  times?: number[]
  /** glTF STEP, absent = linear. */
  interpolation?: 'step'
}

/** File and clip an import came from. Unlike `source`, the path is unique. */
export interface ImportedOrigin {
  path: string
  clip: string
  sha256: string | null
}

export interface ImportedClip {
  id: string
  name: string
  source: string
  origin?: ImportedOrigin
  fps: number
  keys: number
  loop: boolean
  tracks: ImportedTrack[]
  createdAt: string
}

export interface MotionsFile {
  schema: typeof MOTIONS_SCHEMA
  mapping: MotionMapping
  recipes: MotionRecipe[]
  imported?: ImportedClip[]
}

export function emptyMotions(): MotionsFile {
  return { schema: MOTIONS_SCHEMA, mapping: { joints: {}, forward: null }, recipes: [], imported: [] }
}

export function newImportedId(): string {
  return `imp_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
}

function parseImportedClip(value: unknown): ImportedClip | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const fps = typeof raw['fps'] === 'number' && raw['fps'] >= 1 && raw['fps'] <= 120 ? raw['fps'] : null
  const keys = typeof raw['keys'] === 'number' && Number.isInteger(raw['keys']) && raw['keys'] >= 1 && raw['keys'] <= IMPORTED_KEYS_MAX ? raw['keys'] : null
  if (fps === null || keys === null || !Array.isArray(raw['tracks'])) return null
  const tracks: ImportedTrack[] = []
  for (const track of raw['tracks'] as unknown[]) {
    if (typeof track !== 'object' || track === null) continue
    const { joint, path, values, times, interpolation } = track as Record<string, unknown>
    const width = path === 'rotation' ? 4 : path === 'translation' ? 3 : 0
    const own = times === undefined ? null : ownTimes(times, (keys - 1) / fps)
    if (times !== undefined && own === null) continue
    const count = own === null ? keys : own.length
    if (width === 0 || typeof joint !== 'string' || joint.length === 0 || joint.length > 128 || !Array.isArray(values) || values.length !== count * width) continue
    if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) continue
    tracks.push({ joint, path: path as 'rotation' | 'translation', values: values as number[], ...(own !== null ? { times: own } : {}), ...(interpolation === 'step' ? { interpolation: 'step' as const } : {}) })
  }
  const rawOrigin = raw['origin']
  const origin: ImportedOrigin | null =
    typeof rawOrigin === 'object' && rawOrigin !== null && typeof (rawOrigin as { path?: unknown }).path === 'string' && typeof (rawOrigin as { clip?: unknown }).clip === 'string'
      ? { path: ((rawOrigin as { path: string }).path).slice(0, 512), clip: ((rawOrigin as { clip: string }).clip).slice(0, 200), sha256: typeof (rawOrigin as { sha256?: unknown }).sha256 === 'string' ? ((rawOrigin as { sha256: string }).sha256).slice(0, 64) : null }
      : null
  return {
    id: typeof raw['id'] === 'string' && raw['id'].length > 0 && raw['id'].length <= 64 ? raw['id'] : newImportedId(),
    name: cleanClipName(typeof raw['name'] === 'string' ? raw['name'] : '', 'clip'),
    source: typeof raw['source'] === 'string' ? raw['source'].slice(0, 200) : '',
    ...(origin ? { origin } : {}),
    fps,
    keys,
    loop: raw['loop'] !== false,
    tracks,
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'] : new Date(0).toISOString()
  }
}

function ownTimes(value: unknown, length: number): number[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > IMPORTED_KEYS_MAX) return null
  let previous = -Infinity
  for (const t of value) {
    if (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t <= previous || t > length + 1e-4) return null
    previous = t
  }
  return value as number[]
}

export function importedToClip(graph: RigGraph, clip: ImportedClip): MotionClip {
  const times = new Float32Array(clip.keys)
  for (let k = 0; k < clip.keys; k++) times[k] = k / clip.fps
  const tracks: MotionTrack[] = []
  for (const track of clip.tracks) {
    const index = graph.joints.findIndex((joint) => joint.name === track.joint)
    if (index < 0) continue
    tracks.push({ joint: index, path: track.path, times: track.times !== undefined ? Float32Array.from(track.times) : times, values: Float32Array.from(track.values), ...(track.interpolation === 'step' ? { interpolation: 'step' as const } : {}) })
  }
  return { name: clip.name, duration: Math.max(1 / clip.fps, (clip.keys - 1) / clip.fps), loop: clip.loop, tracks }
}

/** Names the 试机场 and the Unity playground controller recognise. */
export function suggestedClipName(template: MotionTemplateId): string {
  return template
}

export function newRecipeId(): string {
  return `mot_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
}

export function cleanClipName(name: string, fallback: string): string {
  const cleaned = cutClipName(name.replace(/[|/\\:]/g, ' ').replace(/\s+/g, ' ').trim(), CLIP_NAME_MAX)
  return cleaned.length > 0 ? cleaned : fallback
}

/** Cuts at UTF-16 units without splitting a surrogate pair. */
export function cutClipName(text: string, max: number): string {
  if (text.length <= max) return text
  const end = max > 0 && /[\uD800-\uDBFF]/.test(text[max - 1]!) ? max - 1 : max
  return text.slice(0, Math.max(0, end))
}

/** `name`, else the first free `name 2`, `name 3`, …, shortened to keep the number within `CLIP_NAME_MAX`.
 *  `taken` holds names in lower case. */
export function freeClipName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name.toLowerCase())) return name
  for (let k = 2; k <= taken.size + 2; k++) {
    const suffix = ` ${k}`
    const candidate = `${cutClipName(name, CLIP_NAME_MAX - suffix.length).trimEnd()}${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  throw new Error('no free clip name')
}

const SIDES: readonly JointSide[] = ['L', 'R', 'C']

/** Skips bad recipes and unknown fields. null = not a motions file */
export function parseMotionsFile(value: unknown): MotionsFile | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as { schema?: unknown; mapping?: unknown; recipes?: unknown; imported?: unknown }
  if (raw.schema !== MOTIONS_SCHEMA) return null
  const mapping: MotionMapping = { joints: {}, forward: null }
  const rawMapping = typeof raw.mapping === 'object' && raw.mapping !== null ? (raw.mapping as { joints?: unknown; forward?: unknown }) : null
  if (rawMapping !== null) {
    if (typeof rawMapping.joints === 'object' && rawMapping.joints !== null) {
      for (const [name, entry] of Object.entries(rawMapping.joints as Record<string, unknown>)) {
        if (typeof entry !== 'object' || entry === null) continue
        const { role, side } = entry as { role?: unknown; side?: unknown }
        if (typeof role === 'string' && (JOINT_ROLES as readonly string[]).includes(role) && typeof side === 'string' && (SIDES as readonly string[]).includes(side)) {
          mapping.joints[name] = { role: role as JointRole, side: side as JointSide }
        }
      }
    }
    if (isVec3(rawMapping.forward)) mapping.forward = rawMapping.forward
  }
  const recipes: MotionRecipe[] = []
  if (Array.isArray(raw.recipes)) {
    for (const entry of raw.recipes.slice(0, RECIPES_MAX)) {
      if (typeof entry !== 'object' || entry === null) continue
      const { id, name, template, params, stance, revision, createdAt } = entry as { id?: unknown; name?: unknown; template?: unknown; params?: unknown; stance?: unknown; revision?: unknown; createdAt?: unknown }
      if (typeof template !== 'string' || !(MOTION_TEMPLATE_IDS as readonly string[]).includes(template)) continue
      const templateId = template as MotionTemplateId
      recipes.push({
        id: typeof id === 'string' && id.length > 0 && id.length <= 64 ? id : newRecipeId(),
        name: cleanClipName(typeof name === 'string' ? name : '', suggestedClipName(templateId)),
        template: templateId,
        params: normaliseParams(templateId, typeof params === 'object' && params !== null ? (params as Partial<MotionParams>) : undefined),
        ...(typeof stance === 'string' && (MOTION_STANCES as readonly string[]).includes(stance) ? { stance: stance as MotionStance } : {}),
        // unknown revisions are kept as written, unreadable ones as INVALID_MOTION_REVISION
        ...(parsedRevision(revision) !== undefined ? { revision: parsedRevision(revision) } : {}),
        createdAt: typeof createdAt === 'string' ? createdAt : new Date(0).toISOString()
      })
    }
  }
  const imported: ImportedClip[] = []
  if (Array.isArray(raw.imported)) {
    for (const entry of (raw.imported as unknown[]).slice(0, IMPORTED_MAX)) {
      const clip = parseImportedClip(entry)
      if (clip !== null) imported.push(clip)
    }
  }
  // up to 0.1.37 two motions could have names that differ by case only
  const exact = new Set<string>()
  const taken = new Set<string>()
  for (const motion of [...imported, ...recipes]) {
    if (!exact.has(motion.name)) motion.name = freeClipName(motion.name, taken)
    exact.add(motion.name)
    taken.add(motion.name.toLowerCase())
  }
  return { schema: MOTIONS_SCHEMA, mapping, recipes, imported }
}

export function mappingOverrides(file: MotionsFile): MappingOverrides {
  return { joints: file.mapping.joints, forward: file.mapping.forward }
}

/** Recipes with an unknown or invalid revision. A bake or animated export of such a file fails. */
function unknownRevisionRecipes(file: Pick<MotionsFile, 'recipes'>): MotionRecipe[] {
  return file.recipes.filter((recipe) => !isKnownRevision(recipeRevision(recipe)))
}

export interface UnplayableRecipe {
  name: string
  revision: number | null
}

export function unplayableRecipes(file: Pick<MotionsFile, 'recipes'> | null): UnplayableRecipe[] {
  if (file === null) return []
  return unknownRevisionRecipes(file).map((recipe) => ({ name: recipe.name, revision: recipe.revision === INVALID_MOTION_REVISION ? null : recipeRevision(recipe) }))
}

/** Of several clips with one name an imported one wins, else the last recipe. */
export function clipsFromMotions(input: SkeletonInput, file: MotionsFile): { graph: RigGraph; clips: MotionClip[]; unknown: MotionRecipe[]; infeasible: InfeasibleRecipe[] } {
  const graph = mapSkeleton(input, mappingOverrides(file))
  const byName = new Map<string, MotionClip>()
  const unknown: MotionRecipe[] = []
  const infeasible: InfeasibleRecipe[] = []
  for (const recipe of file.recipes) {
    const revision = recipeRevision(recipe)
    if (!isKnownRevision(revision)) {
      unknown.push(recipe)
      byName.delete(recipe.name.toLowerCase())
      continue
    }
    try {
      byName.set(recipe.name.toLowerCase(), sampleClip(graph, recipe.template, recipe.params, recipe.name, recipeStance(recipe), revision))
    } catch (error) {
      // an imported clip of that name is left out too
      if (!(error instanceof MotionInfeasibleError)) throw error
      infeasible.push({ name: recipe.name, stride: error.stride, reason: error.reason, limit: error.limit })
      byName.delete(recipe.name.toLowerCase())
    }
  }
  const refused = new Set(infeasible.map((recipe) => recipe.name.toLowerCase()))
  for (const clip of file.imported ?? []) if (!refused.has(clip.name.toLowerCase())) byName.set(clip.name.toLowerCase(), importedToClip(graph, clip))
  return { graph, clips: [...byName.values()], unknown, infeasible }
}

/** `reach` = a foothold past the leg, `crouch` = the pelvis would drop into a lunge (walkFeasibility). */
export interface InfeasibleRecipe {
  name: string
  stride: number
  reason: WalkInfeasibility
  limit: number | null
}
