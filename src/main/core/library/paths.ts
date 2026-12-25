// DB paths are relative to the library root with forward slashes. All checks here are lexical.

import path from 'node:path'
import { sameOrInside } from '@main/pathInside'
import { invalid } from './errors'

export const OWNED_ENTRIES = ['assets', 'inputs', '.trash'] as const

const ASSET_FOLDER = /^ast_[0-9a-hjkmnp-tv-z]{20}$/
const STORED_PICTURE = /^img_[0-9a-hjkmnp-tv-z]{20}(\.[A-Za-z0-9.]{1,24})?$/

/** A library root can also hold the user's own files, e.g. the `Assets` folder of a Unity project. */
export function libraryEntryName(entry: (typeof OWNED_ENTRIES)[number], name: string): boolean {
  return entry === 'inputs' ? STORED_PICTURE.test(name) : ASSET_FOLDER.test(name)
}

export const MOVE_MARKER = '.modelwright-move-in-progress'

// Win32 device names, with any extension ("NUL.txt" is the null device)
const RESERVED_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i
// separators, ":" (drives, NTFS streams), wildcards and redirection
const FORBIDDEN_CHARS = /[\\/<>:"|?*]/

function bad(input: string, why: string): never {
  throw invalid(`Invalid path (${why}): ${input.slice(0, 200)}`, '路径无效', 'パスが無効です', { reason: why })
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true
  return false
}

export function isSafeSegment(segment: string): boolean {
  if (segment.length === 0 || segment === '.' || segment === '..') return false
  if (FORBIDDEN_CHARS.test(segment) || hasControlChar(segment)) return false
  // Win32 strips trailing dots and spaces
  if (segment.endsWith('.') || segment.endsWith(' ')) return false
  const stem = segment.split('.')[0] ?? ''
  return !RESERVED_DEVICE.test(stem.trimEnd())
}

/** Accepts both separators. An empty path or "." gives [], the base. */
export function splitRelative(relPath: string): string[] {
  if (typeof relPath !== 'string') throw invalid('Path must be a string', '路径无效', 'パスが無効です')
  if (relPath.includes('\0')) bad(relPath, 'nul byte')
  const unified = relPath.replace(/\\/g, '/')
  if (unified.startsWith('/')) bad(relPath, 'absolute')
  if (/^[A-Za-z]:/.test(unified)) bad(relPath, 'drive letter')
  const segments: string[] = []
  for (const segment of unified.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') bad(relPath, 'parent reference')
    if (!isSafeSegment(segment)) bad(relPath, 'illegal name')
    segments.push(segment)
  }
  return segments
}

export function resolveInside(base: string, relPath: string): string {
  const segments = splitRelative(relPath)
  const resolved = path.join(base, ...segments)
  if (!sameOrInside(base, resolved)) bad(relPath, 'escapes the folder')
  return resolved
}

/** Forward slashes, '' for `base`, null when outside. */
export function relativeInside(base: string, absPath: string): string | null {
  if (typeof absPath !== 'string' || absPath.length === 0 || absPath.includes('\0') || !path.isAbsolute(absPath)) return null
  const relative = path.relative(base, path.resolve(absPath))
  if (relative === '') return ''
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return null
  return relative.split(path.sep).join('/')
}

/** `rel` as stored in the database, not checked */
export function at(root: string, rel: string): string {
  return path.join(root, ...rel.split('/'))
}

export function extensionOf(fileName: string): string {
  const ext = path.posix.extname(fileName.replace(/\\/g, '/'))
  return ext.startsWith('.') ? ext.slice(1).toLowerCase() : ''
}

/** UTF-16 units. */
const FILE_STEM_MAX = 120
const FORBIDDEN_SHOWN = '\\ / : * ? " < > |'

/** Returns the trimmed stem. `details.reason`: empty | too_long | characters | trailing | reserved. */
export function safeFileStem(stem: string): string {
  const trimmed = stem.trim()
  if (trimmed.length === 0) throw invalid('The file name is empty', '文件名不能为空', 'ファイル名を入力してください', { reason: 'empty' })
  if (trimmed.length > FILE_STEM_MAX) {
    throw invalid(`The file name is too long (${FILE_STEM_MAX} characters at most)`, `文件名过长，最多 ${FILE_STEM_MAX} 个字符`, `ファイル名が長すぎます。${FILE_STEM_MAX} 文字以内にしてください。`, {
      reason: 'too_long',
      max: FILE_STEM_MAX
    })
  }
  const forbidden = [...new Set([...trimmed].filter((char) => FORBIDDEN_CHARS.test(char)))]
  if (forbidden.length > 0) {
    throw invalid(
      `The file name must not contain ${forbidden.join(' ')} (not allowed in a file name: ${FORBIDDEN_SHOWN})`,
      `文件名不能包含 ${forbidden.join(' ')}（不可使用的字符：${FORBIDDEN_SHOWN}）`,
      `ファイル名に ${forbidden.join(' ')} は使えません（使えない文字：${FORBIDDEN_SHOWN}）`,
      { reason: 'characters', characters: forbidden }
    )
  }
  if (hasControlChar(trimmed)) {
    throw invalid('The file name contains an invisible control character (a line break or a tab)', '文件名中包含不可见的控制字符（例如换行符或制表符）', 'ファイル名に目に見えない制御文字（改行やタブなど）が含まれています', {
      reason: 'characters',
      characters: []
    })
  }
  if (trimmed.endsWith('.')) throw invalid('A file name cannot end with a dot', '文件名不能以句点结尾', 'ファイル名の末尾にピリオドは使えません', { reason: 'trailing' })
  const device = (trimmed.split('.')[0] ?? '').trimEnd()
  if (RESERVED_DEVICE.test(device)) {
    throw invalid(
      `"${device}" is a name Windows keeps for a device (CON, PRN, AUX, NUL, COM1–COM9, LPT1–LPT9); choose another file name`,
      `「${device}」是 Windows 保留的设备名（CON、PRN、AUX、NUL、COM1–COM9、LPT1–LPT9），请更换文件名`,
      `「${device}」は Windows が予約しているデバイス名です（CON、PRN、AUX、NUL、COM1–COM9、LPT1–LPT9）。別のファイル名にしてください。`,
      { reason: 'reserved', name: device }
    )
  }
  return trimmed
}
