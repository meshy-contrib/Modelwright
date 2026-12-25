import { useEffect, useRef, useState } from 'react'
import { ArrowUpToLine, Columns2, Ellipsis, History, Pencil, Trash2 } from 'lucide-react'
import { gradeOf, gradeScopeOf } from '@shared/domain/asset'
import type { AssetVersion } from '@shared/domain/asset'
import { currentAfterDelete } from '@shared/domain/versionDelete'
import { SampleBadge } from '@/features/assets/components'
import { AssetThumb, ConfirmDialog } from '@/features/common'
import { useAsyncCallback } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useLibraryStore } from '@/stores'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Input,
  ScrollArea,
  Skeleton,
  cn,
  toast
} from '@/ui'
import { GradeBadge } from '../frame/GradeBadge'
import type { Shown } from '../frame/useShown'
import { useTextureMode } from '../panels/textureMode'
import { useWorkspace } from '../store'

interface RowProps {
  version: AssetVersion
  shown: Shown
  current: boolean
  active: boolean
  comparing: boolean
  last: boolean
  onDelete: (version: AssetVersion) => void
}

function VersionRow({ version, shown, current, active, comparing, last, onDelete }: RowProps) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const [editing, setEditing] = useState(false)
  const [label, setLabel] = useState(version.label ?? '')
  const setCompareVersion = useWorkspace((s) => s.setCompareVersion)
  const fixingColours = useTextureMode((s) => s.mode === 'repair' && s.engaged) && shown.module === 'texture'
  const row = useRef<HTMLLIElement>(null)
  const input = useRef<HTMLInputElement>(null)
  // The menu traps focus while open, the label field opens from `onCloseAutoFocus`.
  const wantsLabel = useRef(false)
  // guards against ending the edit twice (Enter, then blur)
  const open = useRef(false)
  // a click on a toast does not end the edit
  const pressedToast = useRef(false)

  useEffect(() => setLabel(version.label ?? ''), [version.label])

  const makeCurrent = useAsyncCallback(() => useLibraryStore.getState().setCurrentVersion(version.assetId, version.id), {
    onSuccess: () => toast.success(t('history.setCurrentDone', { index: version.index }), { id: 'history-current' }),
    onError: (error) => presentError(error, { title: t('history.setCurrentFailed') })
  })
  const rename = useAsyncCallback((next: string | null) => useLibraryStore.getState().labelVersion(version.id, next), {
    onError: (error) => {
      presentError(error, { title: t('history.labelFailed') })
      setLabel(version.label ?? '')
    }
  })

  const startLabel = (): void => {
    open.current = true
    setLabel(version.label ?? '')
    setEditing(true)
  }
  const endLabel = (save: boolean): void => {
    if (!open.current) return
    open.current = false
    setEditing(false)
    const next = label.trim()
    if (!save || next === (version.label ?? '')) {
      setLabel(version.label ?? '')
      return
    }
    void rename.run(next === '' ? null : next)
  }
  const latestEnd = useRef(endLabel)
  latestEnd.current = endLabel

  useEffect(() => {
    if (!editing) return
    const field = input.current
    if (field === null) return
    field.focus()
    field.select()
    // without focus (window in the background) there is no blur, so end the edit on a click elsewhere
    const onPointerDown = (event: PointerEvent): void => {
      pressedToast.current = event.target instanceof Element && event.target.closest('[data-toast-host]') !== null
      if (pressedToast.current || document.activeElement === field) return
      if (event.target instanceof Node && field.parentElement?.contains(event.target)) return
      latestEnd.current(true)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [editing])

  const endByKey = (save: boolean): void => {
    endLabel(save)
    row.current?.querySelector<HTMLElement>('[data-action="version-menu"]')?.focus()
  }

  const triangles = version.stats?.triangles ?? null
  const facts = [f.relativeTime(version.createdAt)]
  if (triangles !== null) facts.push(t('rail.assets.triangles', { value: f.compact(triangles) }))

  return (
    <li ref={row} className="relative flex gap-2.5 pb-3 pl-4">
      <span aria-hidden className="absolute top-0 bottom-0 left-[5px] w-px bg-line-strong/70" />
      <span aria-hidden className={cn('absolute top-[22px] left-0.5 size-[7px] rounded-full ring-2 ring-panel', current ? 'bg-accent' : 'bg-subtle')} />
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-2 rounded-md border p-2 transition-[background-color,border-color] duration-150 ease-out',
          active ? 'border-accent/50 bg-accent/10' : 'border-line bg-raised hover:border-line-strong'
        )}
      >
        <div className="flex min-w-0 items-start gap-1">
          <button type="button" className="flex min-w-0 flex-1 cursor-default items-center gap-2.5 rounded-sm text-left" aria-current={active ? 'true' : undefined} onClick={() => shown.open({ versionId: version.id })}>
            <AssetThumb asset={version} size={48} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="shrink-0 text-base font-semibold text-fg tabular-nums">{t('actionBar.version', { index: version.index })}</span>
                <span className="shrink-0 text-sm text-muted">
                  {t(`op.${version.op}`)}
                </span>
                {current && (
                  <Badge size="sm" tone="accent">
                    {t('history.current')}
                  </Badge>
                )}
                {comparing && (
                  <Badge size="sm" tone="cyan">
                    {t('history.comparing')}
                  </Badge>
                )}
                {version.sample === true && <SampleBadge />}
              </span>
              {version.label !== null && !editing && <span className="truncate text-sm text-fg">{version.label}</span>}
              <span className="flex items-center gap-1.5 text-xs text-subtle tabular-nums">
                <span className="truncate">{facts.join(' · ')}</span>
                <GradeBadge grade={gradeOf(version)} scope={gradeScopeOf(version.acceptance)} size="sm" />
              </span>
            </span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={tc('action.more')} size="xs" tooltip={false} className="-mt-0.5 -mr-0.5 shrink-0" data-action="version-menu">
                <Ellipsis aria-hidden />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-40"
              onCloseAutoFocus={(event) => {
                if (!wantsLabel.current) return
                wantsLabel.current = false
                event.preventDefault()
                startLabel()
              }}
            >
              <DropdownMenuItem
                icon={<Pencil aria-hidden />}
                onSelect={() => {
                  wantsLabel.current = true
                }}
              >
                {t(version.label === null ? 'history.addLabel' : 'history.editLabel')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon={<Trash2 aria-hidden />} danger disabled={last} onSelect={() => onDelete(version)}>
                {t('history.delete')}
              </DropdownMenuItem>
              {last && <p className="max-w-44 px-2 pt-0.5 pb-1.5 text-xs text-subtle">{t('history.deleteLast')}</p>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {editing && (
          <Input
            ref={input}
            size="sm"
            aria-label={t('history.label')}
            placeholder={t('history.labelPlaceholder')}
            value={label}
            maxLength={60}
            onChange={(event) => setLabel(event.target.value)}
            onBlur={() => {
              if (pressedToast.current) pressedToast.current = false
              else endLabel(true)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                endByKey(true)
              } else if (event.key === 'Escape') {
                event.stopPropagation()
                endByKey(false)
              }
            }}
          />
        )}
        {!current && (
          <div className="flex items-center gap-1">
            <Button size="sm" variant="outline" className="h-6 px-2 text-xs" leadingIcon={<ArrowUpToLine aria-hidden />} loading={makeCurrent.loading} onClick={() => void makeCurrent.run()}>
              {t('history.setCurrent')}
            </Button>
            <Button
              size="sm"
              variant={comparing ? 'secondary' : 'ghost'}
              className="h-6 px-2 text-xs"
              leadingIcon={<Columns2 aria-hidden />}
              aria-pressed={comparing}
              disabled={fixingColours}
              title={fixingColours ? t('viewport.model.paintLocked') : undefined}
              onClick={() => setCompareVersion(comparing ? null : version.id)}
            >
              {t(comparing ? 'history.stopCompare' : 'history.compare')}
            </Button>
          </div>
        )}
      </div>
    </li>
  )
}

/** For the current version, names the one that takes its place (shared/domain/versionDelete.ts). */
function deleteNotice(versions: readonly AssetVersion[], deleting: AssetVersion, currentId: string | null, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (deleting.id !== currentId) return t('history.deleteBody')
  const next = currentAfterDelete(versions, deleting.id)
  if (next === null) return t('history.deleteBody')
  return t(next.via === 'parent' ? 'history.deleteCurrentToParent' : 'history.deleteCurrentToNewest', { index: next.version.index })
}

export function HistoryTab({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const compareVersionId = useWorkspace((s) => s.compareVersionId)
  const [deleting, setDeleting] = useState<AssetVersion | null>(null)
  const { asset, versions, version, current } = shown

  if (asset === null) {
    if (shown.loading) {
      return (
        <div className="flex flex-col gap-3 p-4" aria-busy>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      )
    }
    return (
      <div className="flex h-full items-start justify-center pt-10">
        <EmptyState size="sm" icon={<History aria-hidden />} title={t('history.none.title')} description={t('history.none.description')} />
      </div>
    )
  }

  const newestFirst = [...versions].sort((a, b) => b.index - a.index)

  const confirmDelete = async (): Promise<void> => {
    if (deleting === null) return
    const target = deleting
    try {
      await useLibraryStore.getState().deleteVersion(target.id)
    } catch (thrown) {
      presentError(thrown, { title: t('history.deleteFailed') })
      throw thrown
    }
    if (useWorkspace.getState().compareVersionId === target.id) useWorkspace.getState().setCompareVersion(null)
    if (shown.urlVersionId === target.id) shown.setWhere({ versionId: null })
    setDeleting(null)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="shrink-0 px-4 pt-3 pb-2 text-xs text-subtle">{versions.length > 1 ? t('history.hintMany', { count: versions.length }) : t('history.hintOne')}</p>
      <ScrollArea className="min-h-0 flex-1" viewportClassName="px-3 pb-3">
        <ol className="flex flex-col">
          {newestFirst.map((item) => (
            <VersionRow
              key={item.id}
              version={item}
              shown={shown}
              current={item.id === current?.id}
              active={item.id === version?.id}
              comparing={item.id === compareVersionId}
              last={versions.length <= 1}
              onDelete={setDeleting}
            />
          ))}
        </ol>
      </ScrollArea>
      {deleting !== null && (
        <ConfirmDialog
          open
          tone="danger"
          title={t('history.deleteTitle', { index: deleting.index })}
          description={deleteNotice(versions, deleting, current?.id ?? null, t)}
          confirmLabel={tc('action.delete')}
          onConfirm={confirmDelete}
          onOpenChange={(open) => {
            if (!open) setDeleting(null)
          }}
        />
      )}
    </div>
  )
}
