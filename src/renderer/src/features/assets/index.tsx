// The Assets page (`/assets`). The detail drawer is `?asset=<id>`, the open folder `?folder=`.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, MouseEvent } from 'react'
import { FileUp } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { AssetId, FolderId, ImageId, VersionId } from '@shared/common'
import type { Asset, AssetCategory, Folder } from '@shared/domain/asset'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import { ConfirmDialog, ErrorCallout } from '@/features/common'
import { openExport, openSendToUnity } from '@/features/dialogs'
import { demoImportBusy, useDemoImport } from '@/features/home/gallery/demoImport'
import { modalLayerOpen, useHotkey, useInvoke, useIpcEvent } from '@/hooks'
import { useTranslation } from '@/i18n'
import { useAssetsFolder, useAssetsLocation, workspacePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useFolders, useLibraryFacets, useLibraryStore } from '@/stores'
import { ContextMenu, ContextMenuTrigger, toast } from '@/ui'
import { addTags, createFolderWith, deleteAssetsForever, importDemoModels, importModelFiles, moveToFolderInBatches, restoreAssets, setCategory, setFavourite, trashAssets } from './actions'
import { AssetDetailDrawer } from './detail/AssetDetailDrawer'
import { ASSET_DRAG_TYPE, folderDisplayName, isFileDrag } from './folders'
import { useActiveJobsByAsset, useElementSize, useLastValue, useLibraryView, useSelectedAssets, useSelection } from './hooks'
import { AssetContextMenu } from './library/AssetContextMenu'
import { AssetGrid } from './library/AssetGrid'
import { AssetList } from './library/AssetList'
import { FolderEmpty, LibraryEmpty, NoResults, TrashEmpty } from './library/EmptyStates'
import { FolderCoverDialog } from './library/FolderCoverDialog'
import { FolderDialog } from './library/FolderDialog'
import { FolderStrip } from './library/FolderStrip'
import { LibraryToolbar } from './library/LibraryToolbar'
import { BulkPostprocessDialog } from './postprocess/BulkPostprocessDialog'
import { SelectionBar } from './library/SelectionBar'
import type { SelectionCommands } from './library/SelectionBar'
import { TagsDialog } from './library/TagsDialog'
import type { LibraryHandle } from './library/windowing'
import { MODEL_ACCEPT, isFiltered } from './model'
import { useAssetsView } from './state'
import { namesToList, stillIntended } from './targets'
import type { AskedFrom, AskedTargets } from './targets'

const SELECTION_BAR_INSET = 64

const NAVIGATION_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])
const OWN_ARROWS = 'input, textarea, select, [contenteditable="true"], [role="menu"], [role="radiogroup"], [role="slider"], [role="tablist"], [role="combobox"], [role="dialog"], [role="alertdialog"], [data-library-toolbar]'

function TargetNames({ assets }: { assets: readonly Asset[] }) {
  const { t } = useTranslation('assets')
  const { names, more } = namesToList(assets)
  return (
    <ul className="flex flex-col gap-0.5 text-sm text-fg">
      {names.map((name, index) => (
        <li key={`${index}-${name}`} className="truncate" title={name}>
          {name}
        </li>
      ))}
      {more > 0 && <li className="text-muted">{t('confirm.more', { count: more })}</li>}
    </ul>
  )
}

export default function AssetsPage() {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const navigate = useNavigate()
  const filters = useAssetsView((state) => state.filters)
  const sort = useAssetsView((state) => state.sort)
  const mode = useAssetsView((state) => state.mode)
  const trash = useAssetsView((state) => state.trash)

  const [folder, setFolder] = useAssetsFolder()
  const { list: folderList } = useFolders()
  const currentFolder: Folder | null = folder === null || folder === 'inbox' ? null : (folderList?.folders.find((entry) => entry.id === folder) ?? null)
  const view = useLibraryView({ filters, sort, trash, folder: trash ? null : folder })
  const { facets } = useLibraryFacets()
  const items = view.items
  const selection = useSelection(items, { complete: view.complete, current: !view.pending, list: trash ? 'trash' : 'library', view: view.key })
  const jobs = useActiveJobsByAsset()
  const [drawerId, setDrawerId] = useAssetsLocation()

  const list = useRef<LibraryHandle>(null)
  const column = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const { width: columnWidth } = useElementSize(column)

  const selected = useSelectedAssets(items, selection.ids)
  // current values for the stable handlers
  const latest = useRef({ items, selected, selection, drawerId, trash, view, folder })
  latest.current = { items, selected, selection, drawerId, trash, view, folder }

  // a selection that reaches past the loaded rows loads the rest of the list
  const loadAll = view.ensureLoaded
  useEffect(() => {
    if (selection.waiting && !view.complete && !view.pending && view.error === null) loadAll(view.total - 1)
  }, [selection.waiting, view.complete, view.pending, view.error, view.total, loadAll])
  useIpcEvent('library:changed', (event) => {
    if (event.reason === 'deleted' || event.reason === 'restored') selection.drop(event.assetIds)
  })
  /** Row for the cursor once its page arrives (End on a long list). */
  const pendingMove = useRef<{ index: number; extend: boolean; view: string } | null>(null)

  // dialogs
  const [toTrash, setToTrash] = useState<AskedTargets | null>(null)
  const [toDelete, setToDelete] = useState<AskedTargets | null>(null)
  const [toTag, setToTag] = useState<Asset[] | null>(null)
  const [toProcess, setToProcess] = useState<Asset[] | null>(null)
  // folders
  const [folderDialog, setFolderDialog] = useState<{ mode: 'create'; withAssets: Asset[] } | { mode: 'rename'; folder: Folder } | null>(null)
  const [coverFor, setCoverFor] = useState<Folder | null>(null)
  const [toDeleteFolder, setToDeleteFolder] = useState<Folder | null>(null)
  const folderDialogShown = useLastValue(folderDialog)
  const coverShown = useLastValue(coverFor)
  const deleteFolderShown = useLastValue(toDeleteFolder)
  const trashShown = useLastValue(toTrash)
  const deleteShown = useLastValue(toDelete)
  const tagTargets = useLastValue(toTag)

  const confirmed = useRef(false)
  const askTrash = useCallback((assets: Asset[], from: AskedFrom) => {
    if (assets.length === 0) return
    setToTrash({ assets, from, list: latest.current.view.members })
  }, [])
  const askDelete = useCallback((assets: Asset[], from: AskedFrom) => {
    if (assets.length === 0) return
    setToDelete({ assets, from, list: latest.current.view.members })
  }, [])
  const confirmTargets = useCallback(
    (asked: AskedTargets): boolean => {
      const current = latest.current
      const ok = stillIntended(asked, { selected: current.selection.ids, settled: !current.selection.waiting, list: current.view.members, drawerId: current.drawerId })
      if (!ok) toast.warning(t('confirm.changed'))
      return ok
    },
    [t]
  )
  /** After a confirmed removal the button that asked may be gone. */
  const focusList = useCallback((event: Event) => {
    if (!confirmed.current) return
    confirmed.current = false
    event.preventDefault()
    list.current?.focus()
  }, [])

  const closeDrawerFor = useCallback(
    (assets: readonly Asset[]) => {
      const open = latest.current.drawerId
      if (open !== null && assets.some((asset) => asset.id === open)) setDrawerId(null)
    },
    [setDrawerId]
  )

  // opening
  const openDetails = useCallback(
    (asset: Asset) => {
      latest.current.selection.only(asset.id)
      setDrawerId(asset.id)
    },
    [setDrawerId]
  )

  const openInWorkspace = useCallback(
    (asset: Asset, versionId?: VersionId) => {
      void navigate(
        workspacePath({
          assetId: asset.id,
          versionId: versionId !== undefined && versionId !== asset.currentVersionId ? versionId : null,
          module: asset.tags.includes(ASSEMBLED_ASSET_TAG) && asset.kind === 'static' ? 'assemble' : null
        })
      )
    },
    [navigate]
  )

  const handleItemClick = useCallback(
    (asset: Asset, event: MouseEvent<HTMLElement>) => {
      const toggle = event.ctrlKey || event.metaKey
      const range = event.shiftKey
      pendingMove.current = null
      latest.current.selection.click(asset.id, { toggle, range })
      if (!toggle && !range && latest.current.drawerId !== null) setDrawerId(asset.id)
    },
    [setDrawerId]
  )
  const handleItemToggle = useCallback((asset: Asset) => latest.current.selection.toggle(asset.id), [])
  const handleItemFavourite = useCallback((asset: Asset) => void setFavourite([asset], !asset.favourite), [])
  const handleBackgroundClick = useCallback(() => latest.current.selection.clear(), [])
  const handleToggleAll = useCallback(() => {
    const current = latest.current
    if (current.selection.count >= current.view.total) current.selection.clear()
    else current.selection.all()
  }, [])
  const ensureLoaded = view.ensureLoaded

  // back to the whole library when the open folder was deleted
  useEffect(() => {
    if (folder === null || folder === 'inbox' || folderList === null) return
    if (!folderList.folders.some((entry) => entry.id === folder)) setFolder(null)
  }, [folder, folderList, setFolder])
  const folderNameOf = useCallback(
    (target: FolderId | null): string => {
      if (target === null) return tc('folder.inbox')
      const entry = useLibraryStore.getState().folders.list?.folders.find((candidate) => candidate.id === target)
      return entry === undefined ? '' : folderDisplayName(entry, tc)
    },
    [tc]
  )
  const moveAssets = useCallback(
    async (assetIds: readonly AssetId[], target: FolderId | null): Promise<void> => {
      if (assetIds.length === 0) return
      const { moved, error } = await moveToFolderInBatches(assetIds, target)
      if (moved.length > 0) toast.success(t('folders.toast.moved', { count: moved.length, name: folderNameOf(target) }))
      if (error !== null) presentError(error, { title: t('folders.failed.move') })
    },
    [t, folderNameOf]
  )
  const createFolder = useCallback(async (name: string, withAssets: readonly Asset[]): Promise<boolean> => (await createFolderWith(name, withAssets)) !== null, [])
  const renameFolder = useCallback(
    async (target: Folder, name: string): Promise<boolean> => {
      try {
        const renamed = await useLibraryStore.getState().updateFolder(target.id, { name })
        toast.success(t('folders.toast.renamed', { name: renamed.name ?? name }))
        return true
      } catch (thrown) {
        presentError(thrown, { title: t('folders.failed.rename') })
        return false
      }
    },
    [t]
  )
  const setCover = useCallback(
    async (target: Folder, imageId: ImageId | null): Promise<boolean> => {
      try {
        await useLibraryStore.getState().updateFolder(target.id, { coverImageId: imageId })
        toast.success(t(imageId === null ? 'folders.toast.coverReset' : 'folders.toast.coverChanged'))
        return true
      } catch (thrown) {
        presentError(thrown, { title: t('folders.failed.cover') })
        return false
      }
    },
    [t]
  )
  const deleteFolder = useCallback(
    async (target: Folder): Promise<void> => {
      try {
        await useLibraryStore.getState().deleteFolder(target.id)
        confirmed.current = true
        if (latest.current.folder === target.id) setFolder(null)
        toast.success(t('folders.toast.deleted', { count: target.count, name: folderDisplayName(target, tc) }))
      } catch (thrown) {
        presentError(thrown, { title: t('folders.failed.delete') })
      }
    },
    [t, tc, setFolder]
  )
  const reorderFolder = useCallback(
    async (target: Folder, direction: -1 | 1): Promise<void> => {
      const own = (useLibraryStore.getState().folders.list?.folders ?? []).filter((entry) => entry.system === null).map((entry) => entry.id)
      const index = own.indexOf(target.id)
      const other = index + direction
      if (index < 0 || other < 0 || other >= own.length) return
      const next = [...own]
      next[index] = own[other]!
      next[other] = own[index]!
      try {
        await useLibraryStore.getState().reorderFolders(next)
      } catch (thrown) {
        presentError(thrown, { title: t('folders.failed.reorder') })
      }
    },
    [t]
  )
  const openMenuAt = useCallback((asset: Asset, event: MouseEvent<HTMLButtonElement>) => {
    const card = event.currentTarget.closest('[data-asset-id]')
    if (!latest.current.selection.ids.has(asset.id)) latest.current.selection.only(asset.id)
    card?.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY, button: 2 }))
  }, [])

  const commands = useMemo<SelectionCommands>(() => {
    const targets = (): Asset[] => latest.current.selected
    const settled = (): boolean => !latest.current.selection.waiting
    return {
      send: () => settled() && openSendToUnity(targets().map((asset) => asset.currentVersionId)),
      exportModels: () => settled() && openExport(targets().map((asset) => asset.currentVersionId)),
      postprocess: () => settled() && targets().length > 0 && setToProcess(targets()),
      setFavourite: (favourite) => settled() && void setFavourite(targets(), favourite),
      setCategory: (category: AssetCategory) => settled() && void setCategory(targets(), category),
      addTags: () => settled() && targets().length > 0 && setToTag(targets()),
      moveTo: (target) => settled() && void moveAssets(targets().map((asset) => asset.id), target),
      newFolderWith: () => settled() && setFolderDialog({ mode: 'create', withAssets: targets() }),
      trash: () => settled() && askTrash(targets(), 'selection'),
      openInWorkspace: () => {
        const [only] = targets()
        if (settled() && only !== undefined) openInWorkspace(only)
      },
      details: () => {
        const [only] = targets()
        if (settled() && only !== undefined) openDetails(only)
      },
      sameBatch: () => {
        const batchId = targets()[0]?.batchId ?? null
        if (settled() && batchId !== null) useAssetsView.getState().setFilters((current) => ({ ...current, batchId }))
      },
      restore: () => {
        if (!settled()) return
        const assets = targets()
        void restoreAssets(assets.map((asset) => asset.id)).then((ok) => ok && closeDrawerFor(assets))
      },
      deleteForever: () => settled() && askDelete(targets(), 'selection'),
      clear: () => latest.current.selection.clear()
    }
  }, [openInWorkspace, openDetails, closeDrawerFor, askTrash, askDelete, moveAssets])

  // keyboard
  const landOn = useCallback(
    (asset: Asset, extend: boolean) => {
      const current = latest.current
      current.selection.moveTo(asset.id, extend)
      list.current?.reveal(asset.id)
      if (current.drawerId !== null) setDrawerId(asset.id)
    },
    [setDrawerId]
  )

  /** `index` counts the whole view. A row that is not loaded yet gets the cursor when it arrives. */
  const goTo = useCallback(
    (index: number, extend: boolean) => {
      const current = latest.current
      const rows = current.view.total
      if (rows === 0) return
      const target = Math.min(rows - 1, Math.max(0, index))
      const asset = current.items[target]
      if (asset === undefined) {
        pendingMove.current = { index: target, extend, view: current.view.key }
        current.view.ensureLoaded(target)
        list.current?.revealIndex(target)
        return
      }
      pendingMove.current = null
      landOn(asset, extend)
      if (target >= current.items.length - 1) current.view.ensureLoaded(target + 1)
    },
    [landOn]
  )

  useEffect(() => {
    const pending = pendingMove.current
    if (pending === null) return
    if (pending.view !== view.key) {
      pendingMove.current = null
      return
    }
    if (view.pending) return
    const asset = items[pending.index] ?? (view.complete || view.error !== null ? items[items.length - 1] : undefined)
    if (asset === undefined) return
    pendingMove.current = null
    landOn(asset, pending.extend)
  }, [items, view.key, view.pending, view.complete, view.error, landOn])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      if (!NAVIGATION_KEYS.has(event.key)) return
      if (modalLayerOpen()) return
      if (event.target instanceof Element && event.target.closest(OWN_ARROWS) !== null) return
      // in the drawer the other keys scroll
      const inDrawer = event.target instanceof Element && event.target.closest('[data-asset-drawer]') !== null
      if (inDrawer && event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const handle = list.current
      const current = latest.current
      if (handle === null || current.items.length === 0) return
      // Enter and Space act on the focused list
      if (!inDrawer) handle.focus()
      const rows = current.view.total
      const columns = handle.columns()
      const from = current.selection.cursor !== null ? current.items.findIndex((asset) => asset.id === current.selection.cursor) : -1
      const extend = event.shiftKey
      event.preventDefault()
      if (from === -1) {
        goTo(event.key === 'End' ? rows - 1 : 0, extend)
        return
      }
      switch (event.key) {
        case 'ArrowLeft':
          return goTo(from - 1, extend)
        case 'ArrowRight':
          return goTo(from + 1, extend)
        case 'ArrowUp':
          if (from - columns >= 0) goTo(from - columns, extend)
          return
        case 'ArrowDown':
          if (from + columns < rows) goTo(from + columns, extend)
          // shorter last row: go to its last item
          else if (from < Math.floor((rows - 1) / columns) * columns) goTo(rows - 1, extend)
          return
        case 'PageUp':
          return goTo(from - columns * handle.pageRows(), extend)
        case 'PageDown':
          return goTo(from + columns * handle.pageRows(), extend)
        case 'Home':
          return goTo(0, extend)
        default:
          return goTo(rows - 1, extend)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goTo])

  useHotkey('ctrl+a', () => selection.all(), { inInputs: false })
  // with nothing to close, the shell goes one page back
  useHotkey(
    'escape',
    () => {
      if (drawerId !== null) setDrawerId(null)
      else if (selection.count > 0) {
        pendingMove.current = null
        selection.clear()
      } else setFolder(null)
    },
    { enabled: drawerId !== null || selection.count > 0 || (!trash && folder !== null) }
  )
  useHotkey(
    'delete',
    () => {
      if (trash) askDelete(selected, 'selection')
      else askTrash(selected, 'selection')
    },
    { enabled: selected.length > 0 && !selection.waiting }
  )

  const drawerIndex = drawerId === null ? -1 : items.findIndex((asset) => asset.id === drawerId)
  const drawerListed = drawerIndex !== -1
  useEffect(() => {
    if (drawerId === null || !drawerListed) return
    if (latest.current.selection.cursor !== drawerId) latest.current.selection.only(drawerId)
    list.current?.reveal(drawerId)
  }, [drawerId, drawerListed])

  const stepDrawer = useCallback(
    (delta: -1 | 1) => {
      const current = latest.current
      const index = current.drawerId === null ? -1 : current.items.findIndex((asset) => asset.id === current.drawerId)
      if (index !== -1) goTo(index + delta, false)
    },
    [goTo]
  )

  const shownTrash = useRef(trash)
  useEffect(() => {
    if (shownTrash.current === trash) return
    shownTrash.current = trash
    setDrawerId(null)
  }, [trash, setDrawerId])

  // import
  const pickFiles = useCallback(() => fileInput.current?.click(), [])
  const importOptions = trash || folder === null ? {} : { folderId: folder === 'inbox' ? null : folder }
  const [dropping, setDropping] = useState(false)
  const dragDepth = useRef(0)
  const dropHandlers = trash
    ? {}
    : {
        onDragEnter: (event: DragEvent<HTMLDivElement>) => {
          if (!isFileDrag(event.dataTransfer)) return
          event.preventDefault()
          dragDepth.current += 1
          setDropping(true)
        },
        onDragOver: (event: DragEvent<HTMLDivElement>) => {
          if (!isFileDrag(event.dataTransfer)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        },
        onDragLeave: (event: DragEvent<HTMLDivElement>) => {
          if (!isFileDrag(event.dataTransfer)) return
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (dragDepth.current === 0) setDropping(false)
        },
        onDrop: (event: DragEvent<HTMLDivElement>) => {
          if (!isFileDrag(event.dataTransfer)) return
          dragDepth.current = 0
          setDropping(false)
          // a folder card took the drop
          if (event.defaultPrevented) return
          event.preventDefault()
          void importModelFiles(Array.from(event.dataTransfer.files), importOptions)
        }
      }

  const filtered = isFiltered(filters)
  const failed = view.error !== null && items.length === 0
  const nothing = !view.loading && !failed && items.length === 0 && view.total === 0
  const libraryEmpty = nothing && !trash && !filtered
  const demo = useInvoke('app:demoModels', undefined, { enabled: libraryEmpty })
  const demoCount = demo.data?.models.filter((model) => model.tier === 'lowpoly').length ?? 0
  const importingDemo = useDemoImport(demoImportBusy)

  const body = {
    ref: list,
    items,
    total: view.total,
    loading: view.loading,
    selectedIds: selection.ids,
    cursor: selection.cursor,
    jobs,
    trash,
    bottomInset: selected.length > 0 ? SELECTION_BAR_INSET : 0,
    onItemClick: handleItemClick,
    onItemOpen: openDetails,
    onItemToggle: handleItemToggle,
    onItemFavourite: trash ? undefined : handleItemFavourite,
    onBackgroundClick: handleBackgroundClick,
    onNeed: ensureLoaded
  }

  return (
    <div className="flex size-full min-w-0">
      <div ref={column} className="relative flex min-w-0 flex-1 flex-col" {...dropHandlers}>
        <LibraryToolbar
          facets={facets}
          shown={failed ? null : view.total}
          pending={view.pending}
          onImport={pickFiles}
          folder={
            trash || folder === null || folderList === null
              ? null
              : folder === 'inbox'
                ? { title: tc('folder.inbox'), count: folderList.inbox }
                : currentFolder === null
                  ? null
                  : { title: folderDisplayName(currentFolder, tc), count: currentFolder.count }
          }
        />
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          accept={MODEL_ACCEPT}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length > 0) void importModelFiles(files, importOptions)
          }}
        />

        {!trash && (
          <FolderStrip
            list={folderList}
            total={facets?.total ?? null}
            current={folder}
            className="shrink-0 border-b border-line"
            onSelect={(next) => {
              if (next !== latest.current.folder) latest.current.selection.clear()
              setFolder(next)
            }}
            manage={{
              onCreate: () => setFolderDialog({ mode: 'create', withAssets: [] }),
              onRename: (entry) => setFolderDialog({ mode: 'rename', folder: entry }),
              onCover: setCoverFor,
              onMove: (entry, direction) => void reorderFolder(entry, direction),
              onDelete: setToDeleteFolder,
              onDropAssets: (target, ids) => void moveAssets(ids, target),
              onDropFiles: (target, files) => void importModelFiles(files, { folderId: target })
            }}
          />
        )}

        <div className="relative min-h-0 flex-1">
          {view.error !== null && failed ? (
            <div className="mx-auto max-w-xl p-6">
              <ErrorCallout error={view.error} title={t('failed.load')} onRetry={view.refetch} />
            </div>
          ) : nothing ? (
            trash ? (
              filters.text.trim() !== '' && (facets === null || facets.trashed > 0) ? (
                <NoResults scope="trash" onClear={() => useAssetsView.getState().setFilters((current) => ({ ...current, text: '' }))} />
              ) : (
                <TrashEmpty />
              )
            ) : filtered ? (
              <NoResults onClear={() => useAssetsView.getState().clearFilters()} onAll={folder === null ? undefined : () => setFolder(null)} />
            ) : folder !== null ? (
              <FolderEmpty inbox={folder === 'inbox'} onAll={() => setFolder(null)} onImport={pickFiles} />
            ) : (
              <LibraryEmpty
                onGenerate={() => void navigate(workspacePath({ module: 'generate' }))}
                onImport={pickFiles}
                demo={demoCount > 0 ? { count: demoCount, importing: importingDemo, onImport: () => void importDemoModels() } : null}
              />
            )
          ) : (
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className="absolute inset-0"
                  onContextMenu={(event) => {
                    const card = event.target instanceof Element ? event.target.closest('[data-asset-id]') : null
                    // the menu key and Shift+F10 come from the list itself, without a button
                    const id = (card?.getAttribute('data-asset-id') ?? (event.button === 2 ? null : selection.cursor)) as AssetId | null
                    if (id === null) {
                      event.preventDefault()
                      return
                    }
                    // right-click outside the selection selects that item, like Explorer
                    if (!selection.ids.has(id)) selection.only(id)
                  }}
                  onDragStart={(event) => {
                    const card = event.target instanceof Element ? event.target.closest('[data-asset-id]') : null
                    const id = card?.getAttribute('data-asset-id') as AssetId | null | undefined
                    if (id === null || id === undefined) return
                    const ids = selection.ids.has(id) ? [...selection.ids] : [id]
                    event.dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify(ids))
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                >
                  {view.error !== null && (
                    <div className="absolute inset-x-4 top-2 z-20">
                      <ErrorCallout compact error={view.error} title={t('failed.loadMore')} onRetry={view.refetch} />
                    </div>
                  )}
                  {mode === 'grid' ? (
                    <AssetGrid {...body} onItemMenu={trash ? undefined : openMenuAt} />
                  ) : (
                    <AssetList {...body} sort={sort} onSort={(next) => useAssetsView.getState().setSort(next)} onToggleAll={handleToggleAll} />
                  )}
                </div>
              </ContextMenuTrigger>
              <AssetContextMenu
                assets={selected}
                pending={selection.waiting}
                trash={trash}
                folders={folderList}
                commands={commands}
                onReturnFocus={() => {
                  const active = document.activeElement
                  // focus is nowhere, or on the closing menu
                  if (active === null || active === document.body || active.closest('[data-asset-menu]') !== null) list.current?.focus()
                }}
              />
            </ContextMenu>
          )}

          <SelectionBar assets={selected} pending={selection.waiting} trash={trash} available={columnWidth} folders={folderList} commands={commands} />

          {dropping && (
            <div className="pointer-events-none absolute inset-2 z-30 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-accent/12 backdrop-blur-[2px]">
              <span className="flex size-12 items-center justify-center rounded-lg bg-accent/20 text-accent-text">
                <FileUp aria-hidden className="size-6" />
              </span>
              <p className="text-md font-semibold text-fg">{t('import.dropTitle')}</p>
              <p className="text-sm text-muted">{t('import.dropHint')}</p>
            </div>
          )}
        </div>
      </div>

      {drawerId !== null && (
        <AssetDetailDrawer
          assetId={drawerId}
          position={drawerListed ? { index: drawerIndex, total: view.total } : null}
          onStep={stepDrawer}
          onClose={() => setDrawerId(null)}
          onOpenWorkspace={openInWorkspace}
          onTrash={(asset) => askTrash([asset], 'drawer')}
          onRestore={(asset) => void restoreAssets([asset.id]).then((ok) => ok && closeDrawerFor([asset]))}
          onDeleteForever={(asset) => askDelete([asset], 'drawer')}
        />
      )}

      <ConfirmDialog
        open={toTrash !== null}
        onOpenChange={(open) => !open && setToTrash(null)}
        tone="danger"
        title={trashShown !== null && trashShown.assets.length === 1 ? t('confirm.trashNamed', { name: trashShown.assets[0]?.name ?? '' }) : t('confirm.trashTitle', { count: trashShown?.assets.length ?? 0 })}
        description={t('confirm.trashBody')}
        confirmLabel={t('confirm.trashConfirm')}
        // undoable
        defaultFocus="confirm"
        onCloseAutoFocus={focusList}
        onConfirm={async () => {
          if (toTrash === null || !confirmTargets(toTrash)) return
          await trashAssets(toTrash.assets)
          confirmed.current = true
          closeDrawerFor(toTrash.assets)
        }}
      >
        {trashShown !== null && trashShown.assets.length > 1 && <TargetNames assets={trashShown.assets} />}
      </ConfirmDialog>
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        tone="danger"
        title={deleteShown !== null && deleteShown.assets.length === 1 ? t('confirm.deleteNamed', { name: deleteShown.assets[0]?.name ?? '' }) : t('confirm.deleteTitle', { count: deleteShown?.assets.length ?? 0 })}
        description={t('confirm.deleteBody')}
        confirmLabel={t('confirm.deleteConfirm')}
        onCloseAutoFocus={focusList}
        onConfirm={async () => {
          if (toDelete === null || !confirmTargets(toDelete)) return
          const deleted = new Set(await deleteAssetsForever(toDelete.assets))
          confirmed.current = true
          closeDrawerFor(toDelete.assets.filter((asset) => deleted.has(asset.id)))
        }}
      >
        {deleteShown !== null && deleteShown.assets.length > 1 && <TargetNames assets={deleteShown.assets} />}
      </ConfirmDialog>
      <TagsDialog open={toTag !== null} count={tagTargets?.length ?? 0} onClose={() => setToTag(null)} onSubmit={(tags) => addTags(tagTargets ?? [], tags)} />
      <FolderDialog
        open={folderDialog !== null}
        mode={folderDialogShown?.mode ?? 'create'}
        initialName={folderDialogShown?.mode === 'rename' ? folderDisplayName(folderDialogShown.folder, tc) : ''}
        withAssets={folderDialogShown?.mode === 'create' ? folderDialogShown.withAssets.length : 0}
        onClose={() => setFolderDialog(null)}
        onSubmit={(name) =>
          folderDialogShown === null
            ? Promise.resolve(false)
            : folderDialogShown.mode === 'create'
              ? createFolder(name, folderDialogShown.withAssets)
              : renameFolder(folderDialogShown.folder, name)
        }
      />
      <FolderCoverDialog
        open={coverFor !== null}
        folder={coverShown}
        onClose={() => setCoverFor(null)}
        onSubmit={(imageId) => (coverShown === null ? Promise.resolve(false) : setCover(coverShown, imageId))}
      />
      <ConfirmDialog
        open={toDeleteFolder !== null}
        onOpenChange={(open) => !open && setToDeleteFolder(null)}
        tone="danger"
        title={t('folders.confirm.deleteTitle', { name: deleteFolderShown === null ? '' : folderDisplayName(deleteFolderShown, tc) })}
        description={t('folders.confirm.deleteBody', { count: deleteFolderShown?.count ?? 0 })}
        confirmLabel={t('folders.confirm.deleteConfirm')}
        onCloseAutoFocus={focusList}
        onConfirm={async () => {
          if (toDeleteFolder === null) return
          await deleteFolder(toDeleteFolder)
        }}
      />
      <BulkPostprocessDialog assets={toProcess} onClose={() => setToProcess(null)} />
    </div>
  )
}
