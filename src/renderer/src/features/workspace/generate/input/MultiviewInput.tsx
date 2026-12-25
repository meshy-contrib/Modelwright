// One slot per view, pictures can be moved between slots.

import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, CircleCheck, Pencil, Plus, Scissors, Trash2, TriangleAlert } from 'lucide-react'
import { VIEW_SLOTS } from '@shared/domain/image'
import type { ViewSlot } from '@shared/domain/image'
import { ErrorCallout, Thumb } from '@/features/common'
import { FindingList, checkPreparedViews, worstSeverity } from '@/features/imageprep'
import { viewSetStatus } from '@/features/imageprep/engine'
import { useFormat, useTranslation } from '@/i18n'
import { PICTURE_ACCEPT, isPictureFile } from '@/lib/pictures'
import { presentError } from '@/lib/present-error'
import {
  Button,
  Callout,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Spinner,
  cn,
  toast
} from '@/ui'
import { usePlanContext } from '../context'
import { editEntry, fixEntry, intakeFile, intakeSheet } from '../intake'
import { useDraft } from '../store'
import { WorkProgress, usePasteImage } from './ImageInput'

const DRAG_TYPE = 'application/x-modelwright-view-slot'

export function MultiviewInput() {
  const { t } = useTranslation('generate')
  const f = useFormat()
  const plan = usePlanContext()
  const views = useDraft((s) => s.views)
  const viewFindings = useDraft((s) => s.viewFindings)
  const sheetNote = useDraft((s) => s.sheetNote)
  const work = useDraft((s) => s.work)
  const error = useDraft((s) => s.imageError)
  const provider = plan.provider
  const slots = plan.viewSlots
  const caps = plan.catalog.multiview
  const sheetInput = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState<ViewSlot | null>(null)
  const [comparing, setComparing] = useState(false)

  const status = viewSetStatus(views, caps, plan.model?.id ?? null)
  const firstEmpty = slots.find((slot) => views[slot] === undefined) ?? null
  usePasteImage((file) => {
    if (firstEmpty !== null) void intakeFile(file, firstEmpty, provider)
  }, firstEmpty !== null && work === null)

  const filled = VIEW_SLOTS.filter((slot) => views[slot] !== undefined)
  const setKey = filled.map((slot) => `${slot}:${views[slot]?.prepared.id}`).join('|')
  useEffect(() => {
    if (filled.length < 2) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setComparing(true)
      checkPreparedViews(views, provider, { signal: controller.signal }).then(
        (findings) => {
          if (controller.signal.aborted) return
          useDraft.getState().patch({ viewFindings: findings })
          setComparing(false)
        },
        () => {
          if (!controller.signal.aborted) setComparing(false)
        }
      )
    }, 400)
    return () => {
      clearTimeout(timer)
      controller.abort()
      setComparing(false)
    }
  }, [setKey, provider])

  const busySheet = work !== null && (work.target === 'sheet' || work.target === 'views')
  const held = (slot: ViewSlot): boolean => busySheet || (work !== null && work.target === slot)

  const move = (from: ViewSlot, to: ViewSlot): void => {
    if (from === to || held(from) || held(to)) return
    useDraft.getState().swapViews(from, to)
    useDraft.getState().patch({ sheetNote: null })
  }

  return (
    <div className="flex flex-col gap-3">
      {busySheet && <WorkProgress work={work} />}

      <div className="grid grid-cols-2 gap-2">
        {[...slots, ...filled.filter((slot) => !slots.includes(slot))].map((slot) => {
          const entry = views[slot]
          const required = caps?.required.includes(slot) === true || (caps?.views.length === 0 && slot === 'front')
          const busy = work !== null && work.target === slot
          const worst = entry !== undefined ? worstSeverity(entry.findings) : null
          const label = t(`multiview.slot.${slot}`)
          return (
            <div
              key={slot}
              className={cn(
                'relative flex flex-col gap-1 rounded-md border bg-raised p-1.5 transition-colors',
                over === slot ? 'border-accent bg-accent/10' : entry === undefined ? 'border-dashed border-line-strong' : 'border-line'
              )}
              onDragOver={(event) => {
                const types = Array.from(event.dataTransfer.types)
                if (!types.includes(DRAG_TYPE) && !(types.includes('Files') && work === null)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = types.includes(DRAG_TYPE) ? 'move' : 'copy'
                setOver(slot)
              }}
              onDragLeave={() => setOver((current) => (current === slot ? null : current))}
              onDrop={(event) => {
                event.preventDefault()
                setOver(null)
                const from = event.dataTransfer.getData(DRAG_TYPE) as ViewSlot | ''
                if (from !== '') {
                  move(from, slot)
                  return
                }
                const file = Array.from(event.dataTransfer.files).find(isPictureFile)
                if (file !== undefined) void intakeFile(file, slot, provider)
                else if (event.dataTransfer.files.length > 0) toast.error(t('image.notImage'))
              }}
            >
              <div className="flex h-5 items-center gap-1 px-0.5">
                <span className="text-sm text-fg">{label}</span>
                {slots.includes(slot) && <span className={cn('text-xs', required ? 'text-warning' : 'text-subtle')}>{required ? t('multiview.required') : t('multiview.optional')}</span>}
                {worst !== null && <TriangleAlert aria-hidden className={cn('ml-auto size-3.5', worst === 'block' ? 'text-danger' : worst === 'warn' ? 'text-warning' : 'text-info')} />}
              </div>
              {busy ? (
                <div className="flex aspect-square items-center justify-center rounded-sm bg-surface p-2">
                  <WorkProgress work={work} compact />
                </div>
              ) : entry !== undefined ? (
                <div
                  className="group/slot relative aspect-square cursor-grab overflow-hidden rounded-sm active:cursor-grabbing"
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, slot)
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                >
                  <Thumb src={entry.prepared.url} fit="contain" className="size-full border-0" style={{ width: '100%', height: '100%' }} />
                  <div className="absolute inset-x-0 bottom-0 flex justify-end gap-0.5 bg-scrim p-0.5 opacity-0 transition-opacity group-focus-within/slot:opacity-100 group-hover/slot:opacity-100">
                    <IconButton size="xs" label={t('image.edit')} onClick={() => void editEntry(slot, provider).catch((thrown: unknown) => presentError(thrown))}>
                      <Pencil aria-hidden />
                    </IconButton>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton size="xs" label={t('multiview.move')}>
                          <ArrowLeftRight aria-hidden />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {slots
                          .filter((other) => other !== slot)
                          .map((other) => (
                            <DropdownMenuItem key={other} disabled={held(other)} onSelect={() => move(slot, other)}>
                              {views[other] !== undefined ? t('multiview.swapWith', { slot: t(`multiview.slot.${other}`) }) : t('multiview.moveTo', { slot: t(`multiview.slot.${other}`) })}
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <IconButton size="xs" label={t('image.remove')} onClick={() => useDraft.getState().setView(slot, null)}>
                      <Trash2 aria-hidden />
                    </IconButton>
                  </div>
                </div>
              ) : (
                <label
                  className={cn('flex aspect-square cursor-default flex-col items-center justify-center gap-1 rounded-sm bg-surface text-subtle transition-colors', work === null ? 'hover:bg-hover hover:text-fg' : 'opacity-45')}
                  aria-label={t('multiview.add', { slot: label })}
                >
                  <Plus aria-hidden className="size-5" />
                  <input
                    type="file"
                    accept={PICTURE_ACCEPT.join(',')}
                    hidden
                    disabled={work !== null}
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file !== undefined) void intakeFile(file, slot, provider)
                    }}
                  />
                </label>
              )}
            </div>
          )
        })}
      </div>

      {error !== null && error.target !== 'image' && error.target !== 'batch' && (
        <ErrorCallout error={error.error} title={error.target === 'sheet' ? t('multiview.splitFailed') : error.target === 'views' ? t('multiview.viewsFailed') : t('image.failed')} compact onDismiss={() => useDraft.getState().patch({ imageError: null })} />
      )}

      {sheetNote !== null && (
        <Callout tone={sheetNote.confident ? 'info' : 'warning'} compact onDismiss={() => useDraft.getState().patch({ sheetNote: null })}>
          {sheetNote.confident
            ? sheetNote.assigned
              ? t(sheetNote.placed === sheetNote.parts ? 'multiview.splitPlaced' : 'multiview.splitAssigned', { count: sheetNote.parts })
              : t('multiview.splitDone', { count: sheetNote.parts })
            : t('multiview.splitUnsure')}
        </Callout>
      )}

      <p className={cn('flex items-center gap-1.5 text-sm', status.ok ? 'text-muted' : 'text-warning')}>
        {comparing ? <Spinner size="sm" /> : status.ok ? <CircleCheck aria-hidden className="size-3.5 text-success" /> : <TriangleAlert aria-hidden className="size-3.5" />}
        {comparing
          ? t('multiview.checking')
          : status.missing.length > 0
            ? t('multiview.statusMissing', { slots: f.list(status.missing.map((slot) => t(`multiview.slot.${slot}`))) })
            : status.unsupported.length > 0
              ? t('multiview.statusUnsupported', { slots: f.list(status.unsupported.map((slot) => t(`multiview.slot.${slot}`))) })
            : status.count < status.min
              ? t('multiview.statusTooFew', { min: status.min, count: status.count })
              : status.count > status.max
                ? t('multiview.statusTooMany', { max: status.max, count: status.count })
                : t('multiview.statusOk', { count: status.count })}
      </p>

      {viewFindings.length > 0 && (
        <FindingList
          findings={viewFindings}
          onFix={
            work === null
              ? (fix, finding) => {
                  if (finding.view !== null) void fixEntry(finding.view, fix, provider).catch((thrown: unknown) => presentError(thrown))
                }
              : undefined
          }
        />
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" leadingIcon={<Scissors aria-hidden />} disabled={work !== null} onClick={() => sheetInput.current?.click()}>
          {t('multiview.split')}
        </Button>
        <input
          ref={sheetInput}
          type="file"
          accept={PICTURE_ACCEPT.join(',')}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file !== undefined) void intakeSheet(file, provider)
          }}
        />
        {status.count > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const draft = useDraft.getState()
              for (const slot of filled) draft.setView(slot, null)
              draft.patch({ sheetNote: null })
            }}
          >
            {t('multiview.clear')}
          </Button>
        )}
      </div>
      <p className="text-xs text-subtle">{t('multiview.hint')}</p>
    </div>
  )
}
