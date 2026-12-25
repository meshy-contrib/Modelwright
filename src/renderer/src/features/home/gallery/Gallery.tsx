import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Boxes, CircleCheck, ListChecks, PackagePlus, Sparkles, TriangleAlert, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { AssetCategory } from '@shared/domain/asset'
import { ErrorCallout } from '@/features/common'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { assetsPath, ROUTES, workspacePath } from '@/lib/paths'
import { assetQuery, isJobActive, openQueue, useAssetPages, useFolders, useJobList, useJobsStore, useLibraryFacets } from '@/stores'
import { FolderStrip } from '@/features/assets/library/FolderStrip'
import { Button, Chip, IconButton, Progress, Skeleton, Spinner } from '@/ui'
import { AssetTile } from './AssetTile'
import { clearDemoImport, demoImportProgress, startDemoImport, useDemoImport } from './demoImport'

const PAGE_SIZE = 24
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(164px,1fr))] gap-3'

function SkeletonTiles({ count }: { count: number }) {
  return (
    <div className={GRID} aria-busy>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex flex-col overflow-hidden rounded-lg border border-line bg-panel">
          <Skeleton className="aspect-square h-auto w-full rounded-none" />
          <div className="flex flex-col gap-1.5 px-2.5 py-2.5">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-2.5 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  )
}

function DemoImportBanner() {
  const { t } = useTranslation('home')
  const run = useDemoImport()
  const jobs = useJobsStore((state) => state.jobs)
  const { arrived, done, failed } = demoImportProgress(run, jobs)
  const finished = run.status === 'running' && done >= run.jobIds.length
  const clean = finished && failed === 0 && run.error === null

  useEffect(() => {
    if (!clean) return
    const timer = setTimeout(clearDemoImport, 4000)
    return () => clearTimeout(timer)
  }, [clean])

  if (run.status === 'idle') {
    if (run.error === null) return null
    return <ErrorCallout error={run.error} title={t('demo.failed')} onRetry={() => void startDemoImport()} onDismiss={clearDemoImport} />
  }

  const { total } = run
  // models first, then their thumbnails
  const rendering = !finished && run.status === 'running' && arrived >= total
  const shown = rendering ? done : arrived
  return (
    <div className="flex items-center gap-3 rounded-md border border-line bg-raised px-3 py-2.5" role="status">
      <span className="flex size-5 shrink-0 items-center justify-center">
        {!finished ? <Spinner className="text-accent-text" /> : failed > 0 || run.error !== null ? <TriangleAlert aria-hidden className="size-4 text-warning" /> : <CircleCheck aria-hidden className="size-4 text-success" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-base text-fg">
          {finished ? t('demo.done', { count: done - failed }) : t(rendering ? 'demo.rendering' : 'demo.running', { done: shown, total })}
          {failed > 0 && <span className="pl-2 text-warning">{t('demo.someFailed', { count: failed })}</span>}
          {run.error !== null && failed === 0 && <span className="pl-2 text-warning">{t('demo.someNotQueued')}</span>}
        </p>
        {!finished && <Progress size="xs" value={shown} max={Math.max(1, total)} aria-label={t('demo.progress')} />}
      </div>
      <Button size="sm" variant="ghost" leadingIcon={<ListChecks aria-hidden />} onClick={() => openQueue()}>
        {t('job.queue')}
      </Button>
      {finished && (
        <IconButton label={t('common:action.close')} size="sm" onClick={clearDemoImport}>
          <X aria-hidden />
        </IconButton>
      )}
    </div>
  )
}

function EmptyLibrary() {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const demo = useInvoke('app:demoModels', undefined)
  const starting = useDemoImport((state) => state.status === 'starting')
  // 0 when the build ships without demo models
  const count = demo.data?.models.filter((model) => model.tier === 'lowpoly').length ?? 0
  const generating = useJobList().filter((job) => job.kind === 'generate' && isJobActive(job)).length

  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-line-strong bg-raised/40 px-8 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-lg border border-line bg-panel text-accent-text shadow-control">
        <Boxes aria-hidden className="size-6" />
      </span>
      <div className="flex max-w-[460px] flex-col gap-1.5">
        <h3 className="text-lg font-semibold text-fg">{generating > 0 ? t('gallery.empty.generating', { count: generating }) : t('gallery.empty.title')}</h3>
        <p className="text-base text-balance text-muted">{t('gallery.empty.description')}</p>
      </div>
      {generating > 0 ? (
        <Button variant="secondary" leadingIcon={<ListChecks aria-hidden />} onClick={() => openQueue()}>
          {t('job.queue')}
        </Button>
      ) : (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {count > 0 && (
            <Button variant="primary" loading={starting} leadingIcon={<PackagePlus aria-hidden />} onClick={() => void startDemoImport()}>
              {t('gallery.empty.importDemo')}
            </Button>
          )}
          <Button variant="secondary" leadingIcon={<Sparkles aria-hidden />} onClick={() => void navigate(workspacePath({ module: 'generate' }))}>
            {t('gallery.empty.generate')}
          </Button>
        </div>
      )}
    </div>
  )
}

export function Gallery() {
  const { t } = useTranslation('home')
  const f = useFormat()
  const navigate = useNavigate()
  const { facets } = useLibraryFacets()
  const { list: folderList } = useFolders()
  const [picked, setPicked] = useState<AssetCategory | null>(null)
  const [pages, setPages] = useState(1)

  const chips = useMemo(() => ASSET_CATEGORIES.filter((category) => (facets?.byCategory[category.id] ?? 0) > 0), [facets])
  // the picked category has emptied and its chip is gone
  const emptied = picked !== null && facets !== null && !chips.some((chip) => chip.id === picked)
  useEffect(() => {
    if (!emptied) return
    setPicked(null)
    setPages(1)
  }, [emptied])
  const category = emptied ? null : picked
  const query = useMemo(() => assetQuery({ categories: category === null ? null : [category], limit: PAGE_SIZE }), [category])
  const assets = useAssetPages(query, pages)

  const importing = useDemoImport((state) => state.status !== 'idle')
  const importTotal = useDemoImport((state) => state.total)
  const choose = (next: AssetCategory | null): void => {
    setPicked(next)
    setPages(1)
  }

  const nothing = assets.items.length === 0 && !assets.loading && assets.error === null
  const loadingMore = assets.items.length < Math.min(assets.total, pages * PAGE_SIZE)
  const emptyLibrary = nothing && category === null
  const total = facets?.total ?? (category === null ? assets.total : null)

  return (
    <section className="flex flex-col gap-3.5">
      <header className="flex items-center gap-3">
        <h2 className="text-xl font-semibold text-fg">{t('gallery.title')}</h2>
        {total !== null && total > 0 && (
          <span className="text-sm text-subtle tabular-nums">
            {t('gallery.count', { count: total, amount: f.number(total) })}
          </span>
        )}
        <span className="flex-1" />
        {total !== null && total > 0 && (
          <Button size="sm" variant="ghost" trailingIcon={<ArrowRight aria-hidden />} onClick={() => void navigate(ROUTES.assets)}>
            {t('gallery.all')}
          </Button>
        )}
      </header>

      <DemoImportBanner />
      {facets !== null && facets.total > 0 && (
        <FolderStrip list={folderList} total={facets.total} current={null} className="-mx-1 px-1 py-0" onSelect={(folder) => void navigate(assetsPath({ folder }))} />
      )}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('gallery.filter')}>
          <Chip selected={category === null} count={facets?.total} onSelectedChange={() => choose(null)}>
            {t('common:category.all')}
          </Chip>
          {chips.map((chip) => (
            <Chip key={chip.id} selected={category === chip.id} count={facets?.byCategory[chip.id]} onSelectedChange={(selected) => choose(selected ? chip.id : null)}>
              {t(`common:category.${chip.id}`)}
            </Chip>
          ))}
        </div>
      )}

      {assets.error !== null && assets.items.length === 0 ? (
        <ErrorCallout error={assets.error} title={t('gallery.loadFailed')} onRetry={assets.refetch} />
      ) : assets.loading ? (
        <SkeletonTiles count={12} />
      ) : emptyLibrary ? (
        importing ? (
          <SkeletonTiles count={Math.max(6, Math.min(importTotal, 16))} />
        ) : (
          <EmptyLibrary />
        )
      ) : nothing ? (
        <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-base text-muted">
          {t('gallery.noneInCategory')}
        </p>
      ) : (
        <>
          <div className={GRID}>
            {assets.items.map((asset) => (
              <AssetTile key={asset.id} asset={asset} />
            ))}
          </div>
          {assets.hasMore && (
            <div className="flex justify-center pt-1">
              <Button variant="secondary" loading={loadingMore} onClick={() => setPages((count) => count + 1)}>
                {t('gallery.more', { count: assets.total - assets.items.length })}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
