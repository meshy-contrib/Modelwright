// Budget for the results of one task:
//   outputs        links in the answer, optional ones included
//   files          plain downloads plus every archive member
//   downloadBytes  bytes downloaded, archives included
//   unpackedBytes  bytes inflated from all archives, skipped members included

import { AppFailure, appError, detailsOf } from '@shared/common'
import { DOWNLOAD_MAX_BYTES } from '../../../../net/limits'
import { PROVIDER_ZIP_BUDGET } from './unzip'
import type { ZipBudget } from './unzip'

const MAX_OUTPUTS = 64
const MAX_FILES = 5000
const MAX_TASK_DOWNLOAD_BYTES = 4 * 1024 ** 3
const MAX_UNPACKED_BYTES = 4 * 1024 ** 3

type TaskBudgetPart = 'outputs' | 'files' | 'download' | 'unpacked'

function taskTooLarge(part: TaskBudgetPart, limit: number): AppFailure {
  const what =
    part === 'outputs'
      ? `more than ${limit} result files listed`
      : part === 'files'
        ? `more than ${limit} files`
        : part === 'download'
          ? `more than ${limit} bytes to download`
          : `more than ${limit} bytes unpacked`
  return new AppFailure(
    appError('invalid_input', `The task has too many or too large result files (${what}); the download was stopped`, {
      messageZh: '此任务的结果文件过多或过大，已停止下载',
      messageJa: 'このタスクの結果ファイルが多すぎるか大きすぎるため、ダウンロードを中止しました',
      retryable: false,
      details: { reason: 'task_too_large', part, limit }
    })
  )
}

export interface TaskMeter {
  admitOutputs(count: number): void
  /** Limit for the next download: rest of the task budget, at most the per-file limit. */
  downloadAllowance(): number
  downloaded(bytes: number): void
  zipBudget(): ZipBudget
  unpacked(files: number, bytes: number): void
  stored(): void
  /** Turns "too large" into `task_too_large` when the task's allowance was the limit that was hit. */
  translate(thrown: unknown, allowance: { downloadBytes?: number; zip?: ZipBudget }): unknown
}

export function taskMeter(): TaskMeter {
  let files = 0
  let downloadedBytes = 0
  let unpackedBytes = 0

  const leftFiles = (): number => MAX_FILES - files
  return {
    admitOutputs(count) {
      if (count > MAX_OUTPUTS) throw taskTooLarge('outputs', MAX_OUTPUTS)
    },
    downloadAllowance() {
      const left = MAX_TASK_DOWNLOAD_BYTES - downloadedBytes
      if (left <= 0) throw taskTooLarge('download', MAX_TASK_DOWNLOAD_BYTES)
      if (leftFiles() <= 0) throw taskTooLarge('files', MAX_FILES)
      return Math.min(DOWNLOAD_MAX_BYTES, left)
    },
    downloaded(bytes) {
      downloadedBytes += bytes
      if (downloadedBytes > MAX_TASK_DOWNLOAD_BYTES) throw taskTooLarge('download', MAX_TASK_DOWNLOAD_BYTES)
    },
    zipBudget() {
      const leftBytes = MAX_UNPACKED_BYTES - unpackedBytes
      if (leftBytes <= 0) throw taskTooLarge('unpacked', MAX_UNPACKED_BYTES)
      if (leftFiles() <= 0) throw taskTooLarge('files', MAX_FILES)
      return {
        maxEntries: Math.min(PROVIDER_ZIP_BUDGET.maxEntries, leftFiles()),
        maxMemberBytes: Math.min(PROVIDER_ZIP_BUDGET.maxMemberBytes, leftBytes),
        maxTotalBytes: Math.min(PROVIDER_ZIP_BUDGET.maxTotalBytes, leftBytes)
      }
    },
    unpacked(count, bytes) {
      files += count
      unpackedBytes += bytes
      if (files > MAX_FILES) throw taskTooLarge('files', MAX_FILES)
      if (unpackedBytes > MAX_UNPACKED_BYTES) throw taskTooLarge('unpacked', MAX_UNPACKED_BYTES)
    },
    stored() {
      files += 1
      if (files > MAX_FILES) throw taskTooLarge('files', MAX_FILES)
    },
    translate(thrown, allowance) {
      if (!(thrown instanceof AppFailure)) return thrown
      const details = detailsOf(thrown.error)
      if (details['reason'] === 'too_large' && allowance.downloadBytes !== undefined && allowance.downloadBytes < DOWNLOAD_MAX_BYTES && details['limitBytes'] === allowance.downloadBytes) {
        return taskTooLarge('download', MAX_TASK_DOWNLOAD_BYTES)
      }
      if (details['reason'] === 'archive_too_large' && allowance.zip !== undefined) {
        const part = details['part']
        const limit = details['limit']
        if (part === 'entries' && limit === allowance.zip.maxEntries && allowance.zip.maxEntries < PROVIDER_ZIP_BUDGET.maxEntries) return taskTooLarge('files', MAX_FILES)
        if ((part === 'member' || part === 'total') && limit === allowance.zip.maxTotalBytes && allowance.zip.maxTotalBytes < PROVIDER_ZIP_BUDGET.maxTotalBytes) {
          return taskTooLarge('unpacked', MAX_UNPACKED_BYTES)
        }
        if (part === 'member' && limit === allowance.zip.maxMemberBytes && allowance.zip.maxMemberBytes < PROVIDER_ZIP_BUDGET.maxMemberBytes) return taskTooLarge('unpacked', MAX_UNPACKED_BYTES)
      }
      return thrown
    }
  }
}
