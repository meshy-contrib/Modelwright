import type { AssetId, FolderId } from '@shared/common'
import type { Asset, Folder } from '@shared/domain/asset'

/** Drag payload: JSON list of asset ids. */
export const ASSET_DRAG_TYPE = 'application/x-modelwright-assets'

export function assetIdsOfDrag(transfer: DataTransfer): AssetId[] | null {
  return isAssetDrag(transfer) ? (JSON.parse(transfer.getData(ASSET_DRAG_TYPE)) as AssetId[]) : null
}

/** Works in `dragover`, where the data is not readable yet. */
export function isAssetDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes(ASSET_DRAG_TYPE)
}

export function isFileDrag(transfer: DataTransfer): boolean {
  return transfer.types.includes('Files')
}

/** System folders use the app's label until renamed. */
export function folderDisplayName(folder: Pick<Folder, 'name' | 'system'>, label: (key: 'folder.general' | 'folder.inbox') => string): string {
  if (folder.name !== null) return folder.name
  return label('folder.general')
}

/** `'inbox'` = in no folder, `''` = mixed. */
export function sharedFolderOf(assets: readonly Pick<Asset, 'folderId'>[]): FolderId | 'inbox' | '' {
  if (assets.length === 0) return ''
  const first = assets[0]!.folderId
  for (const asset of assets) if (asset.folderId !== first) return ''
  return first ?? 'inbox'
}
