// Folder cards above the library: 全部, 「通用」, the user's folders, 未归类.
import { useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Ellipsis, FolderOpen, FolderPlus, Folder as FolderIcon, Image as ImageIcon, Inbox, Pencil, Trash2 } from 'lucide-react'
import type { AssetId, FolderId } from '@shared/common'
import type { Folder, FolderList } from '@shared/domain/asset'
import { Thumb } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, cn } from '@/ui'
import { assetIdsOfDrag, folderDisplayName, isAssetDrag, isFileDrag } from '../folders'

/** Absent on the home page. */
export interface FolderStripActions {
  onCreate: () => void
  onRename: (folder: Folder) => void
  onCover: (folder: Folder) => void
  onMove: (folder: Folder, direction: -1 | 1) => void
  onDelete: (folder: Folder) => void
  /** null = 未归类 */
  onDropAssets: (target: FolderId | null, assetIds: AssetId[]) => void
  onDropFiles: (target: FolderId | null, files: File[]) => void
}

export interface FolderStripProps {
  list: FolderList | null
  total: number | null
  current: FolderId | 'inbox' | null
  onSelect: (folder: FolderId | 'inbox' | null) => void
  manage?: FolderStripActions | null
  className?: string
}

interface FolderCardProps {
  label: string
  count: number | null
  selected: boolean
  cover: string | null
  icon: ReactNode
  onSelect: () => void
  onDrop?: (transfer: DataTransfer) => void
  menu?: ReactNode
}

const canDrop = (transfer: DataTransfer): boolean => isAssetDrag(transfer) || isFileDrag(transfer)

function FolderCard({ label, count, selected, cover, icon, onSelect, onDrop, menu }: FolderCardProps) {
  const f = useFormat()
  const [over, setOver] = useState(false)
  const dropHandlers =
    onDrop === undefined
      ? {}
      : {
          onDragEnter: (event: DragEvent<HTMLElement>) => {
            if (!canDrop(event.dataTransfer)) return
            event.preventDefault()
            setOver(true)
          },
          onDragOver: (event: DragEvent<HTMLElement>) => {
            if (!canDrop(event.dataTransfer)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = isAssetDrag(event.dataTransfer) ? 'move' : 'copy'
          },
          onDragLeave: (event: DragEvent<HTMLElement>) => {
            // still over a child of the card
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
            setOver(false)
          },
          onDrop: (event: DragEvent<HTMLElement>) => {
            setOver(false)
            if (!canDrop(event.dataTransfer)) return
            event.preventDefault()
            onDrop(event.dataTransfer)
          }
        }
  return (
    <div className="group/folder relative shrink-0" {...dropHandlers}>
      <button
        type="button"
        aria-pressed={selected}
        className={cn(
          'flex h-[60px] w-[172px] cursor-default items-center gap-2.5 rounded-lg border px-2 text-left outline-none select-none',
          'transition-[border-color,background-color,box-shadow] duration-150 ease-out',
          'focus-visible:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-accent)]',
          selected ? 'border-accent bg-accent/10' : 'border-line bg-panel hover:border-line-strong hover:bg-elevated',
          over && 'border-accent bg-accent/15 shadow-[0_0_0_1px_var(--color-accent)]'
        )}
        onClick={onSelect}
      >
        <Thumb src={cover} alt="" icon={icon} size={44} fit="cover" className="shrink-0 rounded-md" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm text-fg" title={label}>
            {label}
          </span>
          {count !== null && (
            <span className="text-xs text-subtle tabular-nums">
              {f.number(count)}
            </span>
          )}
        </span>
      </button>
      {menu !== undefined && (
        <span
          className={cn(
            'absolute top-1 right-1 opacity-0 transition-opacity duration-100',
            'group-hover/folder:opacity-100 group-focus-within/folder:opacity-100 has-[[aria-expanded=true]]:opacity-100'
          )}
        >
          {menu}
        </span>
      )}
    </div>
  )
}

export function FolderStrip({ list, total, current, onSelect, manage = null, className }: FolderStripProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const folders = list?.folders ?? []
  const own = folders.filter((folder) => folder.system === null)

  const menuOf = (folder: Folder): ReactNode => {
    if (manage === null) return undefined
    const index = own.findIndex((entry) => entry.id === folder.id)
    const user = folder.system === null
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="xs" label={t('folders.menu.more')} tooltip={false} className="rounded-sm bg-surface/80 backdrop-blur-sm">
            <Ellipsis aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem icon={<FolderOpen aria-hidden />} onSelect={() => onSelect(folder.id)}>
            {t('folders.menu.open')}
          </DropdownMenuItem>
          <DropdownMenuItem icon={<Pencil aria-hidden />} onSelect={() => manage.onRename(folder)}>
            {t('folders.menu.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem icon={<ImageIcon aria-hidden />} onSelect={() => manage.onCover(folder)}>
            {t('folders.menu.cover')}
          </DropdownMenuItem>
          {user && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={<ArrowLeft aria-hidden />} disabled={index <= 0} onSelect={() => manage.onMove(folder, -1)}>
                {t('folders.menu.left')}
              </DropdownMenuItem>
              <DropdownMenuItem icon={<ArrowRight aria-hidden />} disabled={index === own.length - 1} onSelect={() => manage.onMove(folder, 1)}>
                {t('folders.menu.right')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem danger icon={<Trash2 aria-hidden />} onSelect={() => manage.onDelete(folder)}>
                {t('folders.menu.delete')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  const dropInto = (target: FolderId | null): FolderCardProps['onDrop'] =>
    manage === null
      ? undefined
      : (transfer) => {
          const ids = assetIdsOfDrag(transfer)
          if (ids !== null) manage.onDropAssets(target, ids)
          else manage.onDropFiles(target, Array.from(transfer.files))
        }

  const inbox = list?.inbox ?? 0
  return (
    <div className={cn('flex items-center gap-2 overflow-x-auto px-4 py-2.5', className)} role="group" aria-label={t('folders.label')}>
      <FolderCard
        label={tc('folder.all')}
        count={total}
        selected={current === null}
        cover={null}
        icon={<FolderOpen aria-hidden strokeWidth={1.5} />}
        onSelect={() => onSelect(null)}
      />
      {folders.map((folder) => (
        <FolderCard
          key={folder.id}
          label={folderDisplayName(folder, tc)}
          count={folder.count}
          selected={current === folder.id}
          cover={folder.coverUrl}
          icon={<FolderIcon aria-hidden strokeWidth={1.5} />}
          onSelect={() => onSelect(folder.id)}
          onDrop={dropInto(folder.id)}
          menu={menuOf(folder)}
        />
      ))}
      {(inbox > 0 || current === 'inbox') && (
        <FolderCard
          label={tc('folder.inbox')}
          count={inbox}
          selected={current === 'inbox'}
          cover={null}
          icon={<Inbox aria-hidden strokeWidth={1.5} />}
          onSelect={() => onSelect('inbox')}
          onDrop={dropInto(null)}
        />
      )}
      {manage !== null && (
        <Button variant="ghost" className="h-[60px] shrink-0 px-3" leadingIcon={<FolderPlus aria-hidden />} onClick={manage.onCreate}>
          {t('folders.new')}
        </Button>
      )}
    </div>
  )
}
