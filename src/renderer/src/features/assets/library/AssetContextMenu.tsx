import { ArchiveRestore, Box, Download, FolderInput, FolderPlus, FolderSymlink, Info, Layers, Send, SlidersHorizontal, Star, StarOff, Tags, Trash2 } from 'lucide-react'
import type { Asset, FolderList } from '@shared/domain/asset'
import { useFormat, useTranslation } from '@/i18n'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/ui'
import { folderDisplayName, sharedFolderOf } from '../folders'
import { CATEGORY_IDS } from '../model'
import type { SelectionCommands } from './SelectionBar'
import { LIBRARY_LIST_ID } from './windowing'

export interface AssetContextMenuProps {
  assets: readonly Asset[]
  pending?: boolean
  trash: boolean
  folders: FolderList | null
  commands: SelectionCommands
  onReturnFocus: () => void
}

export function AssetContextMenu({ assets, pending = false, trash, folders, commands, onReturnFocus }: AssetContextMenuProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const count = assets.length
  const single = count === 1 ? assets[0] : undefined
  const allFavourite = count > 0 && assets.every((asset) => asset.favourite)
  const category = count > 0 && assets.every((asset) => asset.category === assets[0]?.category) ? assets[0]?.category : undefined
  const shared = sharedFolderOf(assets)

  return (
    <ContextMenuContent
      className="min-w-52"
      data-asset-menu
      aria-labelledby={LIBRARY_LIST_ID}
      onCloseAutoFocus={(event) => {
        // returning focus now would close a dialog the command opened
        event.preventDefault()
        onReturnFocus()
      }}
    >
      {count > 1 && <ContextMenuLabel>{t('selection.count', { count, formatted: f.number(count) })}</ContextMenuLabel>}
      {single !== undefined && (
        <ContextMenuItem disabled={pending} icon={<Info aria-hidden />} shortcut="Enter" onSelect={commands.details}>
          {t('selection.details')}
        </ContextMenuItem>
      )}
      {trash ? (
        <>
          <ContextMenuItem disabled={pending} icon={<ArchiveRestore aria-hidden />} onSelect={commands.restore}>
            {t('selection.restore')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={pending} danger icon={<Trash2 aria-hidden />} shortcut="Del" onSelect={commands.deleteForever}>
            {t('selection.deleteForever')}
          </ContextMenuItem>
        </>
      ) : (
        <>
          {single !== undefined && (
            <ContextMenuItem disabled={pending} icon={<Box aria-hidden />} onSelect={commands.openInWorkspace}>
              {t('selection.open')}
            </ContextMenuItem>
          )}
          {single !== undefined && single.batchId !== null && (
            <ContextMenuItem disabled={pending} icon={<Layers aria-hidden />} onSelect={commands.sameBatch}>
              {t('selection.sameBatch')}
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem disabled={pending} icon={<Send aria-hidden />} onSelect={commands.send}>
            {t('selection.send')}
          </ContextMenuItem>
          <ContextMenuItem disabled={pending} icon={<Download aria-hidden />} onSelect={commands.exportModels}>
            {t('selection.export')}
          </ContextMenuItem>
          <ContextMenuItem disabled={pending} icon={<SlidersHorizontal aria-hidden />} onSelect={commands.postprocess}>
            {t('selection.postprocess')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={pending} icon={allFavourite ? <StarOff aria-hidden /> : <Star aria-hidden />} onSelect={() => commands.setFavourite(!allFavourite)}>
            {t(allFavourite ? 'selection.unfavourite' : 'selection.favourite')}
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={pending} icon={<FolderInput aria-hidden />}>
              {t('selection.category')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-36">
              <ContextMenuRadioGroup value={category ?? ''}>
                {CATEGORY_IDS.map((id) => (
                  <ContextMenuRadioItem key={id} value={id} onSelect={() => commands.setCategory(id)}>
                    {tc(`category.${id}`)}
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger disabled={pending} icon={<FolderSymlink aria-hidden />}>
              {t('folders.moveTo')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              <ContextMenuRadioGroup value={shared}>
                {(folders?.folders ?? []).map((folder) => (
                  <ContextMenuRadioItem key={folder.id} value={folder.id} onSelect={() => commands.moveTo(folder.id)}>
                    {folderDisplayName(folder, tc)}
                  </ContextMenuRadioItem>
                ))}
                <ContextMenuRadioItem value="inbox" onSelect={() => commands.moveTo(null)}>
                  {tc('folder.inbox')}
                </ContextMenuRadioItem>
              </ContextMenuRadioGroup>
              <ContextMenuSeparator />
              <ContextMenuItem disabled={pending} icon={<FolderPlus aria-hidden />} onSelect={commands.newFolderWith}>
                {t('folders.newWith')}
              </ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem disabled={pending} icon={<Tags aria-hidden />} onSelect={commands.addTags}>
            {t('selection.tags')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={pending} danger icon={<Trash2 aria-hidden />} shortcut="Del" onSelect={commands.trash}>
            {t('selection.trash')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )
}
