import { clamp, toSlug } from '@shared/common'
import type { AssetTypeId, PlatformId, ResolvedPreset, StyleId } from '@shared/domain/preset'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { DirectorRequest, DirectorResult } from '@shared/domain/prompt'
import type { IntRange, Model3dProviderId, Topology } from '@shared/domain/provider'
import { PROMPT_TEMPLATES, stylePromptTemplate } from '@shared/data/prompts'
import type { ProviderRegistry } from '../../services'
import { glbKeepingTopology } from '../presets/mapper'
import type { PresetService } from '../presets/types'
import { mergeNegatives } from './expand'

export interface DirectorEnv {
  presets: Pick<PresetService, 'resolve' | 'tables'>
  providers: Pick<ProviderRegistry, 'catalog'>
  defaultStyle(): StyleId
}

/** fits every supported 3D provider */
const GENERIC_PROMPT_MAX = 600
/** limit of the tightest provider */
const GENERIC_NEGATIVE_MAX = 255
const FACE_BOUNDS: IntRange = { min: 48, max: 2_000_000 }

export interface ProviderLimits {
  promptMax: number
  /** null = no negative prompt */
  negativeMax: number | null
  /** Triangles. */
  faces(lowPoly: boolean): IntRange | null
}

export function limitsFor(provider: Model3dProviderId | null, env: DirectorEnv): ProviderLimits {
  if (provider === null) return { promptMax: GENERIC_PROMPT_MAX, negativeMax: GENERIC_NEGATIVE_MAX, faces: () => null }
  const catalog = env.providers.catalog(provider)
  return {
    promptMax: catalog.prompt.maxChars,
    negativeMax: catalog.prompt.negativeMaxChars,
    faces(lowPoly) {
      const model =
        (lowPoly ? catalog.models.find((m) => m.family === 'low_poly') : undefined) ?? catalog.models.find((m) => m.default) ?? catalog.models[0]
      if (!model) return null
      return (lowPoly ? model.facesLowPoly : null) ?? model.faces
    }
  }
}

/** Cuts at the last comma or space before the limit. */
export function truncatePrompt(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const head = flat.slice(0, max)
  const cut = Math.max(head.lastIndexOf(','), head.lastIndexOf(' '))
  return (cut > max * 0.5 ? head.slice(0, cut) : head).replace(/[\s,;:.]+$/, '')
}

export function clampFaces(value: number, fallback: number, range: IntRange | null): number {
  const base = Number.isFinite(value) && value > 0 ? value : fallback
  const bounds = range ?? FACE_BOUNDS
  return Math.round(clamp(base, bounds.min, bounds.max))
}

export function model3dNegative(limits: ProviderLimits, extra: string | null): string {
  if (limits.negativeMax === null) return ''
  return truncatePrompt(mergeNegatives(extra, PROMPT_TEMPLATES.negative3dEn), limits.negativeMax)
}

// prompt fragments

const FILLER_WORDS: ReadonlySet<string> = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'with', 'and', 'for', 'to', 'style', 'art'])
/** "game prop" and "game asset" count as the same clause */
const ASSET_NOUNS: ReadonlySet<string> = new Set(['asset', 'prop', 'model', 'object', 'item', 'piece'])

/** Lower case, hyphens split, plural "s" dropped, asset nouns as one word. */
function contentWords(text: string): string[] {
  const words: string[] = []
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length === 0 || FILLER_WORDS.has(raw)) continue
    const word = raw.length > 3 && raw.endsWith('s') && !raw.endsWith('ss') ? raw.slice(0, -1) : raw
    words.push(ASSET_NOUNS.has(word) ? 'asset' : word)
  }
  return words
}

function clausesOf(fragment: string): string[] {
  return fragment
    .split(/[,，;；]/)
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0)
}

/** Every word of the clause is in `text`; for three or more words, all but one. */
export function saysAlready(text: string, clause: string): boolean {
  const wanted = [...new Set(contentWords(clause))]
  if (wanted.length === 0) return true
  const present = new Set(contentWords(text))
  const found = wanted.filter((word) => present.has(word)).length
  return found >= wanted.length - (wanted.length >= 3 ? 1 : 0)
}

export function missingClauses(text: string, fragment: string): string[] {
  return clausesOf(fragment).filter((clause) => !saysAlready(text, clause))
}

/** Appends the missing style clauses. Truncation cuts the body and keeps the style. */
export function styledPrompt(prompt: string, style: StyleId, max: number): string {
  const suffix = stylePromptTemplate(style).model3dSuffixEn
  const text = prompt.replace(/\s+/g, ' ').trim().replace(/[\s,.;]+$/, '')
  if (text.length === 0) return truncatePrompt(suffix, max)
  const lead = clausesOf(suffix)[0]
  if (lead !== undefined && saysAlready(text, lead)) return truncatePrompt(text, max)
  const missing = missingClauses(text, suffix).join(', ')
  if (missing.length === 0) return truncatePrompt(text, max)
  const room = max - missing.length - 2
  return room > 0 ? `${truncatePrompt(text, room)}, ${missing}` : truncatePrompt(text, max)
}

export function resolveFor(env: DirectorEnv, assetType: AssetTypeId, platform: PlatformId, style: StyleId): ResolvedPreset {
  return env.presets.resolve({ assetType, platform, style, overrides: NO_PRESET_OVERRIDES })
}

/** The topology the preset mapping would use: rigged quads become triangles where they come as FBX. */
export function topologyFor(request: DirectorRequest, env: DirectorEnv, resolved: ResolvedPreset, topology: Topology, autoRig: boolean): Topology {
  if (request.provider === null) return topology
  const wanted = { ...resolved, topology, rig: { ...resolved.rig, apply: autoRig } }
  return glbKeepingTopology(wanted, false, env.providers.catalog(request.provider)).resolved.topology
}

export function assetTypeLabels(env: DirectorEnv, assetType: AssetTypeId): { zh: string; en: string } {
  const row = env.presets.tables().assetTypes.find((a) => a.id === assetType)
  return row ? { zh: row.zh, en: row.en } : { zh: assetType, en: assetType }
}

export function matchSizeSubtype(env: DirectorEnv, assetType: AssetTypeId, ...names: string[]): { subtype: string; meters: number } | null {
  const subtypes = env.presets.tables().scale[assetType]?.subtypes
  if (!subtypes) return null
  const haystack = ` ${names.join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  // longest first: "big tree" before "tree"
  const byLength = Object.entries(subtypes).sort(([a], [b]) => b.length - a.length)
  for (const [key, meters] of byLength) {
    const words = key.replace(/_/g, ' ')
    if (['', 's', 'es'].some((plural) => haystack.includes(` ${words}${plural} `))) return { subtype: key, meters }
  }
  return null
}

const TURNAROUND_TYPES: ReadonlySet<AssetTypeId> = new Set(['character_humanoid', 'creature_quadruped', 'vehicle'])

export function wantsTurnaround(assetType: AssetTypeId): boolean {
  return TURNAROUND_TYPES.has(assetType)
}

export function pipelineFor(request: DirectorRequest, suggested: DirectorResult['params']['pipeline']): DirectorResult['params']['pipeline'] {
  if (request.imageIds.length >= 2) return 'multiview_to_3d'
  if (request.imageIds.length === 1) return 'image_to_3d'
  return suggested
}

export function slugFor(candidates: readonly string[], fallback: string): string {
  for (const candidate of candidates) {
    const slug = toSlug(candidate, '')
    // `toSlug` prefixes "A" when there is no leading letter: one letter means no ASCII name
    if (slug.length > 1) return slug
  }
  return toSlug(fallback)
}
