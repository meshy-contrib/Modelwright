import { useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArchiveRestore, Box, Download, FolderInput, FolderPlus, FolderSymlink, Send, SlidersHorizontal, Star, StarOff, Tags, Trash2, X } from 'lucide-react'
import type { Asset, AssetCategory, FolderList } from '@shared/domain/asset'
import type { FolderId } from '@shared/common'
import { useFormat, useLocale, useTranslation } from '@/i18n'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, Spinner, Tooltip, cn } from '@/ui'
import { folderDisplayName } from '../folders'
import { CATEGORY_IDS } from '../model'

export interface SelectionCommands {
  send: () => void
  exportModels: () => void
  postprocess: () => void
  setFavourite: (favourite: boolean) => void
  setCategory: (category: AssetCategory) => void
  addTags: () => void
  /** null = 未归类 */
  moveTo: (folderId: FolderId | null) => void
  newFolderWith: () => void
  trash: () => void
  openInWorkspace: () => void
  details: () => void
  sameBatch: () => void
  restore: () => void
  deleteForever: () => void
  clear: () => void
}

export interface SelectionBarProps {
  assets: readonly Asset[]
  /** Selection still loading, actions disabled. */
  pending?: boolean
  trash: boolean
  /** px, 0 = not measured */
  available: number
  folders: FolderList | null
  commands: SelectionCommands
}

const MARGIN = 16

function Divider() {
  return <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line-strong/70" />
}

/** Buttons show labels when the bar fits, else icons. The labelled width is measured once per variant. */
export function SelectionBar({ assets, pending = false, trash, available, folders, commands }: SelectionBarProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const locale = useLocale()
  const count = assets.length
  const allFavourite = assets.every((asset) => asset.favourite)

  const variant = `${locale}|${trash ? 'bin' : 'library'}|${count === 1 ? 'one' : 'many'}|${allFavourite ? 'starred' : 'plain'}|${String(count).length}`
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({})
  const bar = useRef<HTMLDivElement>(null)
  const room = available - MARGIN * 2
  const needed = widths[variant]
  // first render with labels, the layout effect corrects it before paint
  const compact = needed !== undefined && available > 0 && needed > room
  useLayoutEffect(() => {
    const element = bar.current
    if (compact || element === null) return
    const width = Math.ceil(element.scrollWidth + (element.offsetWidth - element.clientWidth))
    setWidths((known) => (known[variant] === width ? known : { ...known, [variant]: width }))
  }, [variant, compact, count])

  if (count === 0) return null

  const action = (key: string, label: string, icon: ReactNode, onClick: () => void, options: { danger?: boolean; primary?: boolean; shortcut?: string } = {}): ReactNode =>
    compact ? (
      <IconButton key={key} size="sm" label={label} shortcut={options.shortcut} variant={options.danger ? 'danger' : 'ghost'} disabled={pending} onClick={onClick}>
        {icon}
      </IconButton>
    ) : (
      <Tooltip key={key} content={options.shortcut !== undefined ? label : null} shortcut={options.shortcut}>
        <Button
          size="sm"
          variant={options.primary ? 'primary' : 'ghost'}
          leadingIcon={icon}
          disabled={pending}
          className={cn(options.danger && 'text-danger live:hover:bg-danger/15 live:hover:text-danger [&_svg]:text-danger')}
          onClick={onClick}
        >
          {label}
        </Button>
      </Tooltip>
    )

  return (
    <div className="absolute bottom-4 left-1/2 z-20 w-max max-w-[calc(100%-32px)] -translate-x-1/2">
      <div
        ref={bar}
        role="toolbar"
        aria-label={t('selection.count', { count, formatted: f.number(count) })}
        className="flex max-w-full items-center gap-1 overflow-hidden rounded-md border border-line-strong bg-elevated/95 p-1 shadow-toolbar backdrop-blur-md"
      >
        <span className="flex shrink-0 items-center gap-1.5 pr-1.5 pl-2 text-sm whitespace-nowrap text-fg tabular-nums" aria-live="polite" aria-busy={pending || undefined}>
          {pending && <Spinner size="sm" className="text-subtle" />}
          {t('selection.count', { count, formatted: f.number(count) })}
        </span>
        <Divider />
        {trash ? (
          <>
            {action('restore', t('selection.restore'), <ArchiveRestore aria-hidden />, commands.restore, { primary: !compact })}
            {action('delete', t('selection.deleteForever'), <Trash2 aria-hidden />, commands.deleteForever, { danger: true, shortcut: 'Del' })}
          </>
        ) : (
          <>
            {action('send', t('selection.send'), <Send aria-hidden />, commands.send, { primary: !compact })}
            {action('export', t('selection.export'), <Download aria-hidden />, commands.exportModels)}
            {action('postprocess', t('selection.postprocess'), <SlidersHorizontal aria-hidden />, commands.postprocess)}
            <Divider />
            {action(
              'favourite',
              t(allFavourite ? 'selection.unfavourite' : 'selection.favourite'),
              allFavourite ? <StarOff aria-hidden /> : <Star aria-hidden />,
              () => commands.setFavourite(!allFavourite)
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {compact ? (
                  <IconButton size="sm" label={t('selection.category')} disabled={pending}>
                    <FolderInput aria-hidden />
                  </IconButton>
                ) : (
                  <Button size="sm" variant="ghost" leadingIcon={<FolderInput aria-hidden />} disabled={pending}>
                    {t('selection.category')}
                  </Button>
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="center" className="min-w-36">
                {CATEGORY_IDS.map((category) => (
                  <DropdownMenuItem key={category} onSelect={() => commands.setCategory(category)}>
                    {tc(`category.${category}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {compact ? (
                  <IconButton size="sm" label={t('folders.moveTo')} disabled={pending}>
                    <FolderSymlink aria-hidden />
                  </IconButton>
                ) : (
                  <Button size="sm" variant="ghost" leadingIcon={<FolderSymlink aria-hidden />} disabled={pending}>
                    {t('folders.moveTo')}
                  </Button>
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="center" className="min-w-44">
                {(folders?.folders ?? []).map((folder) => (
                  <DropdownMenuItem key={folder.id} onSelect={() => commands.moveTo(folder.id)}>
                    {folderDisplayName(folder, tc)}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuItem onSelect={() => commands.moveTo(null)}>
                  {tc('folder.inbox')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem icon={<FolderPlus aria-hidden />} onSelect={commands.newFolderWith}>
                  {t('folders.newWith')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {action('tags', t('selection.tags'), <Tags aria-hidden />, commands.addTags)}
            {count === 1 && (
              <>
                <Divider />
                {action('open', t('selection.open'), <Box aria-hidden />, commands.openInWorkspace)}
              </>
            )}
            <Divider />
            {action('trash', t('selection.trash'), <Trash2 aria-hidden />, commands.trash, { danger: true, shortcut: 'Del' })}
          </>
        )}
        <Divider />
        <Tooltip content={t('selection.clear')} shortcut="Esc">
          <button
            type="button"
            aria-label={t('selection.clear')}
            className="flex size-7 shrink-0 cursor-default items-center justify-center rounded-sm text-subtle transition-colors duration-150 hover:bg-hover hover:text-fg"
            onClick={commands.clear}
          >
            <X aria-hidden className="size-4" />
          </button>
        </Tooltip>
      </div>
    </div>
  )
}
