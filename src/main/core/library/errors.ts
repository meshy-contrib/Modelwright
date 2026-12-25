import { AppFailure, appError, errnoCode } from '@shared/common'
import type { JsonValue } from '@shared/common'

export function invalid(message: string, messageZh: string, messageJa: string, details?: JsonValue): AppFailure {
  return new AppFailure(appError('validation', message, { messageZh, messageJa, ...(details === undefined ? {} : { details }) }))
}

export function refused(text: { en: string; zh: string; ja: string }, details?: JsonValue): AppFailure {
  return new AppFailure(appError('validation', text.en, { messageZh: text.zh, messageJa: text.ja, ...(details === undefined ? {} : { details }) }))
}

export function notFound(message: string, messageZh: string, messageJa: string, details?: JsonValue): AppFailure {
  return new AppFailure(appError('not_found', message, { messageZh, messageJa, ...(details === undefined ? {} : { details }) }))
}

export function versionNotFound(): AppFailure {
  return notFound('This version does not exist or was deleted', '该版本不存在或已被删除', 'このバージョンは存在しないか、削除されています')
}

/** `retryable`: the same call succeeds after the move. */
export function relocating(): AppFailure {
  return new AppFailure(
    appError('validation', 'The library is being moved; try again when it has finished', {
      messageZh: '资产库正在移动，请稍后再试',
      messageJa: 'ライブラリを移動しています。しばらくしてからもう一度お試しください。',
      retryable: true,
      details: { reason: 'relocating' }
    })
  )
}

export function settingsUnread(): AppFailure {
  return new AppFailure(
    appError('validation', 'The settings file cannot be read yet, so the asset library cannot be written to. Try again in a moment.', {
      messageZh: '设置文件暂时无法读取，资产库暂不能写入，请稍后重试',
      messageJa: '設定ファイルをまだ読み取れないため、ライブラリに書き込めません。しばらくしてから再試行してください。',
      retryable: true,
      details: { reason: 'settings_unread' }
    })
  )
}

const FS_MESSAGES: Record<string, { en: string; zh: string; ja: string; retryable: boolean }> = {
  ENOSPC: { en: 'The disk is full', ja: 'ディスクの空き容量が足りません', zh: '磁盘空间不足', retryable: false },
  EACCES: { en: 'Access to the file or folder was denied', ja: 'このファイルまたはフォルダーへのアクセス権がありません', zh: '没有访问该文件或文件夹的权限', retryable: false },
  EPERM: { en: 'The file is in use or protected', ja: 'ファイルが使用中か保護されているため、操作できません', zh: '文件正被占用或受保护，无法操作', retryable: true },
  EBUSY: { en: 'The file is in use by another program', ja: 'ファイルがほかのプログラムで使用中です', zh: '文件正被其他程序占用', retryable: true },
  ENOENT: { en: 'The file or folder does not exist', ja: 'ファイルまたはフォルダーが存在しません', zh: '文件或文件夹不存在', retryable: false },
  ENOTDIR: { en: 'A part of the path is not a folder', ja: 'パスの途中にフォルダーではないものがあります', zh: '路径中的某一级不是文件夹', retryable: false },
  EISDIR: { en: 'A folder with the same name is already there', ja: '保存先に同名のフォルダーがすでにあります', zh: '目标位置已有同名文件夹', retryable: false },
  EEXIST: { en: 'The file already exists', ja: '保存先のファイルがすでに存在します', zh: '目标文件已存在', retryable: false },
  ENOTEMPTY: { en: 'The folder is not empty', ja: 'フォルダーが空ではありません', zh: '文件夹不为空', retryable: false },
  EMFILE: { en: 'Too many open files. Try again in a moment', ja: '同時に開いているファイルが多すぎます。しばらくしてから再試行してください', zh: '同时打开的文件过多，请稍后重试', retryable: true },
  EROFS: { en: 'The disk is read-only', ja: 'ディスクが読み取り専用です', zh: '磁盘为只读状态', retryable: false },
  ENAMETOOLONG: { en: 'The path is too long', ja: 'パスが長すぎます', zh: '路径过长', retryable: false }
}

/** Drive not plugged in, or network share not answering (Windows reports UNKNOWN after a time-out). */
const UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  'ENOENT',
  'UNKNOWN',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ENOTCONN',
  'ENXIO',
  'ENODEV',
  'EIO'
])

/** `mkdir` answers EEXIST when a file has the folder's name. */
const FOLDER_MESSAGES: Record<string, { en: string; zh: string; ja: string }> = {
  EEXIST: { en: 'a file with the same name is already there', ja: 'この場所に同名のファイルがあります', zh: '该位置已有同名文件' }
}

/** For folders the user chose. A recursive `mkdir` reports ENOENT only when the root of the path is missing. */
export function folderFailure(thrown: unknown, folder: string, what: { en: string; zh: string; ja: string }): unknown {
  if (thrown instanceof AppFailure) return thrown
  if (thrown instanceof Error && thrown.name === 'AbortError') return thrown
  const code = errnoCode(thrown)
  if (code === null) return thrown
  if (UNREACHABLE_CODES.has(code)) {
    return new AppFailure(
      appError('io', `The ${what.en} cannot be reached: ${folder}. Check that the drive or network location is connected, then try again.`, {
        messageZh: `无法访问${what.zh}：${folder}。请确认磁盘或网络位置已连接，然后重试。`,
        messageJa: `${what.ja}にアクセスできません：${folder}。ドライブまたはネットワークの接続を確認して、もう一度お試しください。`,
        retryable: true,
        details: { code, path: folder, reason: 'unreachable' }
      }),
      { cause: thrown }
    )
  }
  const known = FS_MESSAGES[code]
  const reason = FOLDER_MESSAGES[code] ?? known
  return new AppFailure(
    appError('io', `The ${what.en} cannot be used (${reason ? reason.en : code}): ${folder}`, {
      messageZh: `${what.zh}不可用（${reason ? reason.zh : code}）：${folder}`,
      messageJa: `${what.ja}を使用できません（${reason ? reason.ja : code}）：${folder}`,
      retryable: known ? known.retryable : false,
      details: { code, path: folder }
    }),
    { cause: thrown }
  )
}

/** errno errors become kind `io`; AppFailures, AbortErrors, Node's own ERR_ codes and anything else pass through. */
export function ioFailure(thrown: unknown, what: string): unknown {
  if (thrown instanceof AppFailure) return thrown
  if (thrown instanceof Error && thrown.name === 'AbortError') return thrown
  const code = errnoCode(thrown)
  if (code === null || code.startsWith('ERR_')) return thrown
  const known = FS_MESSAGES[code]
  return new AppFailure(
    appError('io', `${what}: ${known ? known.en : code}`, {
      messageZh: known ? known.zh : `文件操作失败（${code}）`,
      messageJa: known ? known.ja : `ファイルの操作に失敗しました（${code}）`,
      retryable: known ? known.retryable : false,
      details: { code }
    }),
    { cause: thrown }
  )
}

export async function io<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (thrown) {
    throw ioFailure(thrown, what)
  }
}
