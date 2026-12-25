// The bundled demo library: `demo/catalog.json` and `demo/models/<slug>.glb`, made by scripts/make-fixtures.mjs.

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { AppFailure, appError } from '@shared/common'
import { ASSET_TYPE_CATEGORY } from '@shared/domain/asset'
import { ASSET_TYPE_IDS } from '@shared/domain/preset'
import type { AssetTypeId } from '@shared/domain/preset'

const rowSchema = z.looseObject({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  name: z.object({ zh: z.string(), en: z.string(), ja: z.string() }),
  category: z.string(),
  assetType: z.string().nullish(),
  keywords: z.object({ zh: z.array(z.string()), en: z.array(z.string()), ja: z.array(z.string()) }),
  triangles: z.number(),
  rigged: z.boolean(),
  animations: z.array(z.string()),
  /** `lowpoly` | `highpoly`…; high-poly rows need a keyword match */
  tier: z.string().nullish()
})
const catalogSchema = z.looseObject({ models: z.array(rowSchema).min(1) })

export type DemoModel = z.infer<typeof rowSchema>

export interface DemoLibrary {
  /** `<resourcesDir>/demo` */
  dir: string
  models: DemoModel[]
}

function libraryFailure(detail: string, cause?: unknown): AppFailure {
  return new AppFailure(
    appError('io', `The built-in demo library is missing or damaged (${detail}). Reinstall the app.`, {
      messageZh: '内置演示模型库缺失或损坏，请重新安装应用',
      messageJa: '内蔵デモモデルのライブラリが見つからないか、破損しています。アプリを再インストールしてください。'
    }),
    cause === undefined ? undefined : { cause }
  )
}

export async function loadDemoLibrary(resourcesDir: string): Promise<DemoLibrary> {
  const dir = path.join(resourcesDir, 'demo')
  let text: string
  try {
    text = await readFile(path.join(dir, 'catalog.json'), 'utf8')
  } catch (cause) {
    throw libraryFailure('catalog.json cannot be read', cause)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (cause) {
    throw libraryFailure('catalog.json is not valid JSON', cause)
  }
  const parsed = catalogSchema.safeParse(json)
  if (!parsed.success) throw libraryFailure('catalog.json has an unexpected shape')
  return { dir, models: parsed.data.models }
}

export function demoModelPath(library: DemoLibrary, model: DemoModel): string {
  return path.join(library.dir, 'models', `${model.slug}.glb`)
}

/** FNV-1a, 32 bit */
function stableHash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const KANA = /[\u3040-\u30ff]/

/**
 * English keywords match whole words, Chinese and Japanese ones substrings. Longer keywords score higher.
 * A Japanese keyword of one kanji ("机", "木") counts when the prompt has kana or is that keyword.
 */
function score(model: DemoModel, prompt: string): number {
  const lower = prompt.toLowerCase()
  let total = 0
  const english = [...model.keywords.en, model.name.en, model.slug.replace(/-/g, ' ')]
  for (const keyword of new Set(english.map((k) => k.trim().toLowerCase()).filter((k) => k !== ''))) {
    if (new RegExp(`(^|[^a-z0-9])${escapeRegExp(keyword)}(s|es)?($|[^a-z0-9])`).test(lower)) total += keyword.length
  }
  const japanese = model.keywords.ja.filter((k) => k.length > 1 || KANA.test(prompt) || k === prompt.trim())
  for (const keyword of new Set([...model.keywords.zh, ...japanese, model.name.zh, model.name.ja].map((k) => k.trim()).filter((k) => k !== ''))) {
    if (prompt.includes(keyword)) total += keyword.length * 2
  }
  return total
}

export interface DemoPick {
  prompt: string | null
  assetType: string | null
  seedKey: string
}

function isAssetTypeId(value: string): value is AssetTypeId {
  return (ASSET_TYPE_IDS as readonly string[]).includes(value)
}

/** Best keyword match, then asset type, its gallery category, any low-poly row. The seed key breaks ties. */
export function pickDemoModel(library: DemoLibrary, pick: DemoPick): DemoModel {
  const all = library.models
  let candidates: DemoModel[] = []

  if (pick.prompt !== null && pick.prompt.trim() !== '') {
    const scored = all.map((model) => ({ model, score: score(model, pick.prompt as string) }))
    const best = Math.max(...scored.map((s) => s.score))
    if (best > 0) candidates = scored.filter((s) => s.score === best).map((s) => s.model)
  }
  const light = all.filter((m) => m.tier !== 'highpoly')
  if (candidates.length === 0 && pick.assetType !== null) {
    candidates = light.filter((m) => m.assetType === pick.assetType)
    if (candidates.length === 0 && isAssetTypeId(pick.assetType)) {
      const category = ASSET_TYPE_CATEGORY[pick.assetType]
      candidates = light.filter((m) => m.category === category)
    }
  }
  if (candidates.length === 0) candidates = light.length > 0 ? light : all
  const sorted = [...candidates].sort((a, b) => a.slug.localeCompare(b.slug))
  const chosen = sorted[stableHash(pick.seedKey) % sorted.length]
  return chosen ?? (all[0] as DemoModel)
}
