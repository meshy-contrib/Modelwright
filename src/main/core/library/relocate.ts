//   move    copy, verify size and SHA-256, switch the setting, remove the old files that still match.
//           A marker file in the target lets an interrupted move resume.
//   switch  the files are already at the new root: check them, then switch the setting.

import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppFailure, appError } from '@shared/common'
import { entryKind } from '@main/fsRemove'
import { isInside, sameOrInside, samePath } from '@main/pathInside'
import type { LibraryContext } from './context'
import { invalid, io, ioFailure, refused } from './errors'
import { rootIdentityOf } from './journal'
import { PART_SUFFIX, hashFile, listDir, partPathFor, removeEmptyDir, removeFile, removeTree, renameWithRetry, statOrNull, walkDirs, walkFiles } from './fsx'
import { foreignAssets } from './location'
import { MOVE_MARKER, OWNED_ENTRIES, at, libraryEntryName } from './paths'

export { MOVE_MARKER } from './paths'

export interface Relocator {
  relocate(target: string, mode: 'move' | 'switch'): Promise<void>
  running(): boolean
}

export interface RelocateHost {
  stagedCount(): number
  idle(): Promise<void>
  setRoot(next: string): void
}

/** Suffix of an old file during its last check before removal. */
const ASIDE_SUFFIX = '.moving'
const LOGGED_PATHS = 50
const REGENERATED_ROLES: ReadonlySet<string> = new Set(['thumbnail', 'turntable'])

interface Inventory {
  reachable: boolean
  files: string[]
  /** Parents before children. */
  dirs: string[]
}

interface Registered {
  rel: string
  bytes: number
  sha256: string | null
  role: string
}

interface Verified {
  rel: string
  bytes: number
  sha256: string
}

interface Unconfirmed {
  rel: string
  /** Its own name, or the set-aside name when that was taken. */
  original: string
  moved: string
}

const NAMED_IN_NOTICE = 3

const keyOf = (rel: string): string => (process.platform === 'win32' ? rel.toLowerCase() : rel)
const hashOrNull = (file: string): Promise<{ bytes: number; sha256: string } | null> => hashFile(file).catch(() => null)

export function createRelocator(ctx: LibraryContext, host: RelocateHost): Relocator {
  let running = false

  /** Library files and folders below `root` (`libraryEntryName`). Links are not entered. */
  const inventory = async (root: string): Promise<Inventory> => {
    const reachable = (await statOrNull(path.join(root, 'assets')))?.isDirectory === true
    const files: string[] = []
    const dirs: string[] = []
    for (const entry of OWNED_ENTRIES) {
      const folder = path.join(root, entry)
      for (const child of await listDir(folder)) {
        if (!libraryEntryName(entry, child.name)) continue
        const rel = `${entry}/${child.name}`
        if (child.isFile) {
          if (!child.name.endsWith(PART_SUFFIX)) files.push(rel)
          continue
        }
        if (!child.isDirectory) {
          ctx.log.warn('Skipped a link among the library entries', { root, entry: rel })
          continue
        }
        dirs.push(rel)
        const abs = path.join(folder, child.name)
        for (const dir of await walkDirs(abs)) dirs.push(`${rel}/${dir}`)
        for (const file of await walkFiles(abs)) if (!file.endsWith(PART_SUFFIX)) files.push(`${rel}/${file}`)
      }
    }
    files.sort()
    return { reachable, files, dirs }
  }

  const registeredFiles = (): Registered[] => {
    const rows = [
      ...ctx.db.all<{ path: string; bytes: number; sha256: string | null; role: string }>('SELECT path, bytes, sha256, role FROM files'),
      ...ctx.db.all<{ path: string; bytes: number; sha256: string | null }>('SELECT path, bytes, sha256 FROM images').map((row) => ({ ...row, role: 'image' }))
    ]
    return rows.map((row) => ({ rel: row.path, bytes: row.bytes, sha256: row.sha256, role: row.role }))
  }

  /** By size when the row has no digest. */
  const matchesRecord = async (file: string, record: Registered): Promise<boolean> => {
    const info = await statOrNull(file).catch(() => null)
    if (!info?.isFile || info.size !== record.bytes) return false
    if (record.sha256 === null) return true
    return (await hashOrNull(file))?.sha256 === record.sha256
  }

  const copyOne = async (src: string, dest: string, shown: string): Promise<{ bytes: number; sha256: string }> => {
    await mkdir(path.dirname(dest), { recursive: true })
    const part = partPathFor(dest)
    try {
      await ctx.io.copyFile(src, part)
      // compare with the source on disk, thumbnails are rewritten in place
      const [a, b] = await Promise.all([hashFile(src), hashFile(part)])
      if (a.bytes !== b.bytes || a.sha256 !== b.sha256) {
        throw new AppFailure(
          appError('io', `Copy verification failed for ${shown}. The library is still in its old location.`, {
            messageZh: `文件「${shown}」复制后校验失败，资产库仍在原位置`,
            messageJa: `コピーしたファイル「${shown}」の検証に失敗しました。ライブラリは元の場所のままです。`,
            details: { file: shown }
          })
        )
      }
      await renameWithRetry(part, dest)
      return a
    } catch (error) {
      await removeFile(part).catch(() => undefined)
      throw error
    }
  }

  const pruneEmptyDirs = async (root: string): Promise<void> => {
    const { dirs } = await inventory(root)
    for (const dir of [...dirs].reverse()) await removeEmptyDir(at(root, dir)).catch(() => false)
  }

  const requireFreeSpace = async (to: string, alreadyThere: number): Promise<void> => {
    const needed =
      (ctx.db.get<{ n: number | null }>('SELECT SUM(bytes) AS n FROM files')?.n ?? 0) +
      (ctx.db.get<{ n: number | null }>('SELECT SUM(bytes) AS n FROM images')?.n ?? 0) -
      alreadyThere
    const free = await ctx.io.freeBytes(to)
    // some file systems do not report free space
    if (free !== null && free < needed) {
      throw new AppFailure(
        appError('io', 'Not enough free space in the target folder', {
          messageZh: '目标位置的可用空间不足，无法移动资产库',
          messageJa: '移動先の空き容量が足りないため、ライブラリを移動できません',
          details: { code: 'ENOSPC', needed, free }
        })
      )
    }
  }

  /** Libraries whose `assets`, `inputs` or `.trash` is a link cannot be moved. */
  const refuseLinkedFolders = async (root: string, which: 'source' | 'target'): Promise<void> => {
    for (const entry of OWNED_ENTRIES) {
      const kind = await entryKind(path.join(root, entry))
      if (kind !== 'link' && kind !== 'redirected') continue
      throw invalid(
        `The ${which === 'source' ? 'current library' : 'target folder'} has a "${entry}" folder that is a link to another place, so the library was not moved. Replace the link with an ordinary folder, or use “Switch to that folder”.`,
        `${which === 'source' ? '当前资产库' : '目标文件夹'}中的「${entry}」是指向其他位置的链接，资产库未移动。请将其替换为普通文件夹，或改用「切换到该文件夹」。`,
        `${which === 'source' ? '現在のライブラリ' : '移動先のフォルダー'}にある「${entry}」は別の場所へのリンクのため、ライブラリは移動されていません。通常のフォルダーに置き換えるか、「そのフォルダーに切り替え」を使ってください。`,
        { entry, link: which }
      )
    }
  }

  const unreachableSource = (): AppFailure =>
    invalid(
      'The current library folder is not reachable, so it cannot be moved. If the files are already somewhere else, use “Switch to that folder”.',
      '当前资产库位置无法访问，无法移动。若文件已在其他位置，请改用「切换到该文件夹」。',
      '現在のライブラリの場所にアクセスできないため、移動できません。ファイルがすでに別の場所にある場合は、「そのフォルダーに切り替え」を使ってください。'
    )

  /**
   * Sets each old file aside, checks it and its new copy again, then removes it or puts it back.
   * `left`: files still in the old root. `unconfirmed`: kept because the new copy changed.
   */
  const releaseOldRoot = async (from: string, to: string, verified: readonly Verified[]): Promise<{ left: string[]; unconfirmed: Unconfirmed[] }> => {
    const unconfirmed: Unconfirmed[] = []
    for (const item of verified) {
      const file = at(from, item.rel)
      try {
        const info = await statOrNull(file)
        if (!info?.isFile || info.size !== item.bytes) continue
        const aside = `${file}.${randomBytes(4).toString('hex')}${ASIDE_SUFFIX}`
        try {
          await renameWithRetry(file, aside)
        } catch {
          continue
        }
        const now = await hashOrNull(aside)
        const unchanged = now !== null && now.bytes === item.bytes && now.sha256 === item.sha256
        const moved = unchanged ? await hashOrNull(at(to, item.rel)) : null
        if (unchanged && moved !== null && moved.bytes === item.bytes && moved.sha256 === item.sha256) {
          await removeFile(aside)
          continue
        }
        let kept = aside
        if ((await statOrNull(file)) === null) {
          await renameWithRetry(aside, file)
          kept = file
        }
        if (unchanged) unconfirmed.push({ rel: item.rel, original: kept, moved: at(to, item.rel) })
      } catch (error) {
        ctx.log.warn('Could not remove a file of the old library folder', { file, error })
      }
    }
    await pruneEmptyDirs(from).catch(() => undefined)
    for (const entry of OWNED_ENTRIES) await removeEmptyDir(path.join(from, entry)).catch(() => false)
    return { left: (await inventory(from).catch(() => ({ files: [] as string[] }))).files, unconfirmed }
  }

  const reportLeftBehind = (from: string, left: readonly string[]): void => {
    if (left.length === 0) return
    ctx.log.warn('Files left in the old library folder (changed or in use)', {
      from,
      count: left.length,
      files: left.slice(0, LOGGED_PATHS)
    })
    const n = left.length
    ctx.notice({
      level: 'warn',
      message: {
        zh: `资产库已移动到新位置。有 ${n} 个文件在移动期间发生变化或新增，已保留在原位置，请核对后再处理：${from}`,
        en: `The library was moved to the new location. ${n === 1 ? '1 file' : `${n} files`} changed or appeared during the move and ${n === 1 ? 'was' : 'were'} left in the old location. Check ${n === 1 ? 'it' : 'them'} before removing anything: ${from}`,
        ja: `ライブラリを新しい場所に移動しました。移動中に変更または新規作成された ${n} 個のファイルを元の場所に残しています。内容を確認してから処理してください：${from}`
      }
    })
  }

  const reportMissing = (missing: readonly string[]): void => {
    if (missing.length === 0) return
    ctx.log.warn('Library files missing in the old and the new folder', { count: missing.length, files: missing.slice(0, LOGGED_PATHS) })
    const n = missing.length
    ctx.notice({
      level: 'warn',
      message: {
        zh: `资产库已移动到新位置，但有 ${n} 个文件在原位置和新位置均不存在，相应资产可能无法打开。`,
        en: `The library was moved to the new location, but ${n === 1 ? '1 file' : `${n} files`} of the library ${n === 1 ? 'is' : 'are'} in neither the old nor the new one. The assets concerned may not open.`,
        ja: `ライブラリを新しい場所に移動しましたが、${n} 個のファイルが元の場所にも新しい場所にもありません。該当するアセットを開けない可能性があります。`
      }
    })
  }

  const reportUnconfirmed = (from: string, unconfirmed: readonly Unconfirmed[]): void => {
    if (unconfirmed.length === 0) return
    ctx.log.warn('Copies in the new library folder were changed, originals kept', {
      from,
      count: unconfirmed.length,
      files: unconfirmed.slice(0, LOGGED_PATHS)
    })
    const n = unconfirmed.length
    const named = unconfirmed.slice(0, NAMED_IN_NOTICE)
    const rest = n - named.length
    ctx.notice({
      level: 'warn',
      message: {
        zh:
          `资产库已移动到新位置。新位置有 ${n} 个文件与原文件不一致或已缺失，原文件已保留：` + named.map((file) => `${file.original}（新位置：${file.moved}）`).join('；') + (rest > 0 ? `；另有 ${rest} 个保留在 ${from}` : '') + '。相应资产可能无法正常打开，请核对后再处理。',
        en:
          `The library was moved to the new location. ${n === 1 ? '1 file in the new location differs' : `${n} files in the new location differ`} from what was copied or ${n === 1 ? 'is' : 'are'} missing; the original${n === 1 ? ' was' : 's were'} kept: ` +
          named.map((file) => `${file.original} (new location: ${file.moved})`).join('; ') +
          (rest > 0 ? `; ${rest} more in ${from}` : '') +
          `. The assets concerned may not open as before. Check ${n === 1 ? 'it' : 'them'} before removing anything.`,
        ja:
          `ライブラリを新しい場所に移動しました。移動先の ${n} 個のファイルが移動時にコピーした内容と異なるか見つからないため、元のファイルを残しています：` +
          named.map((file) => `${file.original}（移動先：${file.moved}）`).join('、') +
          (rest > 0 ? `、ほか ${rest} 個（${from}）` : '') +
          '。該当するアセットが正しく開けない可能性があります。内容を確認してから処理してください。'
      }
    })
  }

  const reportKeptOnRollback = (kept: readonly string[]): void => {
    if (kept.length === 0) return
    ctx.log.warn('Failed move: files changed by another program stay in the target', { count: kept.length, files: kept.slice(0, LOGGED_PATHS) })
    const n = kept.length
    const named = kept.slice(0, NAMED_IN_NOTICE)
    const rest = n - named.length
    ctx.notice({
      level: 'warn',
      message: {
        zh: `资产库未移动，仍在原位置。目标文件夹中有 ${n} 个文件在复制后被其他程序修改，已保留：${named.join('；')}${rest > 0 ? `；另有 ${rest} 个` : ''}。`,
        en: `The library was not moved and stays where it was. ${n === 1 ? '1 file' : `${n} files`} in the target folder ${n === 1 ? 'was' : 'were'} changed by another program after being copied and ${n === 1 ? 'was' : 'were'} kept: ${named.join('; ')}${rest > 0 ? `; ${rest} more` : ''}.`,
        ja: `ライブラリは移動されず、元の場所のままです。移動先フォルダーの ${n} 個のファイルはコピー後にほかのプログラムによって変更されたため、残しています：${named.join('、')}${rest > 0 ? `、ほか ${rest} 個` : ''}。`
      }
    })
  }

  const move = async (from: string, to: string): Promise<void> => {
    await refuseLinkedFolders(from, 'source')
    await refuseLinkedFolders(to, 'target')
    const existed = await statOrNull(to)
    if (existed && !existed.isDirectory) throw invalid('The target is not a folder', '目标路径不是文件夹', '指定した場所はフォルダーではありません')
    const marker = path.join(to, MOVE_MARKER)
    // an earlier attempt verified the files that are already there
    const resume = existed !== null && (await statOrNull(marker)) !== null
    if (existed && !resume) {
      for (const entry of OWNED_ENTRIES) {
        if ((await listDir(path.join(to, entry))).length > 0 || (await statOrNull(path.join(to, entry)))?.isFile) {
          throw invalid(
            `The target folder already contains library data ("${entry}"). Choose an empty folder, or use “Switch to that folder”.`,
            '目标文件夹中已有资产库数据。请选择空文件夹，或改用「切换到该文件夹」。',
            '移動先のフォルダーには、すでにライブラリのデータがあります。空のフォルダーを選ぶか、「そのフォルダーに切り替え」を使ってください。',
            { entry }
          )
        }
      }
    }

    // 1. look at both places
    const fromRoot = rootIdentityOf(from)
    const source = await io('Reading the current library folder', () => inventory(from))
    const there = resume ? await io('Reading the target folder', () => inventory(to)) : { reachable: false, files: [], dirs: [] }
    const inSource = new Set(source.files.map(keyOf))
    const inTarget = new Set(there.files.map(keyOf))
    const registered = registeredFiles()
    const kept = registered.filter((file) => !REGENERATED_ROLES.has(file.role))
    // an unreachable root (unplugged drive) lists no files
    const sourceHolds = source.reachable && (kept.length === 0 || kept.some((file) => inSource.has(keyOf(file.rel))))
    if (!sourceHolds && kept.length > 0) {
      if (!resume) throw unreachableSource()
      const incomplete: string[] = []
      for (const file of kept) if (!(await matchesRecord(at(to, file.rel), file))) incomplete.push(file.rel)
      if (incomplete.length > 0) {
        ctx.log.warn('Cannot resume the move: source not reachable, target incomplete', {
          from,
          to,
          missing: incomplete.length,
          files: incomplete.slice(0, LOGGED_PATHS)
        })
        const n = incomplete.length
        throw refused(
          {
            en: `The current library folder cannot be reached, and the unfinished copy in the target folder lacks ${n === 1 ? '1 file' : `${n} files`}, so the move cannot be completed. Reconnect the original location and try again.`,
            zh: `当前资产库位置无法访问，目标文件夹中未完成的副本缺少 ${n} 个文件，无法完成移动。请重新连接原位置后重试。`,
            ja: `現在のライブラリの場所にアクセスできず、移動先の未完了のコピーに ${n} 個のファイルが不足しているため、移動を完了できません。元の場所を再接続してからやり直してください。`
          },
          { reason: 'source_unreachable', missing: n }
        )
      }
      ctx.log.warn('Finishing the move from the complete target, source not reachable', { from, to })
    }

    // 2. copy, verify, switch
    const entriesBefore = new Map<string, boolean>()
    for (const entry of OWNED_ENTRIES) entriesBefore.set(entry, (await statOrNull(path.join(to, entry)))?.isDirectory === true)
    const created: Verified[] = []
    const verified: Verified[] = []
    const byRecord = new Map(registered.map((file) => [keyOf(file.rel), file]))
    try {
      await mkdir(to, { recursive: true })
      let alreadyThere = 0
      for (const rel of there.files) alreadyThere += (await statOrNull(at(to, rel)))?.size ?? 0
      await requireFreeSpace(to, alreadyThere)
      if (!resume) await writeFile(marker, `Modelwright is moving its asset library into this folder.\nfrom: ${from}\nstarted: ${ctx.nowIso()}\n`)
      if (sourceHolds) {
        for (const entry of OWNED_ENTRIES) {
          if ((await statOrNull(path.join(from, entry)))?.isDirectory) await mkdir(path.join(to, entry), { recursive: true })
        }
        for (const dir of source.dirs) await mkdir(at(to, dir), { recursive: true })
        for (const rel of source.files) {
          const src = at(from, rel)
          const dest = at(to, rel)
          if (inTarget.has(keyOf(rel))) {
            const [a, b] = await Promise.all([hashOrNull(src), hashOrNull(dest)])
            if (a === null) continue
            if (b !== null && a.bytes === b.bytes && a.sha256 === b.sha256) {
              verified.push({ rel, ...a })
              continue
            }
            // they differ: take the source unless only the target matches the record
            const record = byRecord.get(keyOf(rel))
            if (b !== null && record?.sha256 != null && b.sha256 === record.sha256 && a.sha256 !== record.sha256) {
              ctx.log.warn('Source file differs from the library record, keeping the copy in the target', { file: rel })
              continue
            }
            verified.push({ rel, ...(await copyOne(src, dest, rel)) })
            continue
          }
          const copied = { rel, ...(await copyOne(src, dest, rel)) }
          verified.push(copied)
          created.push(copied)
        }
      }
      await ctx.deps.settings.setLibraryRoot(to)
    } catch (thrown) {
      // roll back: earlier copies and files changed by others stay
      const keptOnRollback: string[] = []
      for (const item of created) {
        const file = at(to, item.rel)
        try {
          const now = await hashOrNull(file)
          if (now === null) continue
          if (now.bytes !== item.bytes || now.sha256 !== item.sha256) {
            keptOnRollback.push(file)
            continue
          }
          await removeFile(file)
        } catch (error) {
          ctx.log.warn('Could not clean the target after a failed move', error)
        }
      }
      reportKeptOnRollback(keptOnRollback)
      await pruneEmptyDirs(to).catch(() => undefined)
      for (const entry of OWNED_ENTRIES) {
        if (!entriesBefore.get(entry)) await removeEmptyDir(path.join(to, entry)).catch(() => false)
      }
      if (!resume) {
        await removeFile(marker).catch(() => undefined)
        if (!existed && (await listDir(to).catch(() => [{}])).length === 0) await removeTree(to).catch(() => undefined)
      }
      throw ioFailure(thrown, 'Moving the asset library')
    }

    host.setRoot(to)
    await removeFile(marker).catch(() => undefined)
    // pending deletes go along to the new root
    ctx.journal.rebind(fromRoot, rootIdentityOf(to))

    // 3. release the old root
    let unconfirmed: Unconfirmed[] = []
    if (source.reachable) {
      try {
        const released = await releaseOldRoot(from, to, verified)
        unconfirmed = released.unconfirmed
        const keptOld = new Set(unconfirmed.map((file) => keyOf(path.relative(from, file.original).split(path.sep).join('/'))))
        reportUnconfirmed(from, unconfirmed)
        reportLeftBehind(
          from,
          released.left.filter((rel) => !keptOld.has(keyOf(rel)))
        )
      } catch (error) {
        ctx.log.warn('Could not remove the old library files', error)
      }
    }

    // 4. files found in neither place
    const keptOriginals = new Set(unconfirmed.map((file) => keyOf(file.rel)))
    const missing: string[] = []
    for (const file of kept) {
      if (keptOriginals.has(keyOf(file.rel))) continue
      if (!(await statOrNull(at(to, file.rel)).catch(() => null))?.isFile) missing.push(file.rel)
    }
    reportMissing(missing)
    if (resume) tellStrangers(await foreignAssets(ctx, to).catch(() => 0))
  }

  const tellStrangers = (foreign: number): void => {
    if (foreign === 0) return
    ctx.notice({
      level: 'warn',
      message: {
        zh: `该文件夹中另有 ${foreign} 个资产文件夹不属于当前资产库，未显示。如需使用，请通过「导入」添加模型。`,
        en:
          foreign === 1 ? 'This folder also holds 1 asset folder that is not part of this library, so it is not shown. Use “Import” to add its model.' : `This folder also holds ${foreign} asset folders that are not part of this library, so they are not shown. Use “Import” to add their models.`,
        ja: `このフォルダーには、現在のライブラリに属さないアセットフォルダーがほかに ${foreign} 個あり、表示されていません。使用する場合は「インポート」でモデルを追加してください。`
      }
    })
  }
  const adopt = async (to: string): Promise<void> => {
    if (!(await statOrNull(to))?.isDirectory) throw invalid('The folder does not exist', '所选文件夹不存在', '選択したフォルダーが存在しません')
    if (await statOrNull(path.join(to, MOVE_MARKER))) {
      throw invalid(
        'The folder holds the unfinished copy of an interrupted move and cannot be switched to. Run “Move the existing assets” into this folder again.',
        '所选文件夹中是未完成移动的副本，无法切换。请对该文件夹重新执行「移动现有资产」。',
        '選択したフォルダーにあるのは、中断された移動の不完全なコピーのため、切り替えられません。このフォルダーに対して「既存のアセットを移動」をもう一度実行してください。',
        { reason: 'interrupted_move' }
      )
    }
    // the folder must hold this library's files, an empty library accepts any
    const models = ctx.db.all<{ model_path: string; bytes: number | null }>(
      'SELECT v.model_path, f.bytes FROM versions v LEFT JOIN files f ON f.version_id = v.id AND f.path = v.model_path'
    )
    let present = 0
    let differing = 0
    for (const { model_path, bytes } of models) {
      const info = await statOrNull(path.join(to, ...model_path.split('/')))
      if (!info?.isFile) continue
      present++
      if (bytes !== null && bytes !== info.size) differing++
    }
    if (models.length > 0 && present === 0) {
      throw invalid(
        'The folder holds none of the files of this library. To take the assets to a new location, use “Move the existing assets”.',
        '所选文件夹中没有当前资产库的文件。若要将资产移动到新位置，请使用「移动现有资产」。',
        '選択したフォルダーに、現在のライブラリのファイルがありません。アセットを新しい場所に移すには、「既存のアセットを移動」を使ってください。',
        { versions: models.length, missing: models.length }
      )
    }
    const unusable = models.length - present + differing
    if (unusable > 0) {
      ctx.log.warn('Switching to a library folder with missing model files', {
        versions: models.length,
        present,
        missing: models.length - present,
        differing
      })
    }
    const attachments = await attachmentsNotMatching(to)
    if (attachments.length > 0) {
      ctx.log.warn('Switching to a library folder with missing or changed attachments', { count: attachments.length, files: attachments.slice(0, LOGGED_PATHS) })
    }
    const foreign = await foreignAssets(ctx, to)
    if (foreign > 0) {
      ctx.log.warn('Switching to a library folder with unlisted assets', {
        folders: foreign
      })
    }
    await io('Preparing the library folder', async () => {
      await mkdir(path.join(to, 'assets'), { recursive: true })
      await mkdir(path.join(to, 'inputs'), { recursive: true })
    })
    try {
      await ctx.deps.settings.setLibraryRoot(to)
    } catch (thrown) {
      throw ioFailure(thrown, 'Switching the asset library')
    }
    host.setRoot(to)
    if (unusable > 0 || attachments.length > 0) {
      const total = models.length
      const m = attachments.length
      const zh: string[] = ['已切换到该文件夹。']
      const en: string[] = ['Switched to this folder.']
      const ja: string[] = ['このフォルダーに切り替えました。']
      if (unusable > 0) {
        zh.push(`资产库登记的 ${total} 个模型中，有 ${unusable} 个在此文件夹中缺失或大小不符。`)
        en.push(`${unusable} of the ${total} models listed in the library ${unusable === 1 ? 'is' : 'are'} missing from it or differ in size.`)
        ja.push(`ライブラリに登録されている ${total} 個のモデルのうち ${unusable} 個が、このフォルダーにないかサイズが一致しません。`)
      }
      if (m > 0) {
        zh.push(`${unusable > 0 ? '另有' : '有'} ${m} 个附件（动作、材质、贴图等）缺失或与登记的内容不一致。`)
        en.push(`${m === 1 ? '1 attachment' : `${m} attachments`} (motions, materials, textures and the like) ${m === 1 ? 'is' : 'are'} missing or not what the library recorded.`)
        ja.push(`${m} 個の添付ファイル（モーション、マテリアル、テクスチャなど）が見つからないか、登録内容と一致しません。`)
      }
      zh.push('相应资产可能无法打开，或与之前的内容不同。')
      en.push('The assets concerned may not open, or may differ from before.')
      ja.push('該当するアセットを開けないか、以前と異なる内容になる可能性があります。')
      ctx.notice({ level: 'warn', message: { zh: zh.join(''), en: en.join(' '), ja: ja.join('') } })
    }
    tellStrangers(foreign)
  }

  /** Attachments missing or of another size. Motions and OBJ materials are compared by content. */
  const attachmentsNotMatching = async (root: string): Promise<string[]> => {
    const rows = ctx.db.all<{ path: string; bytes: number; sha256: string | null; role: string; format: string }>(
      `SELECT f.path, f.bytes, f.sha256, f.role, f.format FROM files f JOIN versions v ON v.id = f.version_id
        WHERE f.path <> v.model_path AND f.role NOT IN ('thumbnail', 'turntable', 'preview', 'manifest', 'task_record')`
    )
    const out: string[] = []
    for (const row of rows) {
      const file = at(root, row.path)
      const info = await statOrNull(file).catch(() => null)
      if (!info?.isFile || info.size !== row.bytes) {
        out.push(row.path)
        continue
      }
      const byContent = row.role === 'motion' || row.format === 'mtl'
      if (byContent && row.sha256 !== null && (await hashOrNull(file))?.sha256 !== row.sha256) out.push(row.path)
    }
    return out
  }

  return {
    running: () => running,

    async relocate(target, mode) {
      if (running) throw invalid('The library is already being moved', '资产库正在移动', 'ライブラリを移動しています')
      const refuseWhileBusy = (): void => {
        if (ctx.deps.jobs()?.busy() === true || host.stagedCount() > 0) {
          throw invalid('The library cannot be moved while tasks are running', '有任务正在运行，暂时无法更改资产库位置', 'タスクの実行中は、ライブラリの場所を変更できません', {
            reason: 'jobs_running'
          })
        }
      }
      refuseWhileBusy()
      const from = ctx.root()
      const to = path.resolve(target)
      if (samePath(from, to)) return
      if (isInside(from, to) || isInside(to, from)) {
        throw invalid('The new folder must not contain, or lie inside, the current library', '新位置不能位于当前资产库内部，也不能包含当前资产库', '現在のライブラリの中にあるフォルダーや、現在のライブラリを含むフォルダーは指定できません')
      }
      const programDir = ctx.deps.programDir ?? null
      if (programDir !== null && sameOrInside(programDir, to)) {
        throw refused(
          {
            en: 'The library cannot be inside Modelwright’s installation folder, which is emptied by an update or uninstall',
            zh: '资产库不能放在模匠的安装文件夹中，该文件夹在更新或卸载时会被清空',
            ja: 'ライブラリは Modelwright のインストール先フォルダーには置けません。このフォルダーは更新やアンインストールで消去されます。'
          },
          { reason: 'inside_program_folder' }
        )
      }

      running = true
      try {
        await host.idle()
        refuseWhileBusy()
        if (mode === 'move') await move(from, to)
        else await adopt(to)
      } finally {
        running = false
      }
      ctx.log.info('Library root changed', { mode })
      ctx.changed([], [], 'relocated')
    }
  }
}
