import type { LocalizedText } from '@shared/common'
import type { EditorVersion } from '@shared/domain/engine'
import type { RecommendedGltfastVersion } from './types'

// `t` = Tuanjie build, trailing `c1` = China build of Unity.
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)([abfpxt])(\d+)(c\d+)?$/

/** e.g. "2022.3.62f3", "2022.3.62f1c1", "2022.3.61t8", "6000.3.25f1". Null for anything else. */
export function parseEditorVersion(raw: string): EditorVersion | null {
  const text = raw.trim()
  const m = VERSION_RE.exec(text)
  if (m === null) return null
  const type = m[4] ?? 'f'
  const china = m[6] !== undefined
  return {
    raw: text,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    type,
    build: Number(m[5]),
    china,
    revision: null,
    tuanjieVersion: null,
    flavor: type === 't' ? 'tuanjie' : china ? 'unity-china' : 'unity'
  }
}

/**
 * m_EditorVersion: 2022.3.61t8
 * m_TuanjieEditorVersion: 1.6.7   (Tuanjie only)
 */
export function parseProjectVersionTxt(text: string): EditorVersion | null {
  const v = /^m_EditorVersion:\s*(\S+)/m.exec(text)
  if (v === null || v[1] === undefined) return null
  const parsed = parseEditorVersion(v[1])
  if (parsed === null) return null
  const rev = /^m_EditorVersionWithRevision:\s*\S+\s*\((\w+)\)/m.exec(text)
  if (rev !== null && rev[1] !== undefined) parsed.revision = rev[1]
  const tj = /^m_TuanjieEditorVersion:\s*(\S+)/m.exec(text)
  if (tj !== null && tj[1] !== undefined) {
    parsed.tuanjieVersion = tj[1]
    parsed.flavor = 'tuanjie'
  }
  return parsed
}

/** Unity 2022.3 and up. Tuanjie 1.x reports 2022.3.NtM. */
export function isSupportedEditor(v: EditorVersion): boolean {
  return v.major > 2022 || (v.major === 2022 && v.minor >= 3)
}

/** As of 2026-10: 6.20.0 needs Unity 6000.0, 6.15–6.18 need 2022.3.67f2, 6.14.1 needs 2021.3.46f1. */
export const recommendedGltfastVersion: RecommendedGltfastVersion = (editor) => {
  if (editor.major < 2021 || (editor.major === 2021 && (editor.minor < 3 || editor.patch < 46))) return null
  if (editor.major >= 6000) return '6.20.0'
  if (editor.major === 2022 && editor.minor === 3 && editor.patch >= 67 && editor.flavor !== 'tuanjie') return '6.18.0'
  return '6.14.1'
}

export const FALLBACK_GLTFAST_VERSION = '6.14.1'

export const GLTFAST_PACKAGE = 'com.unity.cloud.gltfast'

/** < 0, 0 or > 0. A pre-release sorts before its release, unparseable fields count as 0. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string): { nums: number[]; pre: string } => {
    const [core = '', ...rest] = v.trim().replace(/^v/i, '').split('-')
    return {
      nums: core.split('.').map((part) => {
        const n = Number.parseInt(part, 10)
        return Number.isFinite(n) ? n : 0
      }),
      pre: rest.join('-')
    }
  }
  const x = split(a)
  const y = split(b)
  const n = Math.max(x.nums.length, y.nums.length)
  for (let i = 0; i < n; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d !== 0) return d
  }
  if (x.pre === y.pre) return 0
  if (x.pre === '') return 1
  if (y.pre === '') return -1
  return x.pre < y.pre ? -1 : 1
}

// old skirt clean-up (plugins 0.1.5–0.1.28)

const CLOTH_CLEANUP_SINCE = '0.1.5'
/** 0.1.5–0.1.28 delete every `<slug>_Cloth*.mesh` and empty `SkirtRoot*` joint. */
const SAFE_CLOTH_CLEANUP_VERSION = '0.1.29'

const FACE_CLEANUP_SINCE = '0.1.7'
/**
 * 0.1.7–0.1.29 delete `<slug>_Face*.mesh` unless `face: "auto"` is asked for, 0.1.30 and 0.1.31 those held only by a
 * MeshFilter, MeshCollider or script field in the prefab.
 */
const SAFE_FACE_CLEANUP_VERSION = '0.1.32'

/** 0.1.29–0.1.31 delete a `_Cloth` copy held only by a MeshFilter, MeshCollider or script field in the prefab. */
const SAFE_CLOTH_COPY_CLEANUP_VERSION = '0.1.32'

/** `cloth`: skirt clean-up up to 0.1.28, `cloth_copy`: that of 0.1.29–0.1.31, `face`: up to 0.1.31. */
export type CleanupHazard = 'cloth' | 'cloth_copy' | 'face'

const HAZARDS: Record<CleanupHazard, { since: string; safe: string }> = {
  cloth: { since: CLOTH_CLEANUP_SINCE, safe: SAFE_CLOTH_CLEANUP_VERSION },
  cloth_copy: { since: SAFE_CLOTH_CLEANUP_VERSION, safe: SAFE_CLOTH_COPY_CLEANUP_VERSION },
  face: { since: FACE_CLEANUP_SINCE, safe: SAFE_FACE_CLEANUP_VERSION }
}

/** `<slug>_Face.mesh`, `<slug>_Face_2.mesh`, … (or `_Cloth`), case-insensitive. */
export function cleanupCopies(names: readonly string[], slug: string, kind: 'Face' | 'Cloth'): string[] {
  const prefix = `${slug}_${kind}`.toLowerCase()
  return names
    .filter((name) => {
      const lower = name.toLowerCase()
      if (!lower.startsWith(prefix) || !lower.endsWith('.mesh')) return false
      const middle = lower.slice(prefix.length, lower.length - '.mesh'.length)
      return middle === '' || /^_\d+$/.test(middle)
    })
    .sort()
}

export type OldCleanupState =
  | 'running_old'
  /** old plugin running, a safe one on disk */
  | 'reload_pending'
  | 'disk_old'
  /** safe plugin running, old files on disk */
  | 'mismatch'
  | 'unknown'

export interface OldCleanupRisk {
  /** Absent = `cloth`. */
  hazard?: CleanupHazard
  state: OldCleanupState
  running: string | null
  onDisk: string | null
}

const READABLE_VERSION = /^v?\d+\.\d+\.\d+(?:[-+].*)?$/i

function hasOldCleanup(version: string, hazard: CleanupHazard): boolean {
  return compareVersions(version, HAZARDS[hazard].since) >= 0 && compareVersions(version, HAZARDS[hazard].safe) < 0
}

/** Null = safe. Checks the running editor first, then the files its next recompile will load. */
export function oldCleanupRisk(running: string | null, disk: { installed: boolean; version: string | null }, hazard: CleanupHazard = 'cloth'): OldCleanupRisk | null {
  const tag = hazard === 'cloth' ? {} : { hazard }
  const diskReadable = disk.installed && disk.version !== null && READABLE_VERSION.test(disk.version.trim())
  const onDisk = diskReadable && disk.version !== null ? disk.version.trim() : null
  if (running !== null) {
    const live = running.trim()
    if (!READABLE_VERSION.test(live)) return { ...tag, state: 'unknown', running: live, onDisk }
    if (hasOldCleanup(live, hazard)) {
      const safeOnDisk = onDisk !== null && compareVersions(onDisk, HAZARDS[hazard].safe) >= 0
      return { ...tag, state: safeOnDisk ? 'reload_pending' : 'running_old', running: live, onDisk }
    }
    if (onDisk !== null && hasOldCleanup(onDisk, hazard)) return { ...tag, state: 'mismatch', running: live, onDisk }
    if (disk.installed && onDisk === null) return { ...tag, state: 'unknown', running: live, onDisk: null }
    return null
  }
  if (!disk.installed) return null
  if (onDisk === null) return { ...tag, state: 'unknown', running: null, onDisk: null }
  return hasOldCleanup(onDisk, hazard) ? { ...tag, state: 'disk_old', running: null, onDisk } : null
}

export function oldCleanupMessage(risk: OldCleanupRisk, copies: readonly string[] = []): LocalizedText {
  const named = copies.length === 0 ? '' : `（${copies.length === 1 ? copies[0]! : `${copies[0]!} 等 ${copies.length} 个`}）`
  const namedEn = copies.length === 0 ? '' : ` (${copies.length === 1 ? copies[0]! : `${copies[0]!} and ${copies.length - 1} more`})`
  const namedJa = copies.length === 0 ? '' : `（${copies.length === 1 ? copies[0]! : `${copies[0]!} ほか ${copies.length - 1} 件`}）`
  const running = risk.running ?? ''
  const onDisk = risk.onDisk ?? ''
  const part = risk.hazard === 'face' ? { zh: '面部', en: 'face', ja: '顔' } : { zh: '裙摆', en: 'skirt', ja: 'スカート' }
  const loss = {
    zh: `此时发送可能会删除之前生成的${part.zh}网格副本${named}，包括仍在使用的`,
    en: `Sending now may delete the ${part.en} mesh copies made earlier${namedEn}, even the ones still in use`,
    ja: `このまま送信すると、以前作成した${part.ja}メッシュのコピー${namedJa}が、使用中のものも含めて削除される場合があります`
  }
  switch (risk.state) {
    case 'reload_pending':
      return {
        zh: `Unity 仍在运行旧版模匠插件（${running}），${loss.zh}。请切回 Unity，重新编译完成后再发送。`,
        en: `Unity still runs the old Modelwright plugin (${running}). ${loss.en}. Switch to Unity, let it recompile, then send again.`,
        ja: `Unity はまだ古い Modelwright プラグイン（${running}）で動作しています。${loss.ja}。Unity に切り替えて再コンパイルが終わってから、もう一度送信してください。`
      }
    case 'running_old':
      return {
        zh: `Unity 正在运行旧版模匠插件（${running}），${loss.zh}。请在「引擎」页升级插件，切回 Unity 重新编译后再发送。`,
        en: `Unity runs an old Modelwright plugin (${running}). ${loss.en}. Upgrade the plugin on the Engine page, switch to Unity and let it recompile, then send again.`,
        ja: `Unity は古い Modelwright プラグイン（${running}）で動作しています。${loss.ja}。「エンジン」ページでプラグインを更新し、Unity に切り替えて再コンパイルが終わってから、もう一度送信してください。`
      }
    case 'disk_old':
    case 'mismatch':
      return {
        zh: `该项目中的模匠插件为旧版（${onDisk}），${loss.zh}。请在「引擎」页升级插件后再发送。`,
        en: `The Modelwright plugin in this project is an old one (${onDisk}). ${loss.en}. Upgrade the plugin on the Engine page, then send again.`,
        ja: `このプロジェクトの Modelwright プラグインは古いバージョン（${onDisk}）です。${loss.ja}。「エンジン」ページでプラグインを更新してから、もう一度送信してください。`
      }
    case 'unknown':
      return {
        zh: `无法读取该项目中模匠插件的版本，${loss.zh}。请在「引擎」页重新安装插件后再发送。`,
        en: `The version of the Modelwright plugin in this project could not be read. ${loss.en}. Reinstall the plugin on the Engine page, then send again.`,
        ja: `このプロジェクトの Modelwright プラグインのバージョンを読み取れませんでした。${loss.ja}。「エンジン」ページでプラグインを再インストールしてから、もう一度送信してください。`
      }
  }
}
