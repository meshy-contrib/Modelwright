import type { AssetFile } from '@shared/domain/asset'
import { CLIP_NAME_MAX, IMPORTED_MAX, cleanClipName, cutClipName, sameClipName } from '@shared/motion/recipe'
import type { ImportedClip } from '@shared/motion/recipe'
import { clipLoops } from '@shared/motion/clipWords'

/** Generic clip names. Mixamo exports every clip as "mixamo.com". */
const ANONYMOUS_CLIP = /^(mixamo\.com|take ?\d*|armature\|?(action|take ?\d*)?|animation|clip|default)$/i

const OWN_NAME_KEPT = 20

/** Name of an attached file as the user picked it. */
export function fileLabel(file: Pick<AssetFile, 'label' | 'path'>): string {
  return file.label ?? file.path.slice(file.path.lastIndexOf('/') + 1)
}

/** File stem, plus the clip's own name when the file has several. The stem is cut first to fit `CLIP_NAME_MAX`. */
export function importedClipName(fileLabel: string, clipName: string, clipsInFile: number): string {
  const stem = fileLabel.replace(/\.(fbx|glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim()
  const own = clipName.trim()
  if (own.length === 0 || ANONYMOUS_CLIP.test(own) || clipsInFile === 1) return cleanClipName(stem, own || 'clip')
  const whole = cleanClipName(`${stem} ${own}`, own)
  const ownClean = cleanClipName(own, own)
  if (whole.endsWith(ownClean) || ownClean.length >= CLIP_NAME_MAX) return whole
  const kept = cutClipName(ownClean, OWN_NAME_KEPT)
  const head = cutClipName(cleanClipName(stem, ''), CLIP_NAME_MAX - kept.length - 1).trimEnd()
  return head.length === 0 ? kept : `${head} ${kept}`
}

/** `explicitLoop` is set by GLBs this app exported, else the final name decides. */
export function importLoop(explicitLoop: boolean | null, finalName: string): boolean {
  return explicitLoop ?? clipLoops(finalName)
}

/** Picked files whose content is already attached to the version: `files` names the earlier file, `copies` can go. */
export function withoutCopies<T extends { sha256: string | null }>(attached: readonly T[], added: readonly T[]): { files: T[]; copies: T[] } {
  const files: T[] = []
  const copies: T[] = []
  for (const entry of added) {
    const same = [...attached, ...files].find((other) => other.sha256 !== null && other.sha256 === entry.sha256)
    if (same !== undefined) copies.push(entry)
    if (!files.includes(same ?? entry)) files.push(same ?? entry)
  }
  return { files, copies }
}

export type ImportMode = 'picked' | 'attached'

export interface ImportMerge {
  replaced: ImportedClip[]
  imported: ImportedClip[]
  over: number
}

/** A picked file replaces by name, an attachment by id. */
export function mergeImported(existing: readonly ImportedClip[], incoming: readonly ImportedClip[], mode: ImportMode): ImportMerge {
  const ids = new Set(incoming.map((clip) => clip.id))
  const replacedBy = (clip: ImportedClip): boolean => ids.has(clip.id) || (mode === 'picked' && incoming.some((other) => sameClipName(other.name, clip.name)))
  const replaced = existing.filter(replacedBy)
  const imported = [...existing.filter((clip) => !replacedBy(clip)), ...incoming]
  return { replaced, imported, over: Math.max(0, imported.length - IMPORTED_MAX) }
}

export interface CapacityChoice {
  dropped: ReadonlySet<string>
  chosen: ReadonlySet<string>
}

export function mergeChosen(existing: readonly ImportedClip[], incoming: readonly ImportedClip[], mode: ImportMode, choice: CapacityChoice): ImportMerge {
  return mergeImported(
    existing.filter((clip) => !choice.dropped.has(clip.id)),
    incoming.filter((clip) => choice.chosen.has(clip.id)),
    mode
  )
}
