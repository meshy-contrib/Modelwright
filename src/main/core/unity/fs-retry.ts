// File operations with retries: Unity, an IDE or a virus scanner can hold a file for a moment, and Windows then
// answers EBUSY, EPERM or EACCES.

import fs from 'node:fs'
import { AppFailure, appError, errnoCode } from '@shared/common'
import { removeTree } from '@main/fsRemove'
import { isBusyError } from '../library/fsx'

export interface RetryPolicy {
  attempts: number
  delayMs: number
}

export const DEFAULT_RETRY: RetryPolicy = { attempts: 20, delayMs: 150 }

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export async function withBusyRetry<T>(op: () => Promise<T>, policy: RetryPolicy = DEFAULT_RETRY): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op()
    } catch (e) {
      if (!isBusyError(e) || attempt >= policy.attempts) throw e
      await sleep(policy.delayMs)
    }
  }
}

/** Atomic on one volume, replaces an existing file. */
export function renameWithRetry(from: string, to: string, policy: RetryPolicy = DEFAULT_RETRY): Promise<void> {
  return withBusyRetry(() => fs.promises.rename(from, to), policy)
}

export function removeWithRetry(target: string, policy: RetryPolicy = DEFAULT_RETRY): Promise<void> {
  return withBusyRetry(() => removeTree(target), policy)
}

export async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isFile()
  } catch {
    return false
  }
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.promises.access(p)
    return true
  } catch {
    return false
  }
}

/** Throws when the entry cannot be examined. */
export async function present(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p)
    return true
  } catch (e) {
    const code = errnoCode(e)
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw e
  }
}

export async function readTextIfExists(p: string): Promise<string | null> {
  try {
    return await fs.promises.readFile(p, 'utf8')
  } catch {
    return null
  }
}

export function ioFailure(e: unknown, what: { en: string; zh: string; ja: string }, file: string): AppFailure {
  if (e instanceof AppFailure) return e
  const code = errnoCode(e)
  let reason = { en: e instanceof Error ? e.message : String(e), zh: '', ja: '' }
  if (isBusyError(e)) {
    reason = {
      en: 'the file or folder is in use by another program or is read-only',
      zh: '文件或文件夹被其他程序占用，或为只读',
      ja: 'ファイルまたはフォルダーが他のプログラムで使用中か、読み取り専用です'
    }
  } else if (code === 'ENAMETOOLONG') {
    reason = { en: 'the path is longer than Windows allows', zh: '路径超出 Windows 长度限制', ja: 'パスが Windows の長さの上限を超えています' }
  } else if (code === 'ENOSPC') {
    reason = { en: 'the disk is full', zh: '磁盘空间不足', ja: 'ディスクの空き容量が足りません' }
  } else if (code === 'EXDEV') {
    reason = {
      en: 'a folder in the project links to another disk, so the files cannot be moved',
      zh: '项目中有文件夹链接到其他磁盘，无法移动文件',
      ja: 'プロジェクト内のフォルダーが別のディスクへのリンクになっているため、ファイルを移動できません'
    }
  }
  return new AppFailure(
    appError('io', `${what.en}: ${reason.en}`, {
      messageZh: reason.zh.length > 0 ? `${what.zh}：${reason.zh}` : `${what.zh}（${reason.en}）`,
      messageJa: reason.ja.length > 0 ? `${what.ja}：${reason.ja}` : `${what.ja}（${reason.en}）`,
      retryable: isBusyError(e),
      details: { file, code }
    }),
    { cause: e }
  )
}
