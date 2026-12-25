// Presets, rules and preview of naming conventions. The preview follows core/unity/service.ts (folder and model name),
// workers/mesh/unity-pack.ts (textures) and core/preflight/run.ts (longest path, with Unity's `.meta`).

import { DEFAULT_IMPORT_ROOT, SIDECAR_SUFFIX } from '@shared/bridge/sidecar'
import { NAMING_PART_PATTERN } from '@shared/domain/settings'
import type { NamingConvention, NamingTextureRole } from '@shared/domain/settings'
import { asciiSegment } from '@shared/naming'

export type NamingPreset = NamingConvention['preset']
export const NAMING_PRESETS: readonly NamingPreset[] = ['modelwright-default', 'unity-style-guide', 'custom']

export const TEXTURE_ROLES: readonly NamingTextureRole[] = ['baseColor', 'normal', 'mask', 'emission']
/** Write order of unity-pack.ts; the later of two equal names gets a number. */
const TEXTURE_WRITE_ORDER: readonly NamingTextureRole[] = ['baseColor', 'normal', 'emission', 'mask']

export type PresetValues = Pick<NamingConvention, 'staticMeshPrefix' | 'skeletalMeshPrefix' | 'texturePrefix' | 'textureSuffixes' | 'folderPattern'>

export function presetValuesOf(naming: NamingConvention): PresetValues {
  return {
    staticMeshPrefix: naming.staticMeshPrefix,
    skeletalMeshPrefix: naming.skeletalMeshPrefix,
    texturePrefix: naming.texturePrefix,
    textureSuffixes: { ...naming.textureSuffixes },
    folderPattern: naming.folderPattern
  }
}

/** `unity-style-guide`: SM_ / SK_ / T_ prefixes, _BC / _N / _M / _E suffixes. */
export const PRESET_VALUES: Record<Exclude<NamingPreset, 'custom'>, PresetValues> = {
  'modelwright-default': {
    staticMeshPrefix: '',
    skeletalMeshPrefix: '',
    texturePrefix: '',
    textureSuffixes: { baseColor: '_BaseColor', normal: '_Normal', mask: '_Mask', emission: '_Emission' },
    folderPattern: '{Slug}_{id6}'
  },
  'unity-style-guide': {
    staticMeshPrefix: 'SM_',
    skeletalMeshPrefix: 'SK_',
    texturePrefix: 'T_',
    textureSuffixes: { baseColor: '_BC', normal: '_N', mask: '_M', emission: '_E' },
    folderPattern: '{Slug}_{id6}'
  }
}

export function forbiddenPartChars(value: string): string[] {
  return [...new Set([...value].filter((ch) => !NAMING_PART_PATTERN.test(ch)))]
}

const FOLDER_PLACEHOLDER = /\{([^{}]*)\}/g
const KNOWN_PLACEHOLDERS = ['Slug', 'id6', 'Category', 'Folder']

export function unknownPlaceholders(pattern: string): string[] {
  return [...new Set([...pattern.matchAll(FOLDER_PLACEHOLDER)].map((match) => match[1] ?? '').filter((name) => !KNOWN_PLACEHOLDERS.includes(name)))].map((name) => `{${name}}`)
}

export function forbiddenFolderChars(pattern: string): string[] {
  const literal = pattern.replace(FOLDER_PLACEHOLDER, '')
  return [...new Set([...literal].filter((ch) => !/[A-Za-z0-9_\-/]/.test(ch)))]
}

/** "/{Slug}", "{Category}//{Slug}" or "{Slug}/": main fills an empty level with the asset's name. */
export function hasEmptyFolderLevel(pattern: string): boolean {
  return pattern.split('/').some((segment) => segment.trim() === '')
}

/** Groups of roles with the same suffix, compared without case, in write order. */
export function suffixClashes(suffixes: Record<NamingTextureRole, string>): NamingTextureRole[][] {
  const groups = new Map<string, NamingTextureRole[]>()
  for (const role of TEXTURE_WRITE_ORDER) {
    const key = suffixes[role].toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), role])
  }
  return [...groups.values()].filter((roles) => roles.length > 1)
}

export interface PreviewFile {
  kind: 'model' | NamingTextureRole | 'sidecar' | 'prefab'
  name: string
  renamed?: boolean
}

export interface NamingPreview {
  /** `Assets/Modelwright` unless the project overrides it. */
  root: string
  folder: string
  files: PreviewFile[]
  riggedModel: string
  /** Longest project-relative path, with the `.meta` Unity adds. */
  longest: string
}

export interface PreviewSample {
  slug: string
  /** Last six characters of the asset id. */
  id6: string
  category: string
  /** '' = not in a folder, the level is dropped. */
  folder: string
}

export function previewNaming(naming: NamingConvention, sample: PreviewSample): NamingPreview {
  const category = sample.category
    .split('/')
    .map((segment) => asciiSegment(segment, 'Assets'))
    .join('/')
  const pattern = naming.folderPattern.trim().length > 0 ? naming.folderPattern : '{Slug}_{id6}'
  const folder = pattern
    .replace(/\{Slug\}/g, sample.slug)
    .replace(/\{id6\}/g, sample.id6)
    .replace(/\{Category\}/g, category)
    .replace(/\{Folder\}/g, sample.folder)
    .split('/')
    .filter((segment, _index, all) => segment.length > 0 || all.length === 1)
    .map((segment) => asciiSegment(segment, sample.slug))
    .join('/')
  const model = `${asciiSegment(naming.staticMeshPrefix, '')}${sample.slug}.glb`
  const riggedModel = `${asciiSegment(naming.skeletalMeshPrefix, '')}${sample.slug}.fbx`
  // same rule as `claim` in unity-pack.ts: the later file gets a number
  const taken = new Set<string>()
  const textures = new Map<NamingTextureRole, PreviewFile>()
  for (const role of TEXTURE_WRITE_ORDER) {
    const stem = `${naming.texturePrefix}${sample.slug}${naming.textureSuffixes[role]}`
    let name = `${stem}.png`
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}_${n}.png`
    taken.add(name.toLowerCase())
    textures.set(role, name === `${stem}.png` ? { kind: role, name } : { kind: role, name, renamed: true })
  }
  const written: PreviewFile[] = [
    { kind: 'model', name: model },
    ...TEXTURE_ROLES.flatMap((role) => textures.get(role) ?? []),
    { kind: 'sidecar', name: `${sample.slug}${SIDECAR_SUFFIX}` }
  ]
  // built by the plugin (ImportPipeline.cs), the convention does not apply
  const files: PreviewFile[] = [...written, { kind: 'prefab', name: `${sample.slug}.prefab` }]
  const longestFile = [...written.map((file) => file.name), riggedModel].reduce((a, b) => (b.length > a.length ? b : a), '')
  return { root: DEFAULT_IMPORT_ROOT, folder, files, riggedModel, longest: `${DEFAULT_IMPORT_ROOT}/${folder}/${longestFile}.meta` }
}
