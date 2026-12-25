// 局部修色: paints on the model in the viewport, saving makes a new version (`texture_edit`). The default brush fills
// from the surrounding surface (viewer/paint/heal.ts).

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Bandage, Columns2, Eraser, Paintbrush, Pipette, Redo2, Rotate3d, Undo2 } from 'lucide-react'
import type { AppError } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import type { TextureEditBlock, TextureEditOpened } from '@shared/domain/textureEdit'
import { TEXTURE_EDIT_SESSION_TEXELS } from '@shared/domain/textureEdit'
import { ConfirmDialog } from '@/features/common/ConfirmDialog'
import { useHotkey } from '@/hooks'
import { errorMessage, useFormat, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { useActiveViewer } from '@/stores/viewer'
import { Button, Callout, Field, SegmentedControl, Slider, Spinner, Tooltip, cn } from '@/ui'
import type { SegmentedOption } from '@/ui'
import { PAINT_RADIUS } from '@/viewer'
import type { PaintImageInput, PaintSession, PaintState, PaintTool } from '@/viewer'
import { closeAskers, useLeaveDirty } from '../../shell/leaveGuard'
import type { Shown } from '../frame/useShown'
import { useWorkspace } from '../store'
import { PanelShell } from './PanelShell'
import { repairDraftId } from './unsavedDrafts'
import { useTextureMode } from './textureMode'

// All editable pictures open together up to TEXTURE_EDIT_SESSION_TEXELS, beyond that one is picked from a list.
type Status = 'waiting' | 'opening' | 'selecting' | 'blocked' | 'ready' | 'saved' | 'lost'
type BrushTool = Exclude<PaintTool, 'pick'>

const hex = ([r, g, b]: readonly [number, number, number]): string => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
const fromHex = (value: string): [number, number, number] | null => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)
  return m === null ? null : [parseInt(m[1] as string, 16), parseInt(m[2] as string, 16), parseInt(m[3] as string, 16)]
}

export function TextureRepair({ shown, version, top }: { shown: Shown; version: AssetVersion; top: (requestCloud: () => void, saving: boolean) => ReactNode }) {
  const { t } = useTranslation('workspace')
  const { t: tShell } = useTranslation('shell')
  const f = useFormat()
  const viewer = useActiveViewer((s) => s.viewer)
  const loadedVersionId = useActiveViewer((s) => s.versionId)
  const serial = useActiveViewer((s) => s.serial)
  const saved = useTextureMode((s) => s.saved)
  const setSaved = useTextureMode((s) => s.setSaved)
  const justSaved = saved !== null && saved.version.id === version.id

  const [status, setStatus] = useState<Status>(justSaved ? 'saved' : 'waiting')
  const [opened, setOpened] = useState<TextureEditOpened | null>(null)
  const [selectedImage, setSelectedImage] = useState<number | null>(null)
  const [paint, setPaint] = useState<PaintState | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [openError, setOpenError] = useState<AppError | null>(null)
  const [goTo, setGoTo] = useState<AssetVersion['id'] | null>(null)
  const session = useRef<PaintSession | null>(null)
  const sessionId = useRef<string | null>(null)
  const revision = useRef(1)
  const run = useRef(0)
  // refs, because a window close can arrive before the next render
  const savePending = useRef(false)
  const discardDestination = useRef<'restart' | 'cloud'>('restart')

  const end = useCallback(() => {
    run.current++
    if (session.current !== null) {
      const active = useActiveViewer.getState().viewer
      if (active !== null && active.painting === session.current) active.endPaint()
      session.current = null
    }
    if (sessionId.current !== null) {
      void invoke('library:textureEditClose', { sessionId: sessionId.current }).catch(() => undefined)
      sessionId.current = null
    }
    setPaint(null)
  }, [])

  const startPictures = useCallback(async (info: TextureEditOpened, indexes: readonly number[], chosen: number | null, mine: number) => {
    if (viewer === null) return
    setSelectedImage(chosen)
    setStatus('opening')
    const pictures: PaintImageInput[] = []
    for (const imageIndex of indexes) {
      const pixels = await invoke('library:textureEditPixels', { sessionId: info.sessionId, imageIndex })
      if (mine !== run.current) return
      pictures.push({ index: imageIndex, width: pixels.width, height: pixels.height, rgba: pixels.rgba })
    }
    const started = viewer.startPaint(pictures)
    if (started === null) {
      setStatus('lost')
      return
    }
    session.current = started
    started.on((state) => {
      if (session.current === started) setPaint(state)
    })
    revision.current = 1
    setStatus('ready')
  }, [viewer])

  const openFailed = useCallback((thrown: unknown, mine: number) => {
    if (mine !== run.current) return
    setOpened(null)
    setOpenError(asAppError(thrown))
    setStatus('blocked')
  }, [])

  const ready = viewer !== null && loadedVersionId === version.id && !shown.loading
  useEffect(() => {
    if (status !== 'waiting' || !ready) return
    // Without ?version the URL follows the current version, so pin this one before the session opens.
    if (shown.urlVersionId === null) {
      shown.setWhere({ versionId: version.id }, { replace: true })
      return
    }
    const mine = ++run.current
    setStatus('opening')
    void (async () => {
      try {
        const info = await invoke('library:textureEditOpen', { versionId: version.id })
        if (mine !== run.current) {
          void invoke('library:textureEditClose', { sessionId: info.sessionId }).catch(() => undefined)
          return
        }
        sessionId.current = info.sessionId
        setOpened(info)
        const editable = info.images.filter((image) => image.block === null)
        if (editable.length === 0) {
          setStatus('blocked')
          return
        }
        const texels = editable.reduce((sum, image) => sum + image.width * image.height, 0)
        if (editable.length > 1 && texels > TEXTURE_EDIT_SESSION_TEXELS) {
          setStatus('selecting')
          return
        }
        await startPictures(info, editable.map((image) => image.index), null, mine)
      } catch (thrown) {
        openFailed(thrown, mine)
      }
    })()
  }, [status, ready, viewer, version.id, shown.urlVersionId, shown.setWhere, startPictures, openFailed])

  // no side-by-side comparison in the viewport while a session is open
  const engaged = status === 'waiting' || status === 'opening' || status === 'selecting' || status === 'ready'
  useEffect(() => {
    useTextureMode.getState().setEngaged(engaged)
  }, [engaged])
  useEffect(() => () => useTextureMode.getState().setEngaged(false), [])

  // Restore the pin when the URL loses it (asset reopened from the list, version made current in History).
  useEffect(() => {
    if ((status === 'opening' || status === 'selecting' || status === 'ready') && shown.urlVersionId === null) shown.setWhere({ versionId: version.id }, { replace: true })
  }, [status, shown.urlVersionId, shown.setWhere, version.id])

  useEffect(() => end, [end])

  useEffect(() => {
    if (status === 'ready' && session.current !== null && (viewer === null || viewer.painting !== session.current)) {
      session.current = null
      end()
      setStatus('lost')
    }
  }, [serial, viewer, status, end])

  const dirty = status === 'ready' && paint !== null && paint.dirty
  // a stroke can be pending while the pixels are still unchanged
  const hasDraft = dirty || (status === 'ready' && paint?.busy === true)
  useLeaveDirty(repairDraftId(version.id), hasDraft, {
    title: saving ? t('repair.saveBusy.title') : tShell('leave.title'),
    description: saving ? t('repair.saveBusy.description') : tShell('leave.body', { what: t('repair.leave') }),
    confirmLabel: saving ? t('repair.saveBusy.confirm') : tShell('leave.confirm'),
    cancelLabel: tShell('leave.keep'),
    busy: saving
  })

  // Title-bar X and Alt+F4. Electron needs an explicit returnValue.
  useEffect(() => {
    const asks = (): boolean => savePending.current || session.current?.hasEdits === true || session.current?.current.busy === true
    const beforeUnload = (event: BeforeUnloadEvent): void => {
      if (!asks()) return
      event.preventDefault()
      event.returnValue = false
      setConfirmClose(true)
    }
    closeAskers.add(asks)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      closeAskers.delete(asks)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [])
  useEffect(() => {
    if (!saving && !hasDraft) setConfirmClose(false)
  }, [saving, hasDraft])

  useHotkey('ctrl+z', () => session.current?.undo(), { enabled: status === 'ready' })
  useHotkey('ctrl+shift+z', () => session.current?.redo(), { enabled: status === 'ready' })
  useHotkey('ctrl+y', () => session.current?.redo(), { enabled: status === 'ready' })

  const restart = useCallback(() => {
    end()
    setOpened(null)
    setSelectedImage(null)
    setOpenError(null)
    setStatus('waiting')
  }, [end])

  const requestCloud = useCallback(() => {
    if (savePending.current) return
    const current = session.current
    if (current?.hasEdits === true || current?.current.busy === true) {
      discardDestination.current = 'cloud'
      setConfirmDiscard(true)
    } else useTextureMode.getState().setMode('cloud')
  }, [])

  const save = useCallback(async () => {
    const current = session.current
    const id = sessionId.current
    if (current === null || id === null || saving) return
    const changes = current.beginSave()
    if (changes === null) return
    savePending.current = true
    setSaving(true)
    try {
      const result = await invoke('library:textureEditSave', { sessionId: id, revision: revision.current, images: changes.map(({ index, runs, rgb }) => ({ index, runs, rgb })) })
      revision.current++
      end()
      setSaved(result)
      setStatus('saved')
      shown.refetch()
      // navigates in the effect below, once the unsaved mark is gone
      setGoTo(result.version.id)
    } catch (thrown) {
      presentError(thrown, { title: t('repair.failed'), id: 'texture-repair-save' })
    } finally {
      savePending.current = false
      current.finishSave()
      setSaving(false)
    }
  }, [saving, end, setSaved, shown, t])
  useEffect(() => {
    if (goTo === null || dirty) return
    setGoTo(null)
    if (goTo !== version.id) shown.setWhere({ versionId: goTo })
  }, [goTo, dirty, shown, version.id])

  const tools: SegmentedOption<BrushTool>[] = [
    { value: 'heal', label: t('repair.tool.heal'), icon: <Bandage aria-hidden /> },
    { value: 'paint', label: t('repair.tool.paint'), icon: <Paintbrush aria-hidden /> },
    { value: 'erase', label: t('repair.tool.erase'), icon: <Eraser aria-hidden /> },
    { value: 'navigate', label: t('repair.tool.navigate'), icon: <Rotate3d aria-hidden /> }
  ]
  const tool: BrushTool = paint === null || paint.tool === 'pick' ? 'paint' : paint.tool
  const picking = paint !== null && paint.tool === 'pick'

  const blocks = opened === null ? [] : [...new Set(opened.images.map((image) => image.block).filter((b): b is Exclude<TextureEditBlock, null> => b !== null))]
  const editableCount = opened === null ? 0 : opened.images.filter((image) => image.block === null).length
  const selected = opened?.images.find((image) => image.index === selectedImage) ?? null
  const compareVersionId = useWorkspace((s) => s.compareVersionId)
  const before = status === 'saved' && saved !== null && saved.version.parentId !== null && shown.current?.id === saved.version.id ? (shown.versions.find((candidate) => candidate.id === saved.version.parentId) ?? null) : null
  const comparing = before !== null && compareVersionId === before.id
  const imageLabel = (image: TextureEditOpened['images'][number]): string => image.name ?? t('repair.image.fallback', { index: image.index + 1 })
  const materialLabel = (image: TextureEditOpened['images'][number]): string => f.list(image.materials.map((material) => material.name ?? t('repair.image.materialFallback', { index: material.index + 1 })))

  const footer =
    status === 'ready' ? (
      <div className="flex flex-col gap-2">
        <p className="text-xs text-subtle">{t('repair.target', { index: version.index })}</p>
        <div className="flex gap-2">
          <Button className="flex-1" variant={dirty ? 'primary' : 'secondary'} loading={saving} disabled={!dirty || saving || (paint?.busy ?? false)} onClick={() => void save()}>
            {saving ? t('repair.saving') : dirty ? t('repair.save') : t('repair.saveHint')}
          </Button>
          {dirty && (
            <Button variant="outline" disabled={saving} onClick={() => { discardDestination.current = 'restart'; setConfirmDiscard(true) }}>
              {t('repair.discard')}
            </Button>
          )}
        </div>
      </div>
    ) : undefined

  return (
    <PanelShell module="texture" shown={shown} target={version} footer={footer}>
      <div className="flex flex-col gap-4 p-4">
        {top(requestCloud, saving)}

        {(status === 'waiting' || status === 'opening') && (
          <div className="flex items-center gap-2 text-sm text-muted">
            <Spinner size="sm" />
            {status === 'opening' ? t('repair.preparing') : t('repair.waitingModel')}
          </div>
        )}

        {status === 'selecting' && opened !== null && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-fg">{t('repair.image.choose')}</p>
            <p className="text-xs text-subtle">{t('repair.image.chooseHint', { total: opened.images.length, editable: editableCount })}</p>
            {opened.images.filter((image) => image.block === null).map((image) => (
              <Button
                key={image.index}
                variant="outline"
                className="h-auto justify-start py-2 text-left"
                onClick={() => {
                  if (savePending.current || status !== 'selecting') return
                  const mine = ++run.current
                  void startPictures(opened, [image.index], image.index, mine).catch((thrown) => openFailed(thrown, mine))
                }}
              >
                <span className="flex min-w-0 flex-col gap-1 whitespace-normal break-words">
                  <span>{imageLabel(image)} · {image.width} × {image.height}</span>
                  <span className="text-xs text-subtle">{t('repair.image.materials', { names: materialLabel(image) })}</span>
                </span>
              </Button>
            ))}
            {blocks.map((block) => <p key={block} className="text-xs text-subtle">{t(`repair.blocked.${block}`)}</p>)}
          </div>
        )}

        {status === 'blocked' && (
          <Callout tone="warning" title={t('repair.blocked.title')}>
            <ul className="flex flex-col gap-1">
              {openError !== null && <li>{errorMessage(openError)}</li>}
              {openError === null && opened !== null && opened.images.length === 0 && <li>{t('repair.blocked.none')}</li>}
              {blocks.map((block) => (
                <li key={block}>{t(`repair.blocked.${block}`)}</li>
              ))}
            </ul>
          </Callout>
        )}

        {status === 'lost' && (
          <Callout tone="warning" action={<Button size="sm" variant="outline" onClick={restart}>{t('repair.saved.again')}</Button>}>
            {t('repair.lost')}
          </Callout>
        )}

        {status === 'saved' && saved !== null && (
          <Callout tone="success" title={t('repair.saved.title', { index: saved.version.index })}>
            <div className="flex flex-col gap-2">
              <p>{t('repair.saved.body', { before: f.bytes(saved.bytesBefore), after: f.bytes(saved.bytesAfter) })}</p>
              {!saved.madeCurrent && <p>{t('repair.saved.branch')}</p>}
              <div className="flex flex-wrap gap-2">
                {before !== null && (
                  <Button
                    size="sm"
                    variant={comparing ? 'secondary' : 'outline'}
                    leadingIcon={<Columns2 aria-hidden />}
                    aria-pressed={comparing}
                    onClick={() => useWorkspace.getState().setCompareVersion(comparing ? null : before.id)}
                  >
                    {comparing ? t('history.stopCompare') : t('repair.saved.compare', { index: before.index })}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSaved(null)
                    restart()
                  }}
                >
                  {t('repair.saved.again')}
                </Button>
              </div>
            </div>
          </Callout>
        )}

        {status === 'ready' && paint !== null && (
          <>
            <div className="flex flex-col gap-1">
              <p className="text-sm text-fg">{t('repair.intro')}</p>
              <p className="text-xs text-subtle">{t('repair.controls')}</p>
            </div>

            {opened !== null && opened.images.length > 1 && selected !== null && (
              <div className="flex flex-col gap-2 rounded-md border border-line p-2">
                <p className="text-xs text-fg">{t('repair.image.current', { name: imageLabel(selected), width: selected.width, height: selected.height })}</p>
                <p className="text-xs text-subtle">{t('repair.image.materials', { names: materialLabel(selected) })}</p>
                <p className="text-xs text-subtle">{t('repair.image.currentHint')}</p>
                {editableCount > 1 && <Button size="sm" variant="outline" disabled={saving} onClick={() => {
                  if (savePending.current) return
                  if (session.current?.hasEdits === true || session.current?.current.busy === true) { discardDestination.current = 'restart'; setConfirmDiscard(true) }
                  else restart()
                }}>{t('repair.image.change')}</Button>}
                {blocks.map((block) => <p key={block} className="text-xs text-subtle">{t(`repair.blocked.${block}`)}</p>)}
              </div>
            )}
            {opened !== null && selected === null && blocks.length > 0 && (
              <p className="text-xs text-subtle">
                {t('repair.pictures', { total: opened.images.length, editable: editableCount })} {blocks.map((block) => t(`repair.blocked.${block}`)).join(' ')}
              </p>
            )}

            <Field label={t('repair.tool.label')} hint={t(`repair.tool.${tool}Hint`)}>
              <SegmentedControl fullWidth options={tools} value={tool} onValueChange={(next) => session.current?.setTool(next)} />
            </Field>

            {(tool === 'paint' || picking) && (
              <Field label={t('repair.colour.label')} hint={picking ? t('repair.colour.pickHint') : undefined}>
                <div className="flex items-center gap-2">
                  <label className="relative size-8 shrink-0 cursor-default overflow-hidden rounded-md border border-line" style={{ backgroundColor: hex(paint.colour) }}>
                    <input
                      type="color"
                      className="absolute inset-0 size-full cursor-default opacity-0"
                      value={hex(paint.colour)}
                      onChange={(event) => {
                        const next = fromHex(event.target.value)
                        if (next !== null) session.current?.setColour(next)
                      }}
                    />
                  </label>
                  <span className="text-xs text-subtle tabular-nums">{hex(paint.colour).toUpperCase()}</span>
                  <Button
                    size="sm"
                    variant={picking ? 'primary' : 'outline'}
                    className="ml-auto"
                    leadingIcon={<Pipette aria-hidden />}
                    onClick={() => session.current?.setTool(picking ? 'paint' : 'pick')}
                  >
                    {picking ? t('repair.colour.picking') : t('repair.colour.pick')}
                  </Button>
                </div>
              </Field>
            )}

            {tool !== 'navigate' && (
              <Field label={t('repair.size.label')} hint={t('repair.size.hint')}>
                <Slider min={PAINT_RADIUS.min} max={PAINT_RADIUS.max} step={1} value={paint.radius} onValueChange={(value) => session.current?.setRadius(value)} />
              </Field>
            )}

            {tool === 'paint' && !picking && (
              <>
                <Field label={t('repair.opacity.label', { percent: Math.round(paint.opacity * 100) })} hint={t('repair.opacity.hint')}>
                  <Slider min={0.1} max={1} step={0.05} showValue={false} value={paint.opacity} onValueChange={(value) => session.current?.setOpacity(value)} />
                </Field>
                <Field label={t('repair.hardness.label', { percent: Math.round(paint.hardness * 100) })} hint={t('repair.hardness.hint')}>
                  <Slider min={0} max={1} step={0.05} showValue={false} value={paint.hardness} onValueChange={(value) => session.current?.setHardness(value)} />
                </Field>
              </>
            )}

            <div className="flex items-center gap-2">
              <Tooltip content="Ctrl+Z">
                <Button size="sm" variant="outline" leadingIcon={<Undo2 aria-hidden />} disabled={!paint.canUndo} onClick={() => session.current?.undo()}>
                  {t('repair.undo')}
                </Button>
              </Tooltip>
              <Tooltip content="Ctrl+Shift+Z">
                <Button size="sm" variant="outline" leadingIcon={<Redo2 aria-hidden />} disabled={!paint.canRedo} onClick={() => session.current?.redo()}>
                  {t('repair.redo')}
                </Button>
              </Tooltip>
              <button
                type="button"
                className={cn(
                  'ml-auto h-7 cursor-default rounded-md border border-line px-2.5 text-sm text-fg select-none transition-colors duration-150 hover:bg-hover',
                  paint.comparing && 'border-accent bg-accent/16 text-accent-text'
                )}
                disabled={!paint.dirty && !paint.comparing}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId)
                  session.current?.setCompare(true)
                }}
                onPointerUp={() => session.current?.setCompare(false)}
                onPointerCancel={() => session.current?.setCompare(false)}
                onLostPointerCapture={() => session.current?.setCompare(false)}
              >
                {paint.comparing ? t('repair.comparing') : t('repair.compare')}
              </button>
            </div>

            {paint.busy && !saving && (
              <div className="flex items-center gap-2 text-xs text-subtle">
                <Spinner size="sm" />
                {t('repair.working')}
              </div>
            )}

            {paint.notice !== null && (
              <Callout tone="info" compact>
                {t(`repair.notice.${paint.notice}`)}
              </Callout>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        tone={saving ? 'default' : 'danger'}
        title={saving ? t('repair.saveBusy.title') : t('repair.closeConfirm.title')}
        description={saving ? t('repair.saveBusy.description') : t('repair.closeConfirm.description')}
        confirmLabel={saving ? t('repair.saveBusy.confirm') : t('repair.closeConfirm.confirm')}
        cancelLabel={t('repair.closeConfirm.cancel')}
        onConfirm={() => {
          if (savePending.current) return
          restart()
          window.close()
        }}
      />

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        tone="danger"
        title={t('repair.discardConfirm.title')}
        description={t('repair.discardConfirm.description')}
        confirmLabel={t('repair.discardConfirm.confirm')}
        cancelLabel={t('repair.discardConfirm.cancel')}
        onConfirm={() => {
          if (savePending.current) return
          setConfirmDiscard(false)
          if (discardDestination.current === 'cloud') useTextureMode.getState().setMode('cloud')
          else restart()
        }}
      />
    </PanelShell>
  )
}
