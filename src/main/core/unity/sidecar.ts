import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { SIDECAR_KEY_ORDER, SIDECAR_SCHEMA, SIDECAR_SUFFIX } from '@shared/bridge/sidecar'
import type { ModelwrightManifest } from '@shared/bridge/sidecar'
import { readMetaGuid, unityGuid } from './guid'
import { toPosix } from './paths'

// writing

/** JsonUtility cannot read `null` numbers: non-finite values become 0. */
function num(value: number): number {
  if (!Number.isFinite(value)) return 0
  // six decimals keep float noise out of version control
  const rounded = Math.round(value * 1e6) / 1e6
  return Object.is(rounded, -0) ? 0 : rounded
}

function int(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0
}

function ordered<T extends object>(source: T, order: ReadonlyArray<keyof T & string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of order) {
    const value = source[key]
    out[key] = typeof value === 'number' ? num(value) : value
  }
  return out
}

const numbers = (values: readonly number[]): number[] => values.map(num)

/** Keys in SIDECAR_KEY_ORDER, two-space indentation, LF, trailing newline. */
export function serializeSidecar(manifest: ModelwrightManifest): string {
  const model = ordered(manifest.model, SIDECAR_KEY_ORDER.model)
  model['boundsCenter'] = numbers(manifest.model.boundsCenter)
  model['boundsSize'] = numbers(manifest.model.boundsSize)
  model['triangles'] = int(manifest.model.triangles)
  model['vertices'] = int(manifest.model.vertices)

  const materials = manifest.materials.map((m) => {
    const o = ordered(m, SIDECAR_KEY_ORDER.material)
    o['baseColorFactor'] = numbers(m.baseColorFactor)
    o['emissiveFactor'] = numbers(m.emissiveFactor)
    return o
  })

  const textures = manifest.textures.map((t) => {
    const o = ordered(t, SIDECAR_KEY_ORDER.texture)
    o['maxSize'] = int(t.maxSize)
    return o
  })

  const animations = manifest.animations.map((a) => ordered(a, SIDECAR_KEY_ORDER.animation))
  const files = manifest.files.map((f) => ordered(f, SIDECAR_KEY_ORDER.file))

  const importBlock = ordered(manifest.import, SIDECAR_KEY_ORDER.import)
  importBlock['lodScreenHeights'] = numbers(manifest.import.lodScreenHeights)

  const root = ordered(manifest, SIDECAR_KEY_ORDER.root)
  root['schema'] = SIDECAR_SCHEMA
  root['revision'] = int(manifest.revision)
  root['model'] = model
  root['materials'] = materials
  root['textures'] = textures
  root['animations'] = animations
  root['import'] = importBlock
  root['files'] = files
  return JSON.stringify(root, null, 2) + '\n'
}

// reading

/** The fields the app reads back. */
const existingSidecarSchema = z.object({
  schema: z.number(),
  assetId: z.string().min(1),
  deliveryId: z.string().default(''),
  revision: z.number().default(0),
  slug: z.string().default(''),
  model: z.object({ file: z.string().min(1), guid: z.string().default('') }),
  textures: z.array(z.object({ file: z.string() })).default([]),
  animations: z.array(z.object({ file: z.string() })).default([]),
  files: z
    .array(z.unknown())
    .default([])
    .catch([])
    .transform((list) =>
      list.flatMap((entry) => {
        const e = entry as { name?: unknown; sha256?: unknown } | null
        return e !== null && typeof e === 'object' && typeof e.name === 'string' && typeof e.sha256 === 'string' && /^[0-9a-f]{64}$/.test(e.sha256) ? [{ name: e.name, sha256: e.sha256 }] : []
      })
    )
})

export type ExistingSidecar = z.infer<typeof existingSidecarSchema>

export function parseExistingSidecar(text: string): ExistingSidecar | null {
  let json: unknown
  try {
    json = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    return null
  }
  const parsed = existingSidecarSchema.safeParse(json)
  if (!parsed.success || parsed.data.schema !== SIDECAR_SCHEMA) return null
  return parsed.data
}

// earlier deliveries

/** "" for the first copy, then "c2", "c3", … */
export function copyKeyAt(index: number): string {
  return index <= 1 ? '' : `c${index}`
}

export const MAX_COPIES = 64

export interface SidecarMeta {
  file: string
  guid: string
}

/**
 * Schema 1 has no copy field: tries `unityGuid(assetId, "model:<file>", copyKey)` against `model.guid`, then the GUID
 * of the sidecar's own `.meta`. null = not written by the app.
 */
export function recoverCopyKey(sidecar: ExistingSidecar, sidecarMeta: SidecarMeta | null = null): string | null {
  const candidates: Array<{ role: string; guid: string }> = [{ role: `model:${sidecar.model.file}`, guid: sidecar.model.guid }]
  if (sidecarMeta !== null) candidates.push({ role: `sidecar:${sidecarMeta.file}`, guid: sidecarMeta.guid })
  for (const { role, guid } of candidates) {
    if (guid.length === 0) continue
    for (let i = 1; i <= MAX_COPIES; i++) {
      const key = copyKeyAt(i)
      if (unityGuid(sidecar.assetId, role, key) === guid) return key
    }
  }
  return null
}

/** Null when the meta is missing or holds an opaque (Tuanjie) token. */
async function hexGuidOfMeta(file: string): Promise<string | null> {
  try {
    const guid = readMetaGuid(await fs.promises.readFile(file + '.meta', 'utf8'))
    return guid !== null && guid.kind === 'hex' ? guid.guid : null
  } catch {
    return null
  }
}

async function sidecarMetaOf(sidecarAbs: string): Promise<SidecarMeta | null> {
  const guid = await hexGuidOfMeta(sidecarAbs)
  return guid === null ? null : { file: path.basename(sidecarAbs), guid }
}

export interface ExistingDelivery {
  dir: string
  sidecarFile: string
  sidecar: ExistingSidecar
  /** null = not one of the app's copy keys. */
  copyKey: string | null
  hasPrefab: boolean
  mtimeMs: number
}

/** Also finds folders moved or renamed inside Unity. Skips ".x" and "x~", as Unity does. */
export async function findExistingDeliveries(
  projectDir: string,
  assetId: string,
  rootRel: string,
  maxDepth: number
): Promise<ExistingDelivery[]> {
  const out: ExistingDelivery[] = []
  const walk = async (abs: string, depth: number): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(SIDECAR_SUFFIX)) continue
      const file = path.join(abs, e.name)
      try {
        const stat = await fs.promises.stat(file)
        const sidecar = parseExistingSidecar(await fs.promises.readFile(file, 'utf8'))
        if (sidecar === null || sidecar.assetId !== assetId) continue
        const slug = sidecar.slug.length > 0 ? sidecar.slug : e.name.slice(0, -SIDECAR_SUFFIX.length)
        const copyKey = recoverCopyKey(sidecar) ?? recoverCopyKey(sidecar, await sidecarMetaOf(file))
        out.push({
          dir: toPosix(path.relative(projectDir, abs)),
          sidecarFile: e.name,
          sidecar,
          copyKey,
          hasPrefab: entries.some((x) => x.isFile() && x.name.toLowerCase() === `${slug.toLowerCase()}.prefab`),
          mtimeMs: stat.mtimeMs
        })
      } catch {
        // unreadable right now (being rewritten): treated as absent
      }
    }
    if (depth <= 0) return
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name.endsWith('~')) continue
      await walk(path.join(abs, e.name), depth - 1)
    }
  }
  await walk(path.join(projectDir, rootRel), maxDepth)
  return out
}
