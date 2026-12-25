// Library on a real temp directory with a real database file.

import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { AssetId, BatchId, Clock, FolderId, ImageId, Locale, Logger, VersionId } from '@shared/common'
import { newId } from '@shared/common'
import type {
  AssetCategory,
  AssetFlags,
  AssetKind,
  AssetOrigin,
  AssetVersion,
  LibraryChangeReason,
  MeshStats,
  VersionProvenance
} from '@shared/domain/asset'
import type { Delivery, DeliveryStatus } from '@shared/domain/engine'
import type { Model3dProviderId } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import { createLibrary } from '@main/core/library'
import type { Library, StagedFile } from '@main/core/library/types'
import { createDeliveryStore } from '@main/core/unity/store'
import { openDb } from '@main/db'
import type { Db } from '@main/db/types'
import { testLogger } from '../infra/helpers'

export interface Harness {
  base: string
  libraryRoot(): string
  db: Db
  library: Library
  /** `now()` ticks 1 ms per read, so timestamps are distinct. `sleep()` never ends. */
  clock: Clock
  log: Logger
  changes: Array<{ assetIds: AssetId[]; versionIds: VersionId[]; reason: LibraryChangeReason }>
  dispose(): Promise<void>
}

export async function createHarness(language: () => Locale = () => 'zh-CN'): Promise<Harness> {
  const base = await mkdtemp(path.join(tmpdir(), 'modelwright-lib-'))
  const libraryRoot = path.join(base, 'library')
  const db = openDb(path.join(base, 'data', 'modelwright.db'))
  let now = Date.parse('2026-10-04T08:00:00.000Z')
  const clock: Clock = { now: () => now++, sleep: () => new Promise(() => undefined) }
  const log = testLogger()
  const library = createLibrary({
    db,
    log,
    clock,
    ids: { next: (prefix) => newId(prefix, clock.now()) },
    settings: {
      get: () => ({ libraryRoot, language: language() }) as AppSettings,
      setLibraryRoot: () => Promise.reject(new Error('not faked'))
    },
    mesh: () => null,
    jobs: () => null,
    providers: () => null
  })
  const changes: Harness['changes'] = []
  library.onChanged((change) => changes.push(change))
  return {
    base,
    libraryRoot: () => libraryRoot,
    db,
    library,
    clock,
    log,
    changes,
    async dispose() {
      db.close()
      await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  }
}

export const NO_FLAGS: AssetFlags = {
  textured: false,
  pbr: false,
  rigged: false,
  animated: false,
  quad: false,
  lods: false,
  collider: false,
  postprocessed: false
}

function statsWith(triangles: number): MeshStats {
  return {
    triangles,
    vertices: Math.ceil(triangles * 0.6),
    drawCalls: 1,
    maxMeshVertices: Math.ceil(triangles * 0.6),
    lodTriangles: [triangles],
    colliderNodes: [],
    uv0: { present: true, outOfRangeShare: 0 },
    polygons: null,
    measuredBy: 'pipeline',
    meshes: 1,
    materials: 1,
    textures: [],
    bboxMin: [-0.5, 0, -0.5],
    bboxMax: [0.5, 1, 0.5],
    size: [1, 1, 1],
    hasSkin: false,
    bones: 0,
    maxInfluences: 0,
    animations: 0,
    fileBytes: 1000
  }
}

interface AddVersionOptions {
  assetId?: AssetId | null
  name?: string
  slug?: string
  category?: AssetCategory
  tags?: string[]
  origin?: AssetOrigin
  provider?: Model3dProviderId | null
  prompt?: string | null
  batchId?: BatchId | null
  parentId?: VersionId | null
  files?: Array<{ name: string; role: StagedFile['role']; content?: string | Uint8Array }>
  flags?: Partial<AssetFlags>
  kind?: AssetKind
  triangles?: number | null
  provenance?: VersionProvenance | null
  inputImageIds?: ImageId[]
  /** `NewAssetFields.folderId`, absent = by provenance */
  folderId?: FolderId | null
}

let fileCounter = 0

export async function addVersion(h: Harness, options: AddVersionOptions = {}): Promise<AssetVersion> {
  const staged = await h.library.beginVersion(options.assetId ?? null)
  const files = options.files ?? [{ name: 'model.glb', role: 'model' as const }]
  for (const file of files) {
    const target = path.join(staged.dir, ...file.name.split('/'))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, file.content ?? `bytes-${fileCounter++}-of-${file.name}`)
  }
  const name = options.name ?? 'Rock'
  return h.library.commitVersion({
    staged,
    asset: staged.newAsset
      ? {
          name,
          slug: options.slug ?? name,
          category: options.category ?? 'prop',
          assetType: null,
          tags: options.tags ?? [],
          origin: options.origin ?? 'text',
          provider: options.provider === undefined ? 'demo' : options.provider,
          prompt: options.prompt === undefined ? null : options.prompt,
          batchId: options.batchId ?? null,
          ...(options.folderId === undefined ? {} : { folderId: options.folderId })
        }
      : null,
    parentId: options.parentId ?? null,
    op: staged.newAsset ? 'generate' : 'postprocess',
    jobId: null,
    provenance: options.provenance ?? null,
    recipe: { kind: 'import', fileName: 'model.glb' },
    prompt: options.prompt ?? null,
    inputImageIds: options.inputImageIds ?? [],
    preset: null,
    files: files.map((f) => ({ role: f.role, name: f.name, label: null })),
    kind: options.kind ?? 'static',
    flags: { ...NO_FLAGS, ...options.flags },
    stats: options.triangles === undefined || options.triangles === null ? null : statsWith(options.triangles),
    quality: null,
    pipeline: null,
    makeCurrent: true
  })
}

export function recordDelivery(h: Harness, assetId: AssetId, versionId: VersionId, status: DeliveryStatus = 'imported'): void {
  const id = newId('dlv', h.clock.now())
  const at = new Date(h.clock.now()).toISOString()
  createDeliveryStore(h.db).save({ id, assetId, versionId, projectPath: 'C:\\Games\\Tower', status, targetDir: 'Assets/Modelwright/X', createdAt: at, updatedAt: at } as Delivery, '')
}

/** The library checks the container magic only. */
export function fakeWebp(tag: string): Uint8Array {
  const payload = Buffer.from(`VP8 ${tag}`)
  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(4 + payload.length, 4)
  header.write('WEBP', 8, 'ascii')
  return new Uint8Array(Buffer.concat([header, payload]))
}

export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort()
}

export async function failureKind(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (thrown) {
    const error = (thrown as { error?: { kind?: string } }).error
    if (error?.kind) return error.kind
    return thrown instanceof Error ? thrown.name : String(thrown)
  }
  return 'no error'
}
