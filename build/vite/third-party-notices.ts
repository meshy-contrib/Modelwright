// Writes THIRD-PARTY-NOTICES.txt from the packages in the bundles (web workers included), the production dependencies
// main loads from node_modules, and the components declared in electron.vite.config.ts.
// electron-vite runs the three builds in one process; the file is written after the last one.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt'

export interface NoticeComponent {
  name: string
  version: string | null
  /** SPDX id or expression */
  license: string
  source: string | null
  /** e.g. "renderer" */
  usedIn: string
  /** License text, relative to the project root. */
  textFile: string | null
  note?: string
}

export interface ThirdPartyNoticesOptions {
  root: string
  outFile: string
  /** Builds to wait for, e.g. main / preload / renderer. */
  parts: readonly string[]
  /** Packages a tool compiles in (name -> part), e.g. `{ tailwindcss: 'renderer' }`. */
  compiledIn?: Readonly<Record<string, string>>
  components?: readonly NoticeComponent[]
  /** SPDX id -> file with the standard text, relative to the root. */
  standardTexts?: Readonly<Record<string, string>>
  log?: (line: string) => void
}

export interface Notice {
  name: string
  version: string | null
  license: string
  source: string | null
  usedIn: string[]
  note?: string
  /** License and notice files, in reading order. */
  texts: Array<{ file: string; text: string }>
}

const RUNTIME = 'main (node_modules)'
const RULE = '-'.repeat(100)
const LICENSE_FILE = /^(licen[cs]es?|copying|unlicense)([.\-_].*)?$/i
const NOTICE_FILE = /^(notices?|third[-_ ]?party[-_ ]?notices?)([.\-_].*)?$/i

/** Folder of the node_modules package a module belongs to (the innermost one), null for app source. */
export function packageDirOf(moduleId: string): string | null {
  const file = (moduleId.startsWith('\0') ? moduleId.slice(1) : moduleId).split('?')[0] ?? ''
  const parts = file.split(/[\\/]/)
  const at = parts.lastIndexOf('node_modules')
  const first = parts[at + 1]
  if (at < 0 || first === undefined || first === '') return null
  const scoped = first.startsWith('@')
  if (scoped && (parts[at + 2] ?? '') === '') return null
  return parts.slice(0, at + (scoped ? 3 : 2)).join('/')
}

function normalizeText(text: string): string {
  return text
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
}

function licenseOf(pkg: Record<string, unknown>): string {
  const one = (value: unknown): string | null => {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
    if (typeof value === 'object' && value !== null && typeof (value as { type?: unknown }).type === 'string') return (value as { type: string }).type
    return null
  }
  const direct = one(pkg['license'])
  if (direct !== null) return direct
  // older form: `licenses: [{ type, url }]`
  const list = Array.isArray(pkg['licenses']) ? pkg['licenses'].map(one).filter((id): id is string => id !== null) : []
  return list.length > 0 ? list.join(' OR ') : 'UNKNOWN'
}

function sourceOf(pkg: Record<string, unknown>): string | null {
  const repository = pkg['repository']
  const url = typeof repository === 'string' ? repository : typeof repository === 'object' && repository !== null ? (repository as { url?: unknown }).url : null
  if (typeof pkg['homepage'] === 'string' && pkg['homepage'] !== '') return pkg['homepage']
  if (typeof url !== 'string' || url === '') return null
  return url.replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '')
}

/** null without a readable package.json that has a name. */
export function readPackageNotice(dir: string): Notice | null {
  let pkg: Record<string, unknown>
  try {
    pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
  if (typeof pkg['name'] !== 'string' || pkg['name'] === '') return null
  const files = readdirSync(dir)
    .filter((name) => (LICENSE_FILE.test(name) || NOTICE_FILE.test(name)) && statSync(path.join(dir, name)).isFile())
    .sort((a, b) => Number(NOTICE_FILE.test(a)) - Number(NOTICE_FILE.test(b)) || (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
  return {
    name: pkg['name'],
    version: typeof pkg['version'] === 'string' ? pkg['version'] : null,
    license: licenseOf(pkg),
    source: sourceOf(pkg),
    usedIn: [],
    texts: files.map((file) => ({ file, text: normalizeText(readFileSync(path.join(dir, file), 'utf8')) })).filter((entry) => entry.text !== '')
  }
}

/** Looks in the package's own node_modules first, then in every level up to `root`. */
function resolveInstalled(name: string, fromDir: string, root: string): string | null {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'))
    if (existsSync(path.join(candidate, 'package.json'))) return candidate
    if (path.relative(root, dir) === '' || path.dirname(dir) === dir) return null
  }
}

/** Production dependencies with everything they depend on; optional ones when installed (sharp's binaries). */
export function productionPackageDirs(root: string): string[] {
  const seen = new Set<string>()
  const visit = (dir: string): void => {
    let pkg: { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
    try {
      pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as typeof pkg
    } catch {
      return
    }
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      const found = resolveInstalled(name, dir, root)
      if (found === null || seen.has(found)) continue
      seen.add(found)
      visit(found)
    }
  }
  visit(root)
  return [...seen].sort()
}

function compare(a: Notice, b: Notice): number {
  const x = a.name.toLowerCase()
  const y = b.name.toLowerCase()
  if (x !== y) return x < y ? -1 : 1
  return (a.version ?? '') < (b.version ?? '') ? -1 : (a.version ?? '') > (b.version ?? '') ? 1 : 0
}

/** `standard`: SPDX id -> full text, appended once when an entry without a text names it. */
export function renderNotices(product: { name: string; version: string }, notices: readonly Notice[], standard: Readonly<Record<string, string>> = {}): string {
  const sorted = [...notices].sort(compare)
  const title = (notice: Notice): string => (notice.version === null ? notice.name : `${notice.name} ${notice.version}`)
  const appendix = new Set<string>()
  const lines: string[] = [
    `${product.name} ${product.version} third-party notices`,
    '',
    `${product.name} uses the open-source software and models listed below.`,
    `The notices of Electron and Chromium are in LICENSE.electron.txt and LICENSES.chromium.html next to ${product.name}.exe.`,
    '',
    `CONTENTS (${sorted.length} components)`,
    ''
  ]
  for (const notice of sorted) lines.push(`  ${title(notice)}: ${notice.license}`)
  for (const notice of sorted) {
    lines.push('', RULE, title(notice), `License: ${notice.license}`)
    if (notice.source !== null) lines.push(`Source:  ${notice.source}`)
    lines.push(`Used in: ${[...notice.usedIn].sort().join(', ')}`)
    if (notice.note !== undefined && notice.note !== '') lines.push(...notice.note.split('\n').map((line, index) => (index === 0 ? `Note:    ${line}` : `         ${line}`)))
    lines.push(RULE, '')
    if (notice.texts.length === 0) {
      if (Object.hasOwn(standard, notice.license)) {
        appendix.add(notice.license)
        lines.push(`The full text of ${notice.license} is at the end of this file.`)
      } else {
        lines.push(`Distributed under ${notice.license}, see the source for the license text.`)
      }
      continue
    }
    notice.texts.forEach((entry, index) => {
      if (index > 0) lines.push('')
      if (notice.texts.length > 1) lines.push(`[${entry.file}]`, '')
      lines.push(entry.text)
    })
  }
  for (const id of [...appendix].sort()) {
    lines.push('', RULE, `APPENDIX: ${id}`, RULE, '', normalizeText(standard[id] ?? ''))
  }
  return `${lines.join('\n')}\n`
}

/** One instance per `electron-vite build`. */
export function thirdPartyNotices(options: ThirdPartyNoticesOptions): {
  /** For the `plugins` of a build. */
  plugin(part: string): Plugin
  /** For `worker.plugins` of a build. */
  collector(part: string): Plugin
} {
  const log = options.log ?? ((line: string) => console.log(line))
  const used = new Map<string, Set<string>>()
  const written = new Set<string>()

  const note = (dir: string, part: string): void => {
    const parts = used.get(dir) ?? new Set<string>()
    parts.add(part)
    used.set(dir, parts)
  }

  const collect = (part: string, bundle: Record<string, { type: string; modules?: Record<string, unknown> }>): void => {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk' || chunk.modules === undefined) continue
      for (const id of Object.keys(chunk.modules)) {
        const dir = packageDirOf(id)
        if (dir !== null) note(path.resolve(dir), part)
      }
    }
  }

  const write = (): void => {
    const root = path.resolve(options.root)
    for (const dir of productionPackageDirs(root)) note(dir, RUNTIME)
    for (const [name, part] of Object.entries(options.compiledIn ?? {})) {
      const dir = resolveInstalled(name, root, root)
      if (dir === null) throw new Error(`third-party notices: the package "${name}" (compiledIn) is not installed`)
      note(dir, part)
    }

    // same package and version installed twice = one entry
    const notices = new Map<string, Notice>()
    for (const [dir, parts] of [...used].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const notice = readPackageNotice(dir)
      if (notice === null) continue
      const key = `${notice.name}@${notice.version ?? ''}`
      const known = notices.get(key) ?? notice
      known.usedIn = [...new Set([...known.usedIn, ...parts])]
      notices.set(key, known)
    }
    for (const component of options.components ?? []) {
      const text = component.textFile === null ? '' : normalizeText(readFileSync(path.join(root, component.textFile), 'utf8'))
      notices.set(`component:${component.name}`, {
        name: component.name,
        version: component.version,
        license: component.license,
        source: component.source,
        usedIn: [component.usedIn],
        ...(component.note === undefined ? {} : { note: component.note }),
        texts: text === '' || component.textFile === null ? [] : [{ file: path.basename(component.textFile), text }]
      })
    }

    const standard: Record<string, string> = {}
    for (const [id, file] of Object.entries(options.standardTexts ?? {})) standard[id] = readFileSync(path.join(root, file), 'utf8')
    const product = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { productName?: string; name: string; version: string }
    const list = [...notices.values()]
    mkdirSync(path.dirname(options.outFile), { recursive: true })
    writeFileSync(options.outFile, renderNotices({ name: product.productName ?? product.name, version: product.version }, list, standard), 'utf8')

    const bare = list.filter((notice) => notice.texts.length === 0).sort(compare)
    log(`third-party notices: ${list.length} components -> ${path.relative(root, options.outFile) || options.outFile}`)
    if (bare.length > 0) {
      log(`  without a license text: ${bare.map((notice) => `${notice.name} (${notice.license})`).join(', ')}`)
    }
  }

  const collector = (part: string): Plugin => ({
    name: `m3d-third-party-notices:${part}:collect`,
    generateBundle(_options, bundle) {
      collect(part, bundle)
    }
  })

  return {
    collector,
    plugin: (part) => ({
      ...collector(part),
      name: `m3d-third-party-notices:${part}`,
      // closeBundle also runs after a failed build
      writeBundle() {
        written.add(part)
        if (options.parts.every((name) => written.has(name))) write()
      }
    })
  }
}
