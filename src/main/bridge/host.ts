// Library page, thumbnails and the "导入到当前项目" button of the plugin window.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AppFailure, appError, isId } from '@shared/common'
import type { Logger } from '@shared/common'
import { BRIDGE_DISCOVERY_DIR } from '@shared/bridge/protocol'
import type { LibraryItem, LibraryPage } from '@shared/bridge/protocol'
import { VERSION_FILES, versionDir } from '@shared/domain/asset'
import type { ConnectedEditor } from '@shared/domain/engine'
import type { JobEngine } from '../core/jobs/types'
import type { Library } from '../core/library/types'
import type { UnityService } from '../core/unity/types'
import type { SettingsStore } from '../settings/types'
import type { BridgeHost } from './types'

export interface BridgeHostDeps {
  appVersion: string
  bundledPluginVersion: string
  minPluginVersion: string
  log: Logger
  services: () => {
    library: Library
    unity: Pick<UnityService, 'deliveredAssetIds'>
    jobs: Pick<JobEngine, 'create'>
    settings: SettingsStore
  }
}

export function defaultDiscoveryDir(): string {
  return path.join(os.homedir(), BRIDGE_DISCOVERY_DIR)
}

/** Unity's Texture2D.LoadImage reads PNG and JPG only. */
async function webpToPng(webp: Uint8Array): Promise<Uint8Array> {
  // native module, loaded on first use
  const { default: sharp } = await import('sharp')
  return sharp(webp).png().toBuffer()
}

export function createBridgeHost(deps: BridgeHostDeps): BridgeHost {
  return {
    appVersion: deps.appVersion,
    bundledPluginVersion: deps.bundledPluginVersion,
    minPluginVersion: deps.minPluginVersion,

    async listLibrary(query: string, offset: number, limit: number, editor: ConnectedEditor | null): Promise<LibraryPage> {
      const { library, unity } = deps.services()
      const text = query.trim()
      const page = library.query({
        text: text.length > 0 ? text : null,
        categories: null,
        textured: null,
        rigged: null,
        favourite: null,
        maxTriangles: null,
        provider: null,
        batchId: null,
        trash: 'exclude',
        sort: 'created_desc',
        offset,
        limit
      })
      const delivered = editor === null ? new Set<string>() : unity.deliveredAssetIds(editor.projectPath)
      const items: LibraryItem[] = page.items.map((asset) => ({
        id: asset.id,
        name: asset.name,
        kind: asset.kind,
        thumbnailPath: asset.thumbnailUrl === null ? '' : `/v1/library/${encodeURIComponent(asset.id)}/thumbnail`,
        createdAt: asset.createdAt,
        triangles: asset.triangles ?? 0,
        delivered: delivered.has(asset.id)
      }))
      return { items, total: page.total }
    },

    async readThumbnailPng(assetId: string): Promise<Uint8Array | null> {
      if (!isId('ast', assetId)) return null
      const { library } = deps.services()
      const asset = library.getAsset(assetId)
      if (asset === null || asset.thumbnailUrl === null) return null
      let webp: Buffer
      try {
        webp = await fs.promises.readFile(library.abs(`${versionDir(asset.id, asset.currentVersionId)}/${VERSION_FILES.thumbnail}`))
      } catch {
        return null
      }
      try {
        return await webpToPng(webp)
      } catch (e) {
        deps.log.warn('bridge: thumbnail could not be converted to PNG', { assetId, error: e instanceof Error ? e.message : String(e) })
        return null
      }
    },

    async requestDelivery(editor: ConnectedEditor, assetId: string, placeInScene: boolean): Promise<void> {
      if (!isId('ast', assetId)) {
        throw new AppFailure(appError('validation', 'The asset ID is not valid', { messageZh: '资产 ID 无效', messageJa: 'アセット ID が無効です' }))
      }
      const { library, jobs, settings } = deps.services()
      const asset = library.getAsset(assetId)
      if (asset === null || asset.deletedAt !== null) {
        throw new AppFailure(appError('not_found', 'This asset does not exist or was deleted', { messageZh: '该资产不存在或已被删除', messageJa: 'このアセットは存在しないか、削除されています' }))
      }
      await jobs.create({
        kind: 'deliver',
        versionId: asset.currentVersionId,
        stage: { projectPath: editor.projectPath, options: { ...settings.get().unity.delivery, placeInScene } },
        formatChoice: null
      })
    }
  }
}
