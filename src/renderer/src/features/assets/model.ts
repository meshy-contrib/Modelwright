// Toolbar filters as a library query, answered by main.

import type { BatchId, FolderId } from '@shared/common'
import type { AssetCategory, AssetQuery, AssetSort, Grade } from '@shared/domain/asset'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { Model3dProviderId } from '@shared/domain/provider'
import { MODEL3D_PROVIDER_IDS } from '@shared/domain/provider'
import { assetQuery } from '@/stores'

// vocabulary

/** Flags `AssetQuery` can filter on. */
export const FLAG_KEYS = ['textured', 'pbr', 'rigged', 'animated', 'lods', 'collider', 'quad', 'postprocessed'] as const
export type FlagKey = (typeof FLAG_KEYS)[number]

const GRADES = ['A', 'B', 'C', 'D'] as const satisfies readonly Grade[]
export type GradeFilter = Grade | 'none'
export const GRADE_FILTERS: readonly GradeFilter[] = [...GRADES, 'none']

export type SourceFilter = Model3dProviderId | 'import'
export const SOURCE_FILTERS: readonly SourceFilter[] = [...MODEL3D_PROVIDER_IDS, 'import']

export const CREATED_FILTERS = ['today', 'week', 'month'] as const
export type CreatedFilter = (typeof CREATED_FILTERS)[number]

export const TRIANGLE_LIMITS = [5_000, 20_000, 100_000] as const

export const VIEW_SORTS = [
  'created_desc',
  'created_asc',
  'updated_desc',
  'name_asc',
  'triangles_asc',
  'triangles_desc',
  'grade_asc',
  'grade_desc'
] as const satisfies readonly AssetSort[]
export type ViewSort = (typeof VIEW_SORTS)[number]

export type ViewMode = 'grid' | 'list'

export const CATEGORY_IDS: readonly AssetCategory[] = ASSET_CATEGORIES.map((category) => category.id)

// filters

/** `null` / empty = not filtered. */
export interface AssetFilters {
  text: string
  categories: AssetCategory[]
  /** true = has it, false = lacks it, null = either */
  flags: Record<FlagKey, boolean | null>
  grades: GradeFilter[]
  source: SourceFilter | null
  maxTriangles: number | null
  batchId: BatchId | null
  favourite: boolean
  /** true = sent to an engine at least once */
  delivered: boolean | null
  created: CreatedFilter | null
}

export const NO_FLAGS: Record<FlagKey, boolean | null> = {
  textured: null,
  pbr: null,
  rigged: null,
  animated: null,
  lods: null,
  collider: null,
  quad: null,
  postprocessed: null
}

export const NO_FILTERS: AssetFilters = {
  text: '',
  categories: [],
  flags: NO_FLAGS,
  grades: [],
  source: null,
  maxTriangles: null,
  batchId: null,
  favourite: false,
  delivered: null,
  created: null
}

export interface LibraryView {
  filters: AssetFilters
  sort: ViewSort
  trash: boolean
  /** `inbox` = assets without a folder, null = whole library */
  folder: FolderId | 'inbox' | null
}

export const MAX_PAGE_SIZE = 200

/** Epoch ms of a local midnight. "近 7 天" is seven calendar days including today. */
export function createdSince(filter: CreatedFilter, nowMs: number): number {
  const midnight = new Date(nowMs)
  midnight.setHours(0, 0, 0, 0)
  if (filter === 'today') return midnight.getTime()
  // around a daylight-saving change a day has 23 or 25 hours
  const start = new Date(midnight)
  start.setDate(start.getDate() - (filter === 'week' ? 6 : 29))
  start.setHours(0, 0, 0, 0)
  return start.getTime()
}

/** In the recycle bin only text search and sort apply. */
export function serverQuery(view: LibraryView, limit: number, nowMs: number): AssetQuery {
  const { filters, sort } = view
  const text = filters.text.trim()
  if (view.trash) return assetQuery({ text: text === '' ? null : text, trash: 'only', sort, limit })
  return assetQuery({
    text: text === '' ? null : text,
    categories: filters.categories.length > 0 ? filters.categories : null,
    textured: filters.flags.textured,
    pbr: filters.flags.pbr,
    rigged: filters.flags.rigged,
    animated: filters.flags.animated,
    lods: filters.flags.lods,
    collider: filters.flags.collider,
    quad: filters.flags.quad,
    postprocessed: filters.flags.postprocessed,
    grades: filters.grades.length > 0 ? filters.grades : null,
    favourite: filters.favourite ? true : null,
    maxTriangles: filters.maxTriangles,
    // local files are an origin in the query
    provider: filters.source !== null && filters.source !== 'import' ? filters.source : null,
    origins: filters.source === 'import' ? ['import'] : null,
    batchId: filters.batchId,
    folderId: view.folder,
    delivered: filters.delivered,
    createdAfter: filters.created !== null ? new Date(createdSince(filters.created, nowMs)).toISOString() : null,
    createdBefore: null,
    sort,
    limit
  })
}

// active-filter summary

/** Categories and favourites have their own chips. */
export type FilterToken =
  | { kind: 'text'; text: string }
  | { kind: 'flag'; flag: FlagKey; value: boolean }
  | { kind: 'grade'; grade: GradeFilter }
  | { kind: 'source'; source: SourceFilter }
  | { kind: 'triangles'; max: number }
  | { kind: 'batch'; batchId: BatchId }
  | { kind: 'delivered'; value: boolean }
  | { kind: 'created'; value: CreatedFilter }

export function filterTokens(filters: AssetFilters): FilterToken[] {
  const tokens: FilterToken[] = []
  const text = filters.text.trim()
  if (text !== '') tokens.push({ kind: 'text', text })
  for (const flag of FLAG_KEYS) {
    const value = filters.flags[flag]
    if (value !== null) tokens.push({ kind: 'flag', flag, value })
  }
  for (const grade of GRADE_FILTERS) if (filters.grades.includes(grade)) tokens.push({ kind: 'grade', grade })
  if (filters.source !== null) tokens.push({ kind: 'source', source: filters.source })
  if (filters.maxTriangles !== null) tokens.push({ kind: 'triangles', max: filters.maxTriangles })
  if (filters.batchId !== null) tokens.push({ kind: 'batch', batchId: filters.batchId })
  if (filters.delivered !== null) tokens.push({ kind: 'delivered', value: filters.delivered })
  if (filters.created !== null) tokens.push({ kind: 'created', value: filters.created })
  return tokens
}

export function tokenKey(token: FilterToken): string {
  switch (token.kind) {
    case 'text':
      return 'text'
    case 'flag':
      return `flag:${token.flag}`
    case 'grade':
      return `grade:${token.grade}`
    case 'source':
      return 'source'
    case 'triangles':
      return 'triangles'
    case 'batch':
      return 'batch'
    case 'delivered':
      return 'delivered'
    case 'created':
      return 'created'
  }
}

export function removeToken(filters: AssetFilters, token: FilterToken): AssetFilters {
  switch (token.kind) {
    case 'text':
      return { ...filters, text: '' }
    case 'flag':
      return { ...filters, flags: { ...filters.flags, [token.flag]: null } }
    case 'grade':
      return { ...filters, grades: filters.grades.filter((grade) => grade !== token.grade) }
    case 'source':
      return { ...filters, source: null }
    case 'triangles':
      return { ...filters, maxTriangles: null }
    case 'batch':
      return { ...filters, batchId: null }
    case 'delivered':
      return { ...filters, delivered: null }
    case 'created':
      return { ...filters, created: null }
  }
}

/** Without text, categories and favourites. */
export function panelFilterCount(filters: AssetFilters): number {
  return filterTokens(filters).filter((token) => token.kind !== 'text').length
}

export function isFiltered(filters: AssetFilters): boolean {
  return filters.categories.length > 0 || filters.favourite || filterTokens(filters).length > 0
}

export function toggleIn<T>(list: readonly T[], value: T, order: readonly T[]): T[] {
  const next = list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
  return order.filter((item) => next.includes(item))
}

// small helpers

const MODEL_EXTENSIONS = ['.glb', '.gltf', '.fbx', '.obj'] as const
export const MODEL_ACCEPT = MODEL_EXTENSIONS.join(',')

export function isModelFile(name: string): boolean {
  const lower = name.toLowerCase()
  return MODEL_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

export function nameFromFile(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName
  const stem = base.replace(/\.[^.]+$/, '').trim()
  return (stem === '' ? base : stem).slice(0, 120)
}

/** Same rule as `AssetPatch.slug`. */
export const SLUG_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,47}$/

export const TAG_MAX_LENGTH = 40
export const TAGS_MAX = 32
export const FOLDER_NAME_MAX = 60
export const NAME_MAX_LENGTH = 120
export const VERSION_LABEL_MAX_LENGTH = 80

/** Separators: commas (ASCII or full-width), semicolons, line breaks. */
export function parseTags(input: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of input.split(/[,，;；\n]+/u)) {
    const tag = raw.trim().replace(/^#/, '')
    const key = tag.toLowerCase()
    if (tag === '' || seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

export function mergeTags(existing: readonly string[], added: readonly string[]): string[] {
  const seen = new Set(existing.map((tag) => tag.toLowerCase()))
  const merged = [...existing]
  for (const tag of added) {
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(tag)
  }
  return merged
}
