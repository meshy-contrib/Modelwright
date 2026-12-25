import { useEffect, useState } from 'react'
import { Check, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import type { VersionId } from '@shared/common'
import { gradeOf } from '@shared/domain/asset'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { ConfirmDialog } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useLibraryStore } from '@/stores'
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Section,
  cn
} from '@/ui'
import { GradeBadge, useGradeQualifier } from '../components'
import { useLastValue } from '../hooks'
import { VERSION_LABEL_MAX_LENGTH } from '../model'
import { versionGradeScope } from './grade'

function LabelDialog({ version, onClose }: { version: AssetVersion | null; onClose: () => void }) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const shown = useLastValue(version)

  useEffect(() => {
    if (version !== null) setText(version.label ?? '')
  }, [version])

  const save = (): void => {
    if (version === null || busy) return
    const label = text.trim()
    setBusy(true)
    useLibraryStore
      .getState()
      .labelVersion(version.id, label === '' ? null : label)
      .then(
        () => {
          setBusy(false)
          onClose()
        },
        (thrown: unknown) => {
          setBusy(false)
          presentError(thrown, { title: t('failed.version') })
        }
      )
  }

  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent size="sm" className="app-no-drag">
        <DialogHeader>
          <DialogTitle>{t('versions.renameTitle')}</DialogTitle>
          <DialogDescription>{t('versions.renameBody', { index: shown?.index ?? 1 })}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Input
            value={text}
            maxLength={VERSION_LABEL_MAX_LENGTH}
            placeholder={t('versions.renamePlaceholder')}
            aria-label={t('versions.renameTitle')}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                save()
              }
            }}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" aria-disabled={busy || undefined} onClick={() => !busy && onClose()}>
            {tc('action.cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            {tc('action.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface VersionsSectionProps {
  asset: Asset
  /** Oldest first. */
  versions: readonly AssetVersion[]
  viewedId: VersionId
  onView: (versionId: VersionId) => void
  readOnly: boolean
}

export function VersionsSection({ asset, versions, viewedId, onView, readOnly }: VersionsSectionProps) {
  const { t } = useTranslation('assets')
  const f = useFormat()
  const [labelling, setLabelling] = useState<AssetVersion | null>(null)
  const [deleting, setDeleting] = useState<AssetVersion | null>(null)
  const [pending, setPending] = useState<VersionId | null>(null)
  const deletingShown = useLastValue(deleting)
  const newestFirst = [...versions].reverse()
  const only = versions.length <= 1
  const qualifier = useGradeQualifier()

  const makeCurrent = (version: AssetVersion): void => {
    setPending(version.id)
    useLibraryStore
      .getState()
      .setCurrentVersion(asset.id, version.id)
      .then(
        () => setPending(null),
        (thrown: unknown) => {
          setPending(null)
          presentError(thrown, { title: t('failed.version') })
        }
      )
  }

  const remove = async (version: AssetVersion): Promise<void> => {
    try {
      await useLibraryStore.getState().deleteVersion(version.id)
    } catch (thrown) {
      presentError(thrown, { title: t('failed.version') })
      throw thrown
    }
  }

  return (
    <Section title={t('versions.title')} summary={String(versions.length)} contentClassName="px-2.5 pt-0 pb-3">
      <ol className="flex flex-col gap-0.5">
        {newestFirst.map((version) => {
          const current = version.id === asset.currentVersionId
          const viewed = version.id === viewedId
          const triangles = version.stats?.triangles ?? null
          return (
            <li
              key={version.id}
              className={cn('group/version relative flex items-center gap-2.5 rounded-md py-1.5 pr-1 pl-1.5 transition-colors duration-100', viewed ? 'bg-accent/12' : 'hover:bg-hover/60')}
            >
              <button
                type="button"
                aria-label={t('versions.view', { index: version.index })}
                aria-pressed={viewed}
                className="absolute inset-0 cursor-default rounded-md -outline-offset-2"
                onClick={() => onView(version.id)}
              />
              <span
                className={cn(
                  'pointer-events-none relative flex h-6 w-9 shrink-0 items-center justify-center rounded-xs text-xs font-semibold tabular-nums',
                  current ? 'bg-accent-solid text-accent-fg' : 'bg-hover text-muted'
                )}
              >
                v{version.index}
              </span>
              <span className="pointer-events-none relative flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5 text-base leading-5 text-fg">
                  <span className="shrink-0">{t(`versions.op.${version.op}`)}</span>
                  {version.label !== null && (
                    <span className="truncate text-muted">
                      {t('versions.note', { label: version.label })}
                    </span>
                  )}
                  {current && (
                    <Badge tone="accent" size="sm" className="shrink-0">
                      {t('versions.current')}
                    </Badge>
                  )}
                </span>
                <span className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-subtle tabular-nums">
                  <span className="shrink-0" title={f.dateTime(version.createdAt)}>
                    {f.relativeTime(version.createdAt)}
                  </span>
                  {triangles !== null && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="truncate">
                        {t('card.triangles', { value: f.number(triangles) })}
                      </span>
                    </>
                  )}
                </span>
              </span>
              <span className="relative flex shrink-0 items-center gap-1">
                {/* invisible until hover, keeps the grades in one column */}
                {!readOnly && !current && (
                  <Button
                    size="sm"
                    variant="outline"
                    loading={pending === version.id}
                    className="h-6 px-2 text-xs opacity-0 group-hover/version:opacity-100 focus-visible:opacity-100 data-[loading]:opacity-100"
                    onClick={() => makeCurrent(version)}
                  >
                    {t('versions.setCurrent')}
                  </Button>
                )}
                <span className="flex w-5 shrink-0 justify-center">
                  <GradeBadge grade={gradeOf(version)} size="sm" hideUngraded qualifier={qualifier(versionGradeScope(version))} />
                </span>
                {!readOnly && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton size="xs" label={t('versions.more')} tooltip={false}>
                        <Ellipsis aria-hidden />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-44">
                      <DropdownMenuItem icon={<Check aria-hidden />} disabled={current} onSelect={() => makeCurrent(version)}>
                        {t('versions.setCurrent')}
                      </DropdownMenuItem>
                      <DropdownMenuItem icon={<Pencil aria-hidden />} onSelect={() => setLabelling(version)}>
                        {t('versions.rename')}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem danger icon={<Trash2 aria-hidden />} disabled={only} onSelect={() => setDeleting(version)}>
                        {t('versions.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </span>
            </li>
          )
        })}
      </ol>
      {only && !readOnly && <p className="px-1.5 pt-1.5 text-xs text-subtle">{t('versions.deleteOnly')}</p>}

      <LabelDialog version={labelling} onClose={() => setLabelling(null)} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        tone="danger"
        title={t('confirm.versionTitle', { index: deletingShown?.index ?? 1 })}
        description={t('confirm.versionBody')}
        confirmLabel={t('confirm.versionConfirm')}
        onConfirm={() => (deleting !== null ? remove(deleting) : undefined)}
      />
    </Section>
  )
}
