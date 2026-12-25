import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AppFailure, appError } from '@shared/common'
import SHIPPED from '../../../../unity/tools/shipped-plugin-versions.json'

export interface PluginFileManifest {
  version: string
  /** Relative paths, forward slashes, sorted, with the `.meta` files. */
  files: ReadonlyArray<{ path: string; sha256: string }>
}

export interface PluginFileProblem {
  kind: 'missing' | 'changed' | 'extra' | 'link'
  path: string
}

interface Found {
  files: Map<string, string>
  links: string[]
}

async function walk(dir: string): Promise<Found> {
  const found: Found = { files: new Map(), links: [] }
  const visit = async (current: string, prefix: string): Promise<void> => {
    for (const entry of await fs.promises.readdir(current, { withFileTypes: true })) {
      const rel = prefix + entry.name
      const full = path.join(current, entry.name)
      // `withFileTypes` reports a Windows junction as a symbolic link too
      if (entry.isSymbolicLink()) found.links.push(rel)
      else if (entry.isDirectory()) await visit(full, `${rel}/`)
      else if (entry.isFile()) found.files.set(rel, full)
      else found.links.push(rel)
    }
  }
  await visit(dir, '')
  return found
}

async function sha256Of(file: string): Promise<string> {
  return createHash('sha256').update(await fs.promises.readFile(file)).digest('hex')
}

export async function manifestOfPackage(dir: string): Promise<PluginFileManifest> {
  const found = await walk(dir)
  const files: Array<{ path: string; sha256: string }> = []
  for (const rel of [...found.files.keys()].sort()) files.push({ path: rel, sha256: await sha256Of(found.files.get(rel) as string) })
  let version = ''
  try {
    const parsed = JSON.parse(await fs.promises.readFile(path.join(dir, 'package.json'), 'utf8')) as { version?: unknown }
    if (typeof parsed.version === 'string') version = parsed.version
  } catch {
    // no readable package.json: no version
  }
  return { version, files }
}

/**
 * SHA-256 of "<sha256 of the file>  <relative path>\n" for every file, sorted by path, as in
 * unity/tools/shipped-plugin-versions.json. Null when the folder holds a link or cannot be read.
 */
export async function fingerprintOfPackage(dir: string): Promise<string | null> {
  const digests = await digestsOfPackage(dir)
  return digests === null ? null : fingerprintOfDigests(digests)
}

export async function digestsOfPackage(dir: string): Promise<Map<string, string> | null> {
  let found: Found
  try {
    found = await walk(dir)
  } catch {
    return null
  }
  if (found.links.length > 0) return null
  const digests = new Map<string, string>()
  try {
    for (const rel of [...found.files.keys()].sort()) digests.set(rel, await sha256Of(found.files.get(rel) as string))
  } catch {
    return null
  }
  return digests
}

export function fingerprintOfDigests(digests: ReadonlyMap<string, string>): string {
  const lines = [...digests.keys()].sort().map((rel) => `${digests.get(rel) as string}  ${rel}\n`)
  return createHash('sha256').update(lines.join('')).digest('hex')
}

export function isShippedPackage(version: string, fingerprint: string | null, register: ShippedRegister = SHIPPED_PLUGINS): boolean {
  if (fingerprint === null) return false
  return register[version] === fingerprint
}

export type ShippedRegister = Readonly<Record<string, string>>

export const SHIPPED_PLUGINS: ShippedRegister = SHIPPED as Record<string, string>

export function isShippedVersion(version: string, register: ShippedRegister = SHIPPED_PLUGINS): boolean {
  return Object.prototype.hasOwnProperty.call(register, version)
}

export async function checkPackageAgainst(dir: string, expected: PluginFileManifest): Promise<PluginFileProblem[]> {
  const problems: PluginFileProblem[] = []
  const found = await walk(dir)
  for (const rel of found.links) problems.push({ kind: 'link', path: rel })
  const wanted = new Map(expected.files.map((file) => [file.path, file]))
  for (const [rel, want] of wanted) {
    const full = found.files.get(rel)
    if (full === undefined) {
      problems.push({ kind: 'missing', path: rel })
      continue
    }
    if ((await sha256Of(full)) !== want.sha256) problems.push({ kind: 'changed', path: rel })
  }
  for (const rel of found.files.keys()) if (!wanted.has(rel)) problems.push({ kind: 'extra', path: rel })
  return problems.sort((a, b) => a.path.localeCompare(b.path))
}

const KIND_TEXT: Record<PluginFileProblem['kind'], { en: string; zh: string; ja: string }> = {
  missing: { en: 'missing', zh: '缺失', ja: '不足' },
  changed: { en: 'changed', zh: '已修改', ja: '変更あり' },
  extra: { en: 'not part of the plugin', zh: '多余文件', ja: '余分なファイル' },
  link: { en: 'a link', zh: '链接', ja: 'リンク' }
}

export function pluginFilesRefused(problems: readonly PluginFileProblem[], sourceDir: string): AppFailure {
  const shown = problems.slice(0, 5)
  const more = problems.length - shown.length
  const list = (locale: 'en' | 'zh' | 'ja'): string => shown.map((problem) => `${problem.path} (${KIND_TEXT[problem.kind][locale]})`).join(locale === 'en' ? ', ' : '、')
  return new AppFailure(
    appError(
      'io',
      `The Unity plugin could not be copied completely, so it was not installed: ${list('en')}${more > 0 ? ` and ${more} more` : ''}. Try again. If it keeps failing, reinstall Modelwright`,
      {
        messageZh: `Unity 插件复制不完整，未安装：${list('zh')}${more > 0 ? ` 等 ${problems.length} 处` : ''}。请重试；仍然失败时请重新安装模匠`,
        messageJa: `Unity プラグインを完全にコピーできなかったため、インストールしていません：${list('ja')}${more > 0 ? ` ほか ${more} 件` : ''}。もう一度お試しください。繰り返し失敗する場合は Modelwright を再インストールしてください`,
        retryable: true,
        details: { reason: 'plugin_files_changed', dir: sourceDir, problems: problems.slice(0, 50).map((problem) => ({ kind: problem.kind, path: problem.path })) }
      }
    )
  )
}
