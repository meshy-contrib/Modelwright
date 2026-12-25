import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleAlert, CircleCheck, Cloud, Copy, FolderOpen, TriangleAlert } from 'lucide-react'
import { detailsOf } from '@shared/common'
import type { AppError } from '@shared/common'
import type { AssetFileFormat, AssetVersion } from '@shared/domain/asset'
import { isAbsoluteFsPath } from '@shared/domain/engine'
import type { ExportRequest, ExportResult } from '@shared/ipc/contract'
import { EXPORT_VERSIONS_MAX } from '@shared/ipc/limits'
import { AssetThumb, Thumb } from '@/features/common'
import type { GlobalDialogProps } from '@/features/dialogs/types'
import { useAsyncCallback, useInvokeAction } from '@/hooks'
import { describeError, useLocale, useText, useTranslation } from '@/i18n'
import { asAppError } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  RadioCards,
  SegmentedControl,
  Spinner,
  cn,
  toast
} from '@/ui'
import type { RadioCardOption } from '@/ui'
import { invoke } from '@/ipc/client'
import { CloudFooter, ProviderField, UnavailableNotice } from '../panels/cloud/CloudParts'
import { sourceProblem } from '../panels/cloud/source'
import { SourceProblemNotice } from '../panels/cloud/SourceProblemNotice'
import { useCloudOp, useOpProviders } from '../panels/cloud/useCloudOp'
import type { SpecOf } from '../panels/cloud/useCloudOp'
import { hasUnsavedDraft } from '../panels/unsavedDrafts'
import { useExportTargets } from './useExportTargets'
import type { ExportTarget } from './useExportTargets'

type ExportFormat = ExportRequest['format']
type FileFormat = Exclude<ExportFormat, 'original'>

const FORMATS: readonly ExportFormat[] = ['original', 'glb', 'obj', 'stl', 'ply', 'fbx', 'usdz', '3mf']
/** Formats made from a GLB. Others need a file from the provider. */
const LOCAL: readonly ExportFormat[] = ['glb', 'obj', 'stl', 'ply']
const DEST_KEY = 'modelwright.export.dest'

type Availability =
  /** stored file, copied */
  | 'copy'
  /** made from the GLB */
  | 'convert'
  | 'needsGlb'
  /** OBJ, STL and PLY are made from static models only */
  | 'rigged'
  /** provider-only format without a file */
  | 'missing'
  | 'pending'
  /** version deleted */
  | 'gone'
  /** lookup failed, main decides at export */
  | 'unknown'

function hasFile(version: AssetVersion, format: FileFormat): boolean {
  const wanted: AssetFileFormat = format
  return version.files.some((file) => (file.role === 'model' || file.role === 'model_export') && file.format === wanted)
}

function availabilityOf(target: ExportTarget, format: ExportFormat, lookup: 'loading' | 'failed' | 'done'): Availability {
  const version = target.version
  if (version === null) return lookup === 'loading' ? 'pending' : lookup === 'failed' ? 'unknown' : 'gone'
  if (format === 'original') return 'copy'
  if (hasFile(version, format)) return 'copy'
  if (LOCAL.includes(format)) {
    if (version.modelFormat !== 'glb') return 'needsGlb'
    return version.flags.rigged || version.flags.animated ? 'rigged' : 'convert'
  }
  return 'missing'
}

function isExportable(state: Availability): boolean {
  return state === 'copy' || state === 'convert' || state === 'unknown'
}

function rememberedDest(): string {
  try {
    return window.localStorage.getItem(DEST_KEY) ?? ''
  } catch {
    return ''
  }
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** `error.details.reason` for a rejected `ExportRequest.fileName`. */
const FILE_NAME_REASONS = ['empty', 'too_long', 'characters', 'reserved', 'trailing'] as const

function fileNameReason(error: AppError): string | null {
  const reason = detailsOf(error)['reason']
  return error.kind === 'validation' && typeof reason === 'string' && (FILE_NAME_REASONS as readonly string[]).includes(reason) ? reason : null
}

/** The destination folder cannot be reached or created; main names it in `details.path`. */
function isFolderFailure(error: AppError): boolean {
  return error.kind === 'io' && typeof detailsOf(error)['path'] === 'string'
}

/** Name without a model extension. */
function stemOf(name: string): string {
  const trimmed = name.trim()
  const stem = trimmed.replace(/\.(glb|gltf|obj|stl|ply|fbx|usdz|3mf)$/i, '').trimEnd()
  return stem === '' ? trimmed : stem
}

function TargetList({ targets, availability, format }: { targets: readonly ExportTarget[]; availability: readonly Availability[]; format: ExportFormat }) {
  const { t } = useTranslation('workspace')
  return (
    <ul className="flex max-h-[124px] flex-col overflow-y-auto rounded-md border border-line bg-raised p-1">
      {targets.map((target, index) => {
        const state = availability[index] ?? 'unknown'
        const skipped = state === 'needsGlb' || state === 'rigged' || state === 'missing' || state === 'gone'
        return (
          <li key={target.versionId} className="flex items-center gap-2 rounded-sm px-1.5 py-1 text-sm">
            {target.version !== null ? (
              <AssetThumb asset={target.version} size={24} className={cn('rounded-xs', skipped && 'opacity-50')} />
            ) : (
              <Thumb src={null} size={24} className="rounded-xs opacity-50" />
            )}
            <span className={cn('min-w-0 flex-1 truncate', skipped ? 'text-subtle' : 'text-fg')}>{target.asset?.name ?? t('export.target.unnamed')}</span>
            {target.version !== null && <span className="shrink-0 text-xs text-subtle tabular-nums">{t('actionBar.version', { index: target.version.index })}</span>}
            <span className={cn('w-[156px] shrink-0 truncate text-right text-xs', skipped ? 'text-warning' : 'text-muted')}>
              {t(`export.target.${state}`, { format: format === 'original' ? t('export.format.original.name') : format.toUpperCase() })}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function CloudConvert({ target, format, onDone }: { target: ExportTarget & { version: AssetVersion }; format: 'fbx' | 'usdz' | '3mf'; onDone: () => void }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const { version } = target
  const providers = useOpProviders('convert', version, target)
  const { caps, catalog, provider } = providers
  const rigged = version.flags.rigged || version.flags.animated
  const offered = caps !== null && (rigged ? caps.riggedFormats : caps.formats).includes(format)
  const problem = caps !== null && provider !== null ? sourceProblem(caps.source, version, provider) : null

  const spec = useMemo<SpecOf<'convert'> | null>(() => {
    if (caps === null || !offered || problem !== null) return null
    return {
      op: 'convert',
      format,
      quad: false,
      targetFaces: null,
      textureSize: null,
      // engines expect PNG next to an FBX
      textureFormat: caps.textureFormats.includes('png') ? 'png' : null,
      pivotToBottomCenter: false,
      flattenBottom: false,
      scaleFactor: 1,
      forwardAxis: null,
      withAnimation: rigged && caps.options.includes('withAnimation'),
      animateInPlace: false,
      packUv: false,
      bake: false,
      extra: {}
    }
  }, [caps, offered, problem, format, rigged])
  const onFixed = useCallback(() => undefined, [])
  const cloud = useCloudOp({ op: 'convert', version, provider, spec, onFixed, onSubmitted: onDone })

  if (providers.unavailable === 'loading') return <Spinner className="text-subtle" />
  if (providers.unavailable !== null || caps === null || catalog === null || provider === null) return <UnavailableNotice reason={providers.unavailable ?? 'unsupported'} op="convert" onNavigate={onDone} />
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-raised p-3">
      <div className="flex items-start gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent/16 text-accent-text">
          <Cloud aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-base font-semibold text-fg">{t('export.cloud.title', { format: format.toUpperCase() })}</p>
          <p className="text-sm text-muted">{t('export.cloud.description', { format: format.toUpperCase() })}</p>
        </div>
      </div>
      <ProviderField providers={providers} version={version} />
      {!offered && (
        <Callout compact tone="warning">
          {t(rigged ? 'export.cloud.notOfferedRigged' : 'export.cloud.notOffered', { provider: text(catalog.label), format: format.toUpperCase() })}
        </Callout>
      )}
      {problem !== null && <SourceProblemNotice problem={problem} provider={text(catalog.label)} />}
      {offered && problem === null && <CloudFooter state={cloud} catalog={catalog} submitLabel={t('export.cloud.submit', { format: format.toUpperCase() })} onNavigate={onDone} />}
    </div>
  )
}

function ResultView({ result, skipped, targets, destDir }: { result: ExportResult; skipped: number; targets: readonly ExportTarget[]; destDir: string }) {
  const { t } = useTranslation('workspace')
  const locale = useLocale()
  const first = result.files[0]

  const copyPath = (): void => {
    navigator.clipboard.writeText(destDir).then(
      () => toast.success(t('export.result.pathCopied'), { id: 'export-path', description: destDir }),
      () => toast.error(t('export.result.copyFailed'), { id: 'export-path' })
    )
  }
  const reveal = useInvokeAction('app:showInFolder', {
    onError: () =>
      toast.error(t('export.result.openFailed'), { id: 'export-open', description: t('export.result.openFailedHint'), action: { label: t('export.result.copyPath'), onClick: copyPath } })
  })

  const nameOf = (versionId: string): string => {
    const target = targets.find((candidate) => candidate.versionId === versionId)
    if (target?.asset == null || target.version === null) return t('export.target.unnamed')
    return `${target.asset.name} · ${t('actionBar.version', { index: target.version.index })}`
  }

  return (
    <div className="flex flex-col gap-3">
      {result.files.length > 0 ? (
        <Callout tone="success" title={t('export.result.done', { count: result.files.length })}>
          <span data-selectable className="break-all">
            {destDir}
          </span>
        </Callout>
      ) : (
        <Callout tone="danger" title={t('export.result.nothing')} />
      )}
      {result.files.length > 0 && (
        <ul className="flex max-h-44 flex-col gap-0.5 overflow-y-auto rounded-md border border-line bg-raised p-1.5">
          {result.files.map((file) => (
            <li key={file} className="flex items-center gap-2 px-1.5 py-0.5 text-sm" title={file}>
              <Check aria-hidden className="size-3.5 shrink-0 text-success" />
              <span data-selectable className="truncate font-mono text-xs text-muted">
                {file.startsWith(destDir) ? file.slice(destDir.length).replace(/^[\\/]/, '') : baseName(file)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {skipped > 0 && <p className="text-sm text-muted">{t('export.result.skipped', { count: skipped })}</p>}
      {result.failed.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted">{t('export.result.failed', { count: result.failed.length })}</p>
          <ul className="flex flex-col gap-1.5">
            {result.failed.map((failure) => (
              <li key={failure.versionId} className="flex items-start gap-2 rounded-md border border-danger/35 bg-danger/8 px-2.5 py-2 text-sm">
                <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-danger" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-fg">{nameOf(failure.versionId)}</span>
                  <span className="text-xs text-muted">{describeError(failure.error, locale).message}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {first !== undefined && (
        <div className="flex items-center gap-2">
          <Button variant="secondary" leadingIcon={<FolderOpen aria-hidden />} loading={reveal.loading} onClick={() => void reveal.run({ path: first })}>
            {t('export.result.open')}
          </Button>
          <Button variant="ghost" leadingIcon={<Copy aria-hidden />} onClick={copyPath}>
            {t('export.result.copyPath')}
          </Button>
        </div>
      )}
    </div>
  )
}

export default function ExportDialog({ versionIds, onClose }: GlobalDialogProps) {
  const { t } = useTranslation('workspace')
  const { t: tc } = useTranslation('common')
  const locale = useLocale()
  const { targets, loading, failed } = useExportTargets(versionIds)
  const lookup = loading ? 'loading' : failed ? 'failed' : 'done'
  const single = targets.length === 1 ? (targets[0] ?? null) : null
  const [picked, setPicked] = useState<ExportFormat | null>(null)
  const [units, setUnits] = useState<'m' | 'mm'>('m')
  const [upAxis, setUpAxis] = useState<'y' | 'z'>('y')
  const [folderPerAsset, setFolderPerAsset] = useState(versionIds.length > 1)
  const [texturesPicked, setTexturesPicked] = useState<boolean | null>(null)
  const [includeThumbnail, setIncludeThumbnail] = useState(false)
  const [fileName, setFileName] = useState('')
  const [destDir, setDestDir] = useState(rememberedDest)
  const [touched, setTouched] = useState(false)
  const [result, setResult] = useState<{ result: ExportResult; skipped: number; destDir: string } | null>(null)
  const [nameRefusal, setNameRefusal] = useState<{ name: string; error: AppError } | null>(null)
  const [destRefusal, setDestRefusal] = useState<{ dest: string; error: AppError } | null>(null)
  const [unsaved] = useState(() => hasUnsavedDraft(versionIds))

  const noGlb = lookup === 'done' && !targets.some((target) => isExportable(availabilityOf(target, 'glb', lookup)))
  const format = picked ?? (noGlb ? 'original' : 'glb')
  const formats = useRef<HTMLDivElement>(null)
  // the dialog opens with the focus on GLB
  useEffect(() => {
    if (noGlb && formats.current?.contains(document.activeElement)) formats.current.querySelector<HTMLElement>('[aria-checked=true]')?.focus()
  }, [noGlb])
  const chooseFormat = (next: ExportFormat): void => {
    setPicked(next)
    // slicers and CAD tools expect mm and Z up, everything else is m and Y up (glTF)
    setUnits(next === 'stl' ? 'mm' : 'm')
    setUpAxis(next === 'stl' ? 'z' : 'y')
  }

  const availability = useMemo(() => targets.map((target) => availabilityOf(target, format, lookup)), [targets, format, lookup])
  const included = targets.filter((_, index) => isExportable(availability[index]!))
  const exportable = included.length
  const converts = availability.some((state) => state === 'convert' || state === 'unknown') && LOCAL.includes(format)
  const blockedByGlb = availability.filter((state) => state === 'needsGlb').length
  const rigged = availability.filter((state) => state === 'rigged').length
  const missing = availability.filter((state) => state === 'missing').length
  const gone = availability.filter((state) => state === 'gone').length

  const pick = useInvokeAction('app:pickFolder', { onError: (error) => presentError(error) })
  const browse = async (): Promise<void> => {
    const folder = await pick.run({ title: t('export.dest.pickTitle'), defaultPath: isAbsoluteFsPath(destDir.trim()) ? destDir.trim() : null })
    if (folder !== undefined && folder.path !== null) {
      setDestDir(folder.path)
      setTouched(true)
    }
  }

  const dest = destDir.trim()
  const destError = dest === '' ? t('export.dest.required') : !isAbsoluteFsPath(dest) ? t('export.dest.notAbsolute') : null

  const extension = format === 'original' ? (single?.version?.modelFormat ?? null) : format
  const stem = single !== null ? stemOf(fileName) : ''
  const nameRefused = nameRefusal !== null && nameRefusal.name === stem ? nameRefusal.error : null
  const nameProblem = nameRefused === null ? null : fileNameReason(nameRefused)
  const destRefused = destRefusal !== null && destRefusal.dest === dest ? destRefusal.error : null

  // GLB has its textures inside, STL / PLY have none, a converted OBJ always writes them
  const externalTextures = targets.some((target) => target.version?.files.some((file) => file.role === 'texture') ?? false)
  const texturesNote =
    converts && format === 'obj'
      ? t('export.options.texturesObj')
      : converts && (format === 'stl' || format === 'ply')
        ? t('export.options.texturesNoneFormat', { format: format.toUpperCase() })
        : !externalTextures
          ? t(targets.length === 1 ? 'export.options.texturesNone.single' : 'export.options.texturesNone.several')
          : null
  const texturesApply = texturesNote === null
  // an FBX or OBJ reads its pictures from beside it
  const needsTextures = format === 'original' ? targets.some((target) => target.version !== null && target.version.modelFormat !== 'glb') : format !== 'glb'
  const includeTextures = texturesApply && (texturesPicked ?? needsTextures)

  const run = useAsyncCallback(
    async () => {
      const request: ExportRequest = {
        versionIds: [...new Set(included.map((target) => target.versionId))],
        format,
        fileName: single !== null && stem !== '' ? stem : null,
        units,
        upAxis,
        destDir: dest,
        folderPerAsset,
        includeTextures,
        includeThumbnail
      }
      setNameRefusal(null)
      setDestRefusal(null)
      // main takes EXPORT_VERSIONS_MAX versions per call; longer lists go out in several calls to the same folder
      const batches: ExportRequest['versionIds'][] = []
      for (let offset = 0; offset < request.versionIds.length; offset += EXPORT_VERSIONS_MAX) batches.push(request.versionIds.slice(offset, offset + EXPORT_VERSIONS_MAX))
      const files: string[] = []
      const failed: ExportResult['failed'] = []
      for (const [index, batch] of batches.entries()) {
        try {
          const answer = await invoke('library:export', { ...request, versionIds: batch })
          files.push(...answer.files)
          failed.push(...answer.failed)
        } catch (thrown) {
          const error = asAppError(thrown)
          if (index === 0) {
            if (request.fileName !== null && fileNameReason(error) !== null) setNameRefusal({ name: request.fileName, error })
            else if (isFolderFailure(error)) setDestRefusal({ dest: request.destDir, error })
            else presentError(error, { title: t('export.failed'), id: 'export' })
            return null
          }
          for (const versionId of batches.slice(index).flat()) failed.push({ versionId, error })
          break
        }
      }
      return { result: { files, failed }, skipped: targets.length - exportable, destDir: dest }
    },
    {
      onSuccess: (done) => {
        if (done === null) return
        setResult(done)
        try {
          window.localStorage.setItem(DEST_KEY, done.destDir)
        } catch {
          // storage unavailable
        }
      }
    }
  )

  const formatOptions: RadioCardOption<ExportFormat>[] = FORMATS.map((id) => {
    const states = targets.map((target) => availabilityOf(target, id, lookup))
    const cloudOnly = !LOCAL.includes(id) && id !== 'original' && states.some((state) => state === 'missing')
    return {
      value: id,
      title: id === 'original' ? t('export.format.original.name') : id.toUpperCase(),
      description: t(`export.format.${id}.hint`),
      badge: cloudOnly ? (
        <Badge size="sm" tone="cyan">
          {t('export.format.cloud')}
        </Badge>
      ) : undefined
    }
  })

  const title = single !== null && single.asset !== null && single.version !== null ? `${single.asset.name} · ${t('actionBar.version', { index: single.version.index })}` : t('export.subtitle', { count: versionIds.length })
  const canExport = destError === null && nameProblem === null && exportable > 0 && !loading && !run.loading
  const cloudTarget = single !== null && single.version !== null && (format === 'fbx' || format === 'usdz' || format === '3mf') && missing > 0 ? { ...single, version: single.version } : null

  return (
    <Dialog open onOpenChange={(open) => !open && !run.loading && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('export.title')}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4 pb-3">
          {result !== null ? (
            <ResultView result={result.result} skipped={result.skipped} targets={targets} destDir={result.destDir} />
          ) : (
            <>
              <Field label={t('export.format.label')}>
                <RadioCards ref={formats} columns={4} layout="tile" size="sm" options={formatOptions} value={format} onValueChange={chooseFormat} />
              </Field>

              <div className="flex flex-col gap-2">
                {format !== 'original' && converts && (
                  <p className="flex items-start gap-2 text-sm text-muted">
                    <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-success" />
                    {t('export.note.local', { format: format.toUpperCase() })}
                  </p>
                )}
                {blockedByGlb > 0 && (
                  <Callout compact tone="warning">
                    {single !== null ? t('export.note.needsGlb', { format: format.toUpperCase() }) : t('export.note.needsGlbSome', { count: blockedByGlb, format: format.toUpperCase() })}
                  </Callout>
                )}
                {rigged > 0 && (
                  <Callout compact tone="warning">
                    {single !== null ? t('export.note.rigged', { format: format.toUpperCase() }) : t('export.note.riggedSome', { count: rigged, format: format.toUpperCase() })}
                  </Callout>
                )}
                {gone > 0 && (
                  <Callout compact tone="warning">
                    {single !== null ? t('export.note.gone') : t('export.note.goneSome', { count: gone })}
                  </Callout>
                )}
                {missing > 0 && cloudTarget === null && (
                  <Callout compact tone="warning" icon={<TriangleAlert aria-hidden />}>
                    {single !== null ? t('export.note.missing', { format: format.toUpperCase() }) : t('export.note.missingSome', { count: missing, format: format.toUpperCase() })}
                  </Callout>
                )}
                {cloudTarget !== null && (format === 'fbx' || format === 'usdz' || format === '3mf') && (
                  <>
                    <p className="text-sm text-muted">
                      {t('export.note.missing', { format: format.toUpperCase() })}
                    </p>
                    <CloudConvert target={cloudTarget} format={format} onDone={onClose} />
                  </>
                )}
              </div>

              {single === null && (
                <Field label={t('export.target.label', { count: targets.length })}>
                  <TargetList targets={targets} availability={availability} format={format} />
                </Field>
              )}

              {converts && format !== 'glb' && (
                <div className="grid grid-cols-2 gap-4">
                  <Field label={t('export.units.label')}>
                    <SegmentedControl
                      fullWidth
                      options={[
                        { value: 'm', label: t('export.units.m') },
                        { value: 'mm', label: t('export.units.mm') }
                      ]}
                      value={units}
                      onValueChange={setUnits}
                    />
                  </Field>
                  <Field label={t('export.upAxis.label')} hint={t(`export.upAxis.hint.${upAxis}`)}>
                    <SegmentedControl
                      fullWidth
                      options={[
                        { value: 'y', label: t('export.upAxis.y') },
                        { value: 'z', label: t('export.upAxis.z') }
                      ]}
                      value={upAxis}
                      onValueChange={setUpAxis}
                    />
                  </Field>
                </div>
              )}

              <div className={cn('grid gap-x-4 gap-y-2', single !== null ? 'grid-cols-2' : 'grid-cols-1')}>
                {single !== null && (
                  <Field
                    label={t('export.fileName.label')}
                    hint={stem !== '' && extension !== null ? t('export.fileName.preview', { file: `${stem}.${extension}` }) : t('export.fileName.hint')}
                    error={nameRefused !== null ? describeError(nameRefused, locale).message : undefined}
                  >
                    <Input value={fileName} placeholder={single.asset?.slug ?? t('export.fileName.placeholder')} maxLength={80} onChange={(event) => setFileName(event.target.value)} />
                  </Field>
                )}
                <div className="flex flex-col gap-1.5 pt-1">
                  <Checkbox checked={folderPerAsset} onCheckedChange={(checked) => setFolderPerAsset(checked === true)} label={t('export.options.folderPerAsset')} />
                  <Checkbox
                    checked={includeTextures}
                    disabled={!texturesApply}
                    onCheckedChange={(checked) => setTexturesPicked(checked === true)}
                    label={t('export.options.textures')}
                    description={texturesNote ?? undefined}
                  />
                  <Checkbox checked={includeThumbnail} onCheckedChange={(checked) => setIncludeThumbnail(checked === true)} label={t('export.options.thumbnail')} />
                </div>
              </div>

              <Field
                label={t('export.dest.label')}
                hint={t('export.dest.hint')}
                error={touched && destError !== null ? destError : destRefused !== null ? describeError(destRefused, locale).message : undefined}
              >
                <div className="flex items-center gap-2">
                  <Input
                    className="min-w-0 flex-1"
                    inputClassName="font-mono text-sm"
                    value={destDir}
                    placeholder={t('export.dest.placeholder')}
                    onChange={(event) => setDestDir(event.target.value)}
                    onBlur={() => setTouched(true)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing && canExport) void run.run()
                    }}
                  />
                  <Button variant="secondary" leadingIcon={<FolderOpen aria-hidden />} loading={pick.loading} onClick={() => void browse()}>
                    {tc('action.browse')}
                  </Button>
                </div>
              </Field>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          {result !== null ? (
            <>
              <Button variant="ghost" onClick={() => setResult(null)}>
                {t('export.again')}
              </Button>
              <Button variant="primary" onClick={onClose}>
                {tc('action.done')}
              </Button>
            </>
          ) : (
            <>
              {loading && <Spinner size="sm" className="mr-auto text-subtle" />}
              {unsaved && <span className="mr-auto text-sm text-muted">{t('export.unsaved')}</span>}
              <Button variant="secondary" onClick={onClose} aria-disabled={run.loading || undefined}>
                {tc('action.cancel')}
              </Button>
              <Button
                variant="primary"
                loading={run.loading}
                aria-disabled={exportable === 0 || loading || undefined}
                onClick={() => {
                  setTouched(true)
                  if (canExport) void run.run()
                }}
              >
                {versionIds.length > 1 ? t('export.runMany', { count: exportable }) : t('export.run')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
