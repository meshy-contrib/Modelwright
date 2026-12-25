import { useState } from 'react'
import type { ReactNode } from 'react'
import { ChevronDown, FolderOpen, LocateFixed, Send, TriangleAlert } from 'lucide-react'
import type { ConnectedEditor, Delivery, UnityProject } from '@shared/domain/engine'
import { AssetThumb, ErrorCallout, Thumb } from '@/features/common'
import { resendDelivery } from '@/features/dialogs'
import { describeError, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { findProject, useAssetDetail, useEngineStore, useJob } from '@/stores'
import { Badge, Button, Callout, IconButton, cn, toast } from '@/ui'
import { deliveryFolder, deliveryPhase, givenUpQuestion, playgroundNextKey, pluginWarningsOf, sceneReceiptKey, warningOf } from '../model'
import { revealInUnity } from '../reveal'
import { JobFormatQuestion } from './JobFormatQuestion'
import { DeliveryStatusLabel, FormatBadge, LevelBadge } from './badges'

function Fact({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2 text-sm">
      <dt className="w-20 shrink-0 text-subtle">{label}</dt>
      <dd className={cn('min-w-0 flex-1 break-all text-fg', mono && 'font-mono')} data-selectable>
        {children}
      </dd>
    </div>
  )
}

export interface DeliveryRowProps {
  delivery: Delivery
  project: UnityProject | undefined
  editor: ConnectedEditor | null
  showProject: boolean
}

export function DeliveryRow({ delivery, project, editor, showProject }: DeliveryRowProps) {
  const { t } = useTranslation('engine')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const locale = useLocale()
  const [open, setOpen] = useState(false)
  const [revealing, setRevealing] = useState(false)
  // the record itself has no thumbnail
  const { asset } = useAssetDetail(delivery.assetId)
  const job = useJob(delivery.jobId)

  const phase = deliveryPhase(delivery.status)
  const folder = deliveryFolder(delivery)
  const ack = delivery.ack
  const nextKey = ack !== null ? playgroundNextKey(ack, delivery.options.playground === true) : null
  const question = delivery.status === 'needs_choice' && delivery.decision !== null && delivery.decision.action === 'ask' ? delivery.decision : null
  const asking = question !== null && job !== undefined && job.status === 'needs_attention' && job.attention?.type === 'format_choice'
  // cancelled at the format question
  const abandoned = givenUpQuestion(delivery)
  const gaveUp = abandoned !== null
  const filesKept = gaveUp ? warningOf(delivery.warnings, 'abandoned_files_kept') : null
  // replaced by a cloud conversion or a later send
  const superseded = phase === 'failed' ? null : warningOf(delivery.warnings, 'superseded')
  // e.g. no glTF importer
  const notImported = delivery.status === 'written' ? warningOf(delivery.warnings, 'import_not_done') : null
  const appWarnings = delivery.warnings.filter((warning) => warning !== filesKept && warning !== superseded && warning !== notImported).map((warning) => text(warning))
  const pluginWarnings = pluginWarningsOf(ack)
  const warningCount = appWarnings.length + pluginWarnings.length

  const canReveal = ack !== null && ack.prefabPath !== null
  const revealBlocked = !canReveal ? t('history.revealNoPrefab') : editor === null ? t('history.revealOffline') : null

  const reveal = (): void => {
    if (revealing || revealBlocked !== null) return
    setRevealing(true)
    const id = `reveal-${delivery.id}`
    void revealInUnity(delivery.id)
      .then((outcome) => {
        if (outcome.kind === 'done') toast.success(t('history.revealed'), { id, description: delivery.assetName })
        else if (outcome.kind === 'deferred') toast.info(t('history.revealDeferred'), { id, description: outcome.message, duration: 8000 })
        else presentError(outcome.error, { title: t('history.revealFailed'), id, onRetry: reveal })
      })
      .finally(() => setRevealing(false))
  }

  // main refuses folders of unlisted projects
  const moved = useEngineStore((s) => findProject(s.missingProjects, delivery.projectPath) !== undefined)
  const folderBlocked = folder !== null && project === undefined && editor === null ? (moved ? t('missing.title', { name: delivery.projectName }) : t('history.folderUnlisted')) : null

  const showFolder = (): void => {
    if (folder === null || folderBlocked !== null) return
    invoke('app:showInFolder', { path: folder }).catch((thrown: unknown) => presentError(thrown, { title: t('history.folderFailed'), id: `folder-${delivery.id}` }))
  }

  const resend = (): void => resendDelivery(delivery)

  let line: ReactNode
  if (phase === 'failed' && delivery.error !== null) {
    line = <span className="text-danger">{describeError(delivery.error, locale).message}</span>
  } else if (superseded !== null) {
    line = text(superseded)
  } else if (delivery.status === 'deferred') {
    line = t('history.deferredHint')
  } else if (notImported !== null) {
    line = <span className="text-warning">{text(notImported)}</span>
  } else if (delivery.status === 'written' && delivery.serviceLevel !== 'B') {
    line = t(delivery.serviceLevel === 'A1' ? 'history.writtenA1' : 'history.writtenA0')
  } else {
    line = null
  }

  return (
    <li className={cn('flex min-w-0 flex-col rounded-md border bg-panel', phase === 'question' ? 'border-warning/35' : 'border-line')}>
      <div className="flex min-w-0 items-center gap-3 py-2 pr-2 pl-2.5">
        {asset !== null ? <AssetThumb asset={asset} size={40} /> : <Thumb src={null} size={40} />}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-base text-fg" title={delivery.assetName}>
              {delivery.assetName !== '' ? delivery.assetName : delivery.slug}
            </span>
            {delivery.format !== null && <FormatBadge format={delivery.format} size="sm" />}
            {delivery.serviceLevel !== null && !(delivery.serviceLevel === 'A1' && delivery.status === 'imported') && <LevelBadge level={delivery.serviceLevel} size="sm" />}
            {delivery.revision > 1 && (
              <Badge size="sm" appearance="outline">
                {t('history.revision', { revision: delivery.revision })}
              </Badge>
            )}
            {warningCount > 0 && (
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="inline-flex shrink-0 cursor-default items-center gap-1 rounded-xs text-xs text-warning tabular-nums hover:underline"
                aria-label={t('history.warnings', { count: warningCount })}
              >
                <TriangleAlert aria-hidden className="size-3" />
                {warningCount}
              </button>
            )}
          </div>
          <p className="min-w-0 truncate text-sm text-subtle">
            {showProject && <span className="text-muted">{delivery.projectName}</span>}
            {showProject && delivery.targetDir !== null && ' · '}
            {delivery.targetDir !== null && (
              <span className="font-mono" title={delivery.targetDir}>
                {delivery.targetDir}
              </span>
            )}
          </p>
          {line !== null && (
            <p className="min-w-0 truncate text-sm text-muted" title={typeof line === 'string' ? line : undefined}>
              {line}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          <DeliveryStatusLabel status={delivery.status} />
          <span className="text-xs text-subtle tabular-nums" title={f.dateTime(delivery.createdAt)}>
            {f.relativeTime(delivery.createdAt)}
          </span>
        </div>
        <div className="flex shrink-0 items-center">
          <IconButton
            label={revealBlocked ?? t('history.reveal')}
            size="sm"
            loading={revealing}
            aria-disabled={revealBlocked !== null || undefined}
            onClick={reveal}
          >
            <LocateFixed aria-hidden />
          </IconButton>
          <IconButton
            label={folderBlocked ?? t('history.openFolder')}
            size="sm"
            disabled={folder === null}
            aria-disabled={folderBlocked !== null || undefined}
            onClick={showFolder}
          >
            <FolderOpen aria-hidden />
          </IconButton>
          <IconButton label={t('history.resend')} size="sm" onClick={resend}>
            <Send aria-hidden />
          </IconButton>
          <IconButton
            label={open ? tc('action.hideDetails') : tc('action.details')}
            size="sm"
            tooltip={false}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <ChevronDown aria-hidden className={cn('transition-transform duration-150', open && 'rotate-180')} />
          </IconButton>
        </div>
      </div>

      {question !== null && asking && (
        <div className="border-t border-line px-3 py-3">
          <JobFormatQuestion job={job} decision={question} project={project ?? null} connected={editor !== null} versionId={delivery.versionId} options={delivery.options} />
        </div>
      )}
      {abandoned !== null && (
        <div className="flex min-w-0 items-center gap-3 border-t border-line px-3 py-2.5">
          <p className="min-w-0 flex-1 text-sm text-muted">
            {filesKept !== null ? text(filesKept) : t('history.gaveUp', { reason: text(abandoned.reason) })}
          </p>
          <Button size="sm" variant="outline" leadingIcon={<Send aria-hidden />} onClick={resend}>
            {t('history.resend')}
          </Button>
        </div>
      )}

      {open && (
        <div className="flex flex-col gap-3 border-t border-line px-3 py-3">
          {delivery.error !== null && <ErrorCallout compact error={delivery.error} />}
          {warningCount > 0 && (
            <ul className="flex flex-col gap-1.5">
              {appWarnings.map((warning, index) => (
                <li key={`a${index}`}>
                  <Callout compact tone="warning">
                    {warning}
                  </Callout>
                </li>
              ))}
              {pluginWarnings.map((warning, index) => (
                <li key={`p${index}`}>
                  <Callout compact tone="warning" title={t('history.fromUnity')}>
                    {warning}
                  </Callout>
                </li>
              ))}
            </ul>
          )}

          {ack !== null && (
            <section className="flex flex-col gap-1.5">
              <h4 className="text-sm font-semibold text-muted">{t('history.receipt')}</h4>
              <dl className="flex flex-col gap-1">
                {ack.prefabPath !== null && (
                  <Fact label={t('receipt.prefab')} mono>
                    {ack.prefabPath}
                  </Fact>
                )}
                {ack.modelPath !== null && (
                  <Fact label={t('receipt.model')} mono>
                    {ack.modelPath}
                  </Fact>
                )}
                <Fact label={t('receipt.mesh')}>
                  {t('receipt.meshValue', { count: ack.materials, triangles: f.number(ack.triangles), vertices: f.number(ack.vertices), materials: f.number(ack.materials) })}
                </Fact>
                {ack.measuredSize !== null && <Fact label={t('receipt.size')}>{f.dimensions(ack.measuredSize)}</Fact>}
                <Fact label={t('receipt.scene')}>{t(sceneReceiptKey(ack, delivery.options.playground === true))}</Fact>
                <Fact label={t('receipt.duration')}>{ack.durationMs < 1000 ? t('receipt.underOneSecond') : f.duration(ack.durationMs)}</Fact>
              </dl>
              {nextKey !== null && (
                <p className="text-sm text-fg">{t(nextKey)}</p>
              )}
            </section>
          )}

          <section className="flex flex-col gap-1.5">
            <h4 className="text-sm font-semibold text-muted">{t('history.record')}</h4>
            <dl className="flex flex-col gap-1">
              <Fact label={t('record.project')} mono>
                {delivery.projectPath}
              </Fact>
              {delivery.targetDir !== null && (
                <Fact label={t('record.folder')} mono>
                  {delivery.targetDir}
                </Fact>
              )}
              {delivery.files.length > 0 && (
                <Fact label={t('record.files')}>
                  <span className="flex flex-col gap-0.5">
                    {delivery.files.map((file) => (
                      <span key={file.name} className="flex items-baseline gap-2">
                        <span className="min-w-0 break-all font-mono">{file.name}</span>
                        <span className="shrink-0 text-subtle tabular-nums">{f.bytes(file.bytes)}</span>
                      </span>
                    ))}
                  </span>
                </Fact>
              )}
              <Fact label={t('record.sentAt')}>{f.dateTime(delivery.createdAt)}</Fact>
              {delivery.pluginUpgrade != null && (
                <Fact label={t('record.plugin')}>
                  {t(`upgrade.${delivery.pluginUpgrade.outcome}`, { from: delivery.pluginUpgrade.from, to: delivery.pluginUpgrade.to })}
                </Fact>
              )}
              <Fact label={t('record.id')} mono>
                {delivery.id}
              </Fact>
            </dl>
          </section>
        </div>
      )}
    </li>
  )
}
