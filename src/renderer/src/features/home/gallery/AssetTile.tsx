import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentType, PointerEvent, ReactNode } from 'react'
import { Download, Ellipsis, FolderSymlink, Send, SquareArrowOutUpRight, Star } from 'lucide-react'
import { useNavigate } from 'react-router'
import { clamp } from '@shared/common'
import type { FolderId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import { FlagBadges, GradeBadge, SampleBadge, useGradeQualifier } from '@/features/assets/components'
import { folderDisplayName } from '@/features/assets/folders'
import { AssetThumb } from '@/features/common'
import { openExport, openSendToUnity } from '@/features/dialogs'
import { TURNTABLE_SHEET, turntableFramePosition } from '@/features/thumbnailer'
import { useFormat, useTranslation } from '@/i18n'
import { resolveAssetUrl } from '@/lib/asset-url'
import { workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useFolders, useLibraryStore } from '@/stores'
import {
  Card,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Tooltip,
  cn
} from '@/ui'

interface MenuItemProps {
  icon?: ReactNode
  onSelect?: (event: Event) => void
  children?: ReactNode
}

interface SubParts {
  Sub: ComponentType<{ children?: ReactNode }>
  SubTrigger: ComponentType<{ icon?: ReactNode; children?: ReactNode }>
  SubContent: ComponentType<{ className?: string; children?: ReactNode }>
  RadioGroup: ComponentType<{ value?: string; children?: ReactNode }>
  RadioItem: ComponentType<{ value: string; onSelect?: (event: Event) => void; children?: ReactNode }>
}

const CONTEXT_SUB: SubParts = {
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem
}
const DROPDOWN_SUB: SubParts = {
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem
}

/** Moving across the tile turns the model once. */
function useHoverSpin(sheetUrl: string | null): {
  frame: number | null
  handlers: { onPointerEnter: (event: PointerEvent<HTMLElement>) => void; onPointerMove: (event: PointerEvent<HTMLElement>) => void; onPointerLeave: () => void }
} {
  const [frame, setFrame] = useState<number | null>(null)
  const state = useRef<{ startX: number; ready: boolean; loader: HTMLImageElement | null }>({ startX: 0, ready: false, loader: null })

  const stop = (): void => {
    const loader = state.current.loader
    if (loader !== null) loader.onload = null
    state.current = { startX: 0, ready: false, loader: null }
    setFrame(null)
  }
  useEffect(
    () => () => {
      const loader = state.current.loader
      if (loader !== null) loader.onload = null
    },
    []
  )

  return {
    frame,
    handlers: {
      onPointerEnter: (event) => {
        if (sheetUrl === null || event.pointerType === 'touch') return
        const loader = new Image()
        state.current = { startX: event.clientX, ready: false, loader }
        loader.onload = () => {
          state.current.ready = true
          setFrame(0)
        }
        loader.src = sheetUrl
      },
      onPointerMove: (event) => {
        if (!state.current.ready) return
        const width = event.currentTarget.getBoundingClientRect().width
        if (width <= 0) return
        const turn = clamp((event.clientX - state.current.startX) / width, -1, 1)
        const next = Math.round(turn * TURNTABLE_SHEET.frames)
        setFrame((current) => (current === next ? current : next))
      },
      onPointerLeave: stop
    }
  }
}

export interface AssetTileProps {
  asset: Asset
}

export function AssetTile({ asset }: AssetTileProps) {
  const { t } = useTranslation('home')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const qualifier = useGradeQualifier()
  const { list: folderList } = useFolders()
  const navigate = useNavigate()
  const id = useId()
  const sheetUrl = resolveAssetUrl(asset.turntableUrl)
  const spin = useHoverSpin(sheetUrl)

  // assembled models open on the 组装台
  const open = (): void => void navigate(workspacePath({ assetId: asset.id, module: asset.tags.includes(ASSEMBLED_ASSET_TAG) && asset.kind === 'static' ? 'assemble' : null }))
  const toggleFavourite = (): void => {
    useLibraryStore
      .getState()
      .updateAsset(asset.id, { favourite: !asset.favourite })
      .catch((thrown: unknown) => presentError(thrown, { title: t('gallery.favouriteFailed') }))
  }

  const moveTo = (target: FolderId | null): void => {
    useLibraryStore
      .getState()
      .moveToFolder([asset.id], target)
      .catch((thrown: unknown) => presentError(thrown, { title: t('gallery.moveFailed') }))
  }
  const menu = (Item: ComponentType<MenuItemProps>, Separator: ComponentType, S: SubParts): ReactNode => (
    <>
      <Item icon={<SquareArrowOutUpRight aria-hidden />} onSelect={open}>
        {t('gallery.menu.open')}
      </Item>
      <Item icon={<Send aria-hidden />} onSelect={() => openSendToUnity([asset.currentVersionId])}>
        {t('gallery.menu.send')}
      </Item>
      <Item icon={<Download aria-hidden />} onSelect={() => openExport([asset.currentVersionId])}>
        {t('gallery.menu.export')}
      </Item>
      <Separator />
      <Item icon={<Star aria-hidden />} onSelect={toggleFavourite}>
        {t(asset.favourite ? 'common:asset.unfavourite' : 'common:asset.favourite')}
      </Item>
      <Separator />
      <S.Sub>
        <S.SubTrigger icon={<FolderSymlink aria-hidden />}>{t('gallery.menu.moveTo')}</S.SubTrigger>
        <S.SubContent className="min-w-44">
          <S.RadioGroup value={asset.folderId ?? 'inbox'}>
            {(folderList?.folders ?? []).map((folder) => (
              <S.RadioItem key={folder.id} value={folder.id} onSelect={() => moveTo(folder.id)}>
                {folderDisplayName(folder, tc)}
              </S.RadioItem>
            ))}
            <S.RadioItem value="inbox" onSelect={() => moveTo(null)}>
              {tc('folder.inbox')}
            </S.RadioItem>
          </S.RadioGroup>
        </S.SubContent>
      </S.Sub>
    </>
  )

  const position = spin.frame !== null ? turntableFramePosition(spin.frame) : null

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Card
          id={id}
          interactive
          onClick={open}
          aria-label={asset.name}
          className="group/tile overflow-hidden"
          {...spin.handlers}
        >
          <div className="relative aspect-square w-full bg-raised">
            <AssetThumb asset={asset} caption alt="" size={0} className="rounded-none border-0 bg-transparent" style={{ width: '100%', height: '100%' }} />
            {position !== null && sheetUrl !== null && (
              <span
                aria-hidden
                className="absolute inset-0 bg-raised bg-no-repeat"
                style={{ backgroundImage: `url("${sheetUrl}")`, backgroundSize: `${TURNTABLE_SHEET.columns * 100}% ${TURNTABLE_SHEET.rows * 100}%`, backgroundPosition: `${position.x}% ${position.y}%` }}
              />
            )}
            <div
              className={cn(
                'absolute top-1 right-1 flex items-center gap-0.5 rounded-sm bg-surface/70 opacity-0 backdrop-blur-sm transition-opacity duration-150',
                'group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 has-[[aria-expanded=true]]:opacity-100',
                asset.favourite && 'opacity-100'
              )}
            >
              <IconButton
                label={t(asset.favourite ? 'common:asset.unfavourite' : 'common:asset.favourite')}
                size="xs"
                active={asset.favourite}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleFavourite()
                }}
              >
                <Star aria-hidden className={asset.favourite ? 'fill-current' : undefined} />
              </IconButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton label={t('gallery.menu.more')} size="xs" tooltip={false} onClick={(event) => event.stopPropagation()}>
                    <Ellipsis aria-hidden />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44" onClick={(event) => event.stopPropagation()}>
                  {menu(DropdownMenuItem, DropdownMenuSeparator, DROPDOWN_SUB)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <span className="absolute inset-x-1.5 bottom-1.5 flex items-end justify-between gap-1.5">
              <span className="flex shrink-0 items-end gap-1">
                <GradeBadge grade={asset.grade} hideUngraded qualifier={qualifier(asset.gradeScope)} className="shadow-control" />
                {asset.sample === true && <SampleBadge variant="overlay" />}
              </span>
              <FlagBadges flags={asset.flags} variant="overlay" align="end" className="flex-1" />
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-0.5 border-t border-line px-2.5 py-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 flex-1 truncate text-base text-fg" title={asset.name}>
                {asset.name}
              </span>
              {asset.deliveryCount > 0 && (
                <Tooltip content={t('gallery.delivered', { count: asset.deliveryCount })}>
                  <Send role="img" aria-label={t('gallery.delivered', { count: asset.deliveryCount })} className="size-3 shrink-0 text-cyan" />
                </Tooltip>
              )}
            </span>
            <span className="truncate text-xs text-subtle tabular-nums">
              {t(`common:category.${asset.category}`)}
              {asset.triangles !== null && ` · ${t('gallery.triangles', { amount: f.compact(asset.triangles) })}`}
            </span>
          </div>
        </Card>
      </ContextMenuTrigger>
      <ContextMenuContent aria-labelledby={id} className="min-w-44">{menu(ContextMenuItem, ContextMenuSeparator, CONTEXT_SUB)}</ContextMenuContent>
    </ContextMenu>
  )
}
