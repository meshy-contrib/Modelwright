// 从原文件更新已导入的动作: recomputes the tracks of imported clips from their attached files. Id, name, source, rate,
// length, loop flag and order stay. A clip without a certain source file is kept and reported.

import type { ImportedClip, ImportedTrack, MotionsFile } from '@shared/motion/recipe'
import { clipLoops } from '@shared/motion/clipWords'

export interface AttachedClipRef {
  /** Library-relative. */
  path: string
  label: string
  sha256: string | null
  clip: string | null
  failed?: boolean
}

/** "<label> · <clip>" */
export function importedSourceOf(label: string, clip: string): string {
  return `${label} · ${clip}`
}

/** Set by `settleRefreshItem`: `length` (another key count), `empty` (moves nothing), `unsupported`. */
export type RefreshStatus = 'match' | 'missing' | 'ambiguous' | 'duplicate' | 'length' | 'empty' | 'unreadable' | 'unsupported'

export interface RefreshPlanItem {
  index: number
  id: string
  name: string
  source: string
  status: RefreshStatus
  reason?: string
  ref: AttachedClipRef | null
  missing?: string[]
  fallbacks?: string[]
}

/** Matches by `source`. Several attachments count as one when their hashes are equal. */
export function planRefresh(imported: readonly ImportedClip[], refs: readonly AttachedClipRef[]): RefreshPlanItem[] {
  const count = (values: string[]): Map<string, number> => {
    const counts = new Map<string, number>()
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
    return counts
  }
  const ids = count(imported.map((clip) => clip.id))
  const names = count(imported.map((clip) => clip.name))
  const readable = refs.filter((ref) => ref.clip !== null)
  return imported.map((clip, index) => {
    const base = { index, id: clip.id, name: clip.name, source: clip.source }
    if ((ids.get(clip.id) ?? 0) > 1 || (names.get(clip.name) ?? 0) > 1) return { ...base, status: 'duplicate' as const, ref: null }
    if (clip.origin !== undefined) {
      const own = readable.filter((ref) => ref.path === clip.origin!.path && ref.clip === clip.origin!.clip)
      if (own.length === 1) {
        const ref = own[0]!
        if (clip.origin.sha256 !== null && ref.sha256 !== null && ref.sha256 !== clip.origin.sha256) return { ...base, status: 'missing' as const, ref: null }
        return { ...base, status: 'match' as const, ref }
      }
      if (refs.some((ref) => ref.path === clip.origin!.path && ref.failed === true)) return { ...base, status: 'unreadable' as const, ref: null }
      return { ...base, status: own.length === 0 ? ('missing' as const) : ('ambiguous' as const), ref: null }
    }
    // older clip without an origin: by source text, when one attachment matches
    const candidates = readable.filter((ref) => importedSourceOf(ref.label, ref.clip ?? '') === clip.source)
    const failedOfLabel = refs.some((ref) => ref.failed === true && clip.source.startsWith(importedSourceOf(ref.label, '')))
    if (failedOfLabel) return { ...base, status: 'unreadable' as const, ref: null }
    if (candidates.length === 0) return { ...base, status: 'missing' as const, ref: null }
    const hashes = new Set(candidates.map((ref) => ref.sha256 ?? `path:${ref.path}`))
    if (hashes.size > 1) return { ...base, status: 'ambiguous' as const, ref: null }
    return { ...base, status: 'match' as const, ref: candidates[0]! }
  })
}

/** Loop rule of older versions, a substring test. */
function legacyClipLoops(name: string): boolean {
  return !/jump|hop|leap|shoot|fire|slash|attack|stab|punch|kick|hit|hurt|death|die|fall|reload|wave|bow|throw|cast|roll|dodge|land/i.test(name)
}

export interface LoopFix {
  id: string
  name: string
  after: boolean
}

/** Clips whose loop flag comes from the old rule and differs from `clipLoops`. */
export function loopFixes(imported: readonly ImportedClip[]): LoopFix[] {
  const count = (key: (clip: ImportedClip) => string): Map<string, number> => {
    const counts = new Map<string, number>()
    for (const clip of imported) counts.set(key(clip), (counts.get(key(clip)) ?? 0) + 1)
    return counts
  }
  const ids = count((clip) => clip.id)
  const names = count((clip) => clip.name)
  return imported
    .filter((clip) => (ids.get(clip.id) ?? 0) === 1 && (names.get(clip.name) ?? 0) === 1)
    .filter((clip) => clip.loop === legacyClipLoops(clip.name) && clipLoops(clip.name) !== clip.loop)
    .map((clip) => ({ id: clip.id, name: clip.name, after: clipLoops(clip.name) }))
}

export function applyRefresh(file: MotionsFile, tracks: ReadonlyMap<string, ImportedTrack[]>, loops: ReadonlyMap<string, boolean> = new Map(), origins: ReadonlyMap<string, NonNullable<ImportedClip['origin']>> = new Map()): MotionsFile {
  const imported = (file.imported ?? []).map((clip) => {
    const nextTracks = tracks.get(clip.id)
    const nextLoop = loops.get(clip.id)
    const nextOrigin = nextTracks !== undefined && clip.origin === undefined ? origins.get(clip.id) : undefined
    if (nextTracks === undefined && nextLoop === undefined) return clip
    return { ...clip, ...(nextTracks !== undefined ? { tracks: nextTracks } : {}), ...(nextLoop !== undefined ? { loop: nextLoop } : {}), ...(nextOrigin !== undefined ? { origin: nextOrigin } : {}) }
  })
  return { ...file, imported }
}

export interface RefreshCandidate {
  keys: number
  unsupported: readonly string[]
}

/** `brought`: null = nothing moves, undefined = the file gave nothing. */
export function settleRefreshItem(clip: Pick<ImportedClip, 'keys'>, brought: RefreshCandidate | null | undefined): RefreshStatus {
  if (brought === undefined) return 'missing'
  if (brought === null) return 'empty'
  if (brought.unsupported.length > 0) return 'unsupported'
  if (brought.keys !== clip.keys) return 'length'
  return 'match'
}
