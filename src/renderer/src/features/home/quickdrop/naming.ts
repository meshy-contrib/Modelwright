import { ASSET_PROFILES } from '@shared/data/presets'
import type { PresetSelection } from '@shared/domain/preset'
import type { AvailableSlug } from '@shared/ipc/contract'
import { describeSlug } from '@shared/naming'
import type { SlugSuggestion } from '@shared/naming'

/** "robot-concept.final.png" -> "robot-concept.final". */
export function baseName(fileName: string): string {
  const cut = fileName.lastIndexOf('.')
  return (cut > 0 ? fileName.slice(0, cut) : fileName).trim().slice(0, 60)
}

export interface DropNaming {
  id?: string
  name: string
  fileName: string | null
  selection: Pick<PresetSelection, 'assetType'>
}

/** Engine name before numbering: strip name (木桶 -> MuTong), else file name, else asset type. */
export function wishOfDrop(item: DropNaming): SlugSuggestion {
  return describeSlug({
    name: item.name,
    prompt: item.fileName !== null ? baseName(item.fileName) : null,
    typeLabelEn: ASSET_PROFILES.find((profile) => profile.id === item.selection.assetType)?.en ?? null
  })
}

const promised = new Map<string, { wish: string; answer: AvailableSlug }>()

export function promiseDropSlug(id: string, wish: string, answer: AvailableSlug | null): void {
  if (answer === null) promised.delete(id)
  else promised.set(id, { wish, answer })
}

export interface DropSlug extends SlugSuggestion {
  wish: string
  /** Who holds the wished name, null = free. */
  heldBy: 'asset' | 'job' | null
}

export function answeredSlug(wish: SlugSuggestion, answer: AvailableSlug | null): DropSlug {
  return {
    ...wish,
    slug: answer?.slug ?? wish.slug,
    wish: wish.slug,
    heldBy: answer !== null && (answer.heldBy === 'asset' || answer.heldBy === 'job') ? answer.heldBy : null
  }
}

function describeDropSlug(item: DropNaming): DropSlug {
  const wish = wishOfDrop(item)
  const known = item.id === undefined ? undefined : promised.get(item.id)
  // the answer is stale after a rename
  return answeredSlug(wish, known !== undefined && known.wish === wish.slug ? known.answer : null)
}

/** Engine name of a drop, numbered when taken (a second 木桶.png is MuTong01). */
export function slugOfDrop(item: DropNaming): SlugSuggestion {
  const { slug, pinyin } = describeDropSlug(item)
  return { slug, pinyin }
}
