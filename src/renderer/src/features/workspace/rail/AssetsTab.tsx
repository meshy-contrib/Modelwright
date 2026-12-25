import { useEffect, useMemo, useRef, useState } from 'react'
import { Bone, FolderInput, Link2, PackageOpen, Search, SearchX, Star, X } from 'lucide-react'
import type { FolderId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import { folderDisplayName } from '@/features/assets/folders'
import { SampleBadge } from '@/features/assets/components'
import { MODEL_ACCEPT } from '@/features/assets/model'
import { AssetThumb, ErrorCallout } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import { assetQuery, useAssetPages, useFolders } from '@/stores'
import { Button, EmptyState, IconButton, Input, Popover, PopoverContent, PopoverTrigger, ScrollArea, Select, Skeleton, Spinner, Tooltip, cn } from '@/ui'
import { GradeBadge } from '../frame/GradeBadge'
import { importModelFiles, importModelLink } from '../frame/importModels'
import { useDebounced } from '../frame/useDebounced'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'

const PAGE_SIZE = 40

function AssetRow({ asset, active, onOpen }: { asset: Asset; active: boolean; onOpen: () => void }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const facts: string[] = []
  if (asset.triangles !== null) facts.push(t('rail.assets.triangles', { value: f.compact(asset.triangles) }))
  if (asset.versionCount > 1) facts.push(tc('asset.versions', { count: asset.versionCount }))
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      onClick={onOpen}
      className={cn(
        'group/asset flex w-full min-w-0 cursor-default items-center gap-2.5 rounded-md border border-transparent p-1.5 text-left',
        'transition-[background-color,border-color] duration-150 ease-out hover:bg-hover',
        'aria-[current=true]:border-accent/45 aria-[current=true]:bg-accent/12'
      )}
    >
      <AssetThumb asset={asset} size={44} className="rounded-sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-base text-fg" title={asset.name}>
            {asset.name}
          </span>
          {asset.favourite && <Star aria-label={tc('asset.favourite')} className="size-3 shrink-0 fill-warning text-warning" />}
          {asset.flags.rigged && <Bone aria-label={tc('asset.flag.rigged')} className="size-3 shrink-0 text-cyan" />}
        </span>
        <span className="truncate text-xs text-subtle tabular-nums">{facts.length > 0 ? facts.join(' · ') : tc(`asset.origin.${asset.origin}`)}</span>
      </span>
      {asset.sample === true && <SampleBadge />}
      <GradeBadge grade={asset.grade} scope={asset.gradeScope ?? null} size="sm" />
    </button>
  )
}

export function AssetsTab({ shown }: { shown: Shown }) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const [text, setText] = useState('')
  const search = useDebounced(text.trim(), 250)
  const folder = useWorkspace((s) => s.railFolder)
  const setFolder = useWorkspace((s) => s.setRailFolder)
  const { list: folderList } = useFolders()
  // the folder was deleted on the assets page
  const gone = folder !== null && folder !== 'inbox' && folderList !== null && !folderList.folders.some((entry) => entry.id === folder)
  useEffect(() => {
    if (gone) setFolder(null)
  }, [gone, setFolder])
  const [pageCount, setPageCount] = useState(1)
  const [importing, setImporting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)

  useEffect(() => setPageCount(1), [search, folder])
  const query = useMemo(() => assetQuery({ text: search === '' ? null : search, folderId: folder, sort: 'created_desc', limit: PAGE_SIZE }), [search, folder])
  const { items, total, loading, refreshing, error, hasMore, refetch } = useAssetPages(query, pageCount)

  useEffect(() => {
    const root = viewport.current
    const target = sentinel.current
    if (root === null || target === null || !hasMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setPageCount((n) => n + 1)
      },
      { root, rootMargin: '120px' }
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, items.length])

  const runImport = (files: File[]): void => {
    if (files.length === 0) return
    setImporting(true)
    void importModelFiles(files).finally(() => setImporting(false))
  }

  const importButton = (
    <Tooltip content={t('rail.assets.importHint')}>
      <Button size="sm" variant="secondary" leadingIcon={<FolderInput aria-hidden />} loading={importing} onClick={() => fileInput.current?.click()}>
        {t('rail.assets.import')}
      </Button>
    </Tooltip>
  )

  // 从链接导入: public https link to a .glb or .fbx
  const [linkOpen, setLinkOpen] = useState(false)
  const [link, setLink] = useState('')
  const [linking, setLinking] = useState(false)
  const linkValid = /^https:\/\/\S+\.(glb|fbx)(\?\S*)?$/i.test(link.trim())
  const submitLink = (): void => {
    if (!linkValid || linking) return
    setLinking(true)
    void importModelLink(link).then((job) => {
      setLinking(false)
      if (job !== null) {
        setLink('')
        setLinkOpen(false)
      }
    })
  }
  const linkButton = (
    <Popover open={linkOpen} onOpenChange={setLinkOpen}>
      <PopoverTrigger asChild>
        <IconButton size="sm" variant="secondary" label={t('rail.assets.link')}>
          <Link2 aria-hidden />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-2.5">
        <p className="text-sm font-medium">{t('rail.assets.linkTitle')}</p>
        <Input
          size="sm"
          aria-label={t('rail.assets.linkTitle')}
          placeholder="https://…/model.glb"
          value={link}
          onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) submitLink()
          }}
        />
        <p className="text-xs text-subtle">{t('rail.assets.linkNote')}</p>
        <div className="flex justify-end">
          <Button size="sm" variant="primary" disabled={!linkValid} loading={linking} onClick={submitLink}>
            {t('rail.assets.linkSubmit')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
        <Input
          size="sm"
          aria-label={t('rail.assets.search')}
          placeholder={t('rail.assets.searchShort')}
          value={text}
          onChange={(event) => setText(event.target.value)}
          prefix={refreshing || (loading && search !== '') ? <Spinner size="sm" /> : <Search aria-hidden />}
          suffix={
            text !== '' ? (
              <button type="button" aria-label={tc('action.clear')} className="flex size-4 cursor-default items-center justify-center rounded-xs text-subtle hover:text-fg" onClick={() => setText('')}>
                <X aria-hidden className="size-3!" />
              </button>
            ) : null
          }
        />
        {importButton}
        {linkButton}
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept={MODEL_ACCEPT}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            runImport(files)
          }}
        />
      </div>
      {folderList !== null && (folderList.folders.length > 1 || folderList.inbox > 0) && (
        <div className="shrink-0 px-3 pb-2">
          <Select<string>
            aria-label={t('rail.assets.folder')}
            value={folder ?? 'all'}
            onValueChange={(value) => setFolder(value === 'all' ? null : (value as FolderId | 'inbox'))}
            options={[
              { value: 'all', label: t('rail.assets.allFolders') },
              ...folderList.folders.map((entry) => ({ value: entry.id, label: folderDisplayName(entry, tc) })),
              { value: 'inbox', label: tc('folder.inbox') }
            ]}
          />
        </div>
      )}

      {error !== null && items.length === 0 ? (
        <div className="px-3 pt-1">
          <ErrorCallout compact error={error} title={t('rail.assets.loadFailed')} onRetry={refetch} />
        </div>
      ) : loading ? (
        <div className="flex flex-col gap-2 px-3 pt-1" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-2.5 p-1.5">
              <Skeleton className="size-11 shrink-0" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3 w-3/5" />
                <Skeleton className="h-2.5 w-2/5" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        search !== '' ? (
          <EmptyState
            size="sm"
            className="pt-10"
            icon={<SearchX aria-hidden />}
            title={t('rail.assets.noMatch.title')}
            description={t(folder === null ? 'rail.assets.noMatch.description' : 'assets:empty.folderResultsBody')}
            actions={
              folder === null ? undefined : (
                <Button size="sm" variant="secondary" onClick={() => setFolder(null)}>
                  {t('assets:empty.searchAll')}
                </Button>
              )
            }
          />
        ) : folder !== null ? (
          <EmptyState size="sm" className="pt-10" icon={<PackageOpen aria-hidden />} title={t(folder === 'inbox' ? 'assets:folders.empty.inboxTitle' : 'assets:folders.empty.title')} />
        ) : (
          <EmptyState size="sm" className="pt-10" icon={<PackageOpen aria-hidden />} title={t('rail.assets.empty.title')} description={t('rail.assets.empty.description')} />
        )
      ) : (
        <>
          <p className="shrink-0 px-3 pb-1 text-xs text-subtle tabular-nums">
            {t('rail.assets.count', { count: total })}
          </p>
          <ScrollArea className="min-h-0 flex-1" viewportRef={viewport} viewportClassName="px-1.5 pb-3">
            <ul className="flex flex-col gap-0.5">
              {items.map((asset) => (
                <li key={asset.id}>
                  <AssetRow asset={asset} active={asset.id === shown.assetId} onOpen={() => shown.open({ assetId: asset.id, versionId: null })} />
                </li>
              ))}
            </ul>
            {hasMore && (
              <div ref={sentinel} className="flex h-9 items-center justify-center text-subtle">
                <Spinner size="sm" />
              </div>
            )}
          </ScrollArea>
        </>
      )}
    </div>
  )
}
