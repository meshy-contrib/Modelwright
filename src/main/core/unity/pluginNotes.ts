// App wording (zh / en / ja) for the plugin's `AckNote`s: generated files it kept as they were.

import type { AckNote } from '@shared/bridge/protocol'
import type { DeliveryWarning } from '@shared/domain/engine'

function shown(assetPath: string, folder: string | null): string {
  const p = assetPath.replace(/\\/g, '/')
  if (folder === null || folder.length === 0) return p
  const prefix = folder.replace(/\\/g, '/').replace(/\/+$/, '') + '/'
  return p.toLowerCase().startsWith(prefix.toLowerCase()) && p.length > prefix.length ? p.slice(prefix.length) : p
}

function legacyMaterialKept(names: string[]): DeliveryWarning {
  const one = names.length === 1
  return {
    code: 'legacy_material_kept',
    zh: `${names.map((n) => `「${n}」`).join('、')}可能在 Unity 中修改过，本次未更新。如需使用新材质，请删除${one ? '该文件' : '这些文件'}后重新发送，或选择「作为新副本发送」。`,
    en: `${names.map((n) => `"${n}"`).join(', ')} may have been changed in Unity, so ${one ? 'it was' : 'they were'} not updated. To use the new material${one ? '' : 's'}, delete ${one ? 'the file' : 'these files'} and send again, or choose “Send as a new copy”.`,
    ja: `${names.map((n) => `「${n}」`).join('、')}は Unity で変更されている可能性があるため、今回は更新していません。新しいマテリアルを使うには、${one ? 'このファイル' : 'これらのファイル'}を削除して再送信するか、「新しいコピーとして送信」を選んでください。`
  }
}

function legacyControllerKept(names: string[]): DeliveryWarning {
  const one = names.length === 1
  return {
    code: 'legacy_controller_kept',
    zh: `${names.map((n) => `「${n}」`).join('、')}可能在 Unity 中修改过，本次的动作片段未加入${one ? '该控制器' : '这些控制器'}。如需使用新控制器，请删除${one ? '该文件' : '这些文件'}后重新发送，或选择「作为新副本发送」。`,
    en: `${names.map((n) => `"${n}"`).join(', ')} may have been changed in Unity, so the new clips were not added to ${one ? 'it' : 'them'}. To use the new controller, delete ${one ? 'the file' : 'these files'} and send again, or choose “Send as a new copy”.`,
    ja: `${names.map((n) => `「${n}」`).join('、')}は Unity で変更されている可能性があるため、今回のアニメーションクリップは${one ? 'このアニメーターコントローラー' : 'これらのアニメーターコントローラー'}に追加していません。新しいコントローラーを使うには、${one ? 'このファイル' : 'これらのファイル'}を削除して再送信するか、「新しいコピーとして送信」を選んでください。`
  }
}

const WORDING: Record<string, (names: string[]) => DeliveryWarning> = {
  legacy_material_kept: legacyMaterialKept,
  legacy_controller_kept: legacyControllerKept
}

const wordOf = (code: string): ((names: string[]) => DeliveryWarning) | undefined => (Object.hasOwn(WORDING, code) ? WORDING[code] : undefined)

export function pluginNoteWarnings(notes: readonly AckNote[] | undefined, folder: string | null): DeliveryWarning[] {
  const byCode = new Map<string, string[]>()
  for (const note of notes ?? []) {
    if (wordOf(note.code) === undefined) continue
    const names = byCode.get(note.code) ?? []
    for (const p of note.paths) {
      const name = shown(p, folder)
      if (name.length > 0 && !names.includes(name)) names.push(name)
    }
    byCode.set(note.code, names)
  }
  const out: DeliveryWarning[] = []
  for (const [code, names] of byCode) {
    const word = wordOf(code)
    if (word !== undefined && names.length > 0) out.push(word(names))
  }
  return out
}

/** Drops the sentences `pluginNoteWarnings` words. Unknown codes keep the plugin's own. */
export function withoutWordedNotes(warnings: readonly string[], notes: readonly AckNote[] | undefined): string[] {
  const worded = new Set<string>()
  for (const note of notes ?? []) if (wordOf(note.code) !== undefined && note.paths.length > 0 && note.text.length > 0) worded.add(note.text.trim())
  return worded.size === 0 ? [...warnings] : warnings.filter((w) => !worded.has(w.trim()))
}
