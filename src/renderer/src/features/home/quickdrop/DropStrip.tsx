import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info, SlidersHorizontal, Sparkles, TriangleAlert, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { IMAGE_FINDING_RULE, describeImageFinding } from '@shared/data/checklists'
import type { ImageFinding } from '@shared/domain/image'
import type { AutoFix, PreflightCheck } from '@shared/domain/preflight'
import { ErrorCallout, ProviderBadge, Thumb } from '@/features/common'
import { useAvailableSlugs } from '@/features/workspace/generate/availableSlugs'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { enginePath, settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useAdvanced, useBalance, useEngineStore, useModel3dCatalog, useModel3dStatus } from '@/stores'
import { Button, IconButton, Input, Spinner, Tooltip, cn } from '@/ui'
import { useHandover } from './DropPending'
import { PresetPicker } from './preset'
import { answeredSlug, promiseDropSlug, wishOfDrop } from './naming'
import { checkDrop, dismissDrop, isGoneTarget, readReport, renameDrop, submitDrop, useQuickDrop } from './store'
import type { DropItem } from './store'
import { TargetMenu, useShownTarget, useTargetView } from './target'

const STALE_AFTER_MS = 20_000

type Tone = 'block' | 'warn' | 'info'
type NavigateFix = Extract<AutoFix, { kind: 'navigate' }>

interface Line {
  key: string
  tone: Tone
  text: string
  reminder: boolean
  fix: NavigateFix | null
}

const TONE_ICON: Record<Tone, ReactNode> = {
  block: <CircleAlert aria-hidden className="text-danger" />,
  warn: <TriangleAlert aria-hidden className="text-warning" />,
  info: <Info aria-hidden className="text-subtle" />
}

function Cell({ label, note, children, className }: { label: string; note?: string | null; children: ReactNode; className?: string }) {
  const full = note !== null && note !== undefined ? `${label} · ${note}` : label
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="truncate text-xs text-subtle" title={full}>
        {label}
        {note !== null && note !== undefined && (
          <span className="text-muted">
            {' · '}
            {note}
          </span>
        )}
      </span>
      {children}
    </div>
  )
}

function repeatsFinding(check: PreflightCheck, findings: readonly ImageFinding[]): boolean {
  return findings.some((finding) => check.id === `img:${finding.id}` || IMAGE_FINDING_RULE[finding.id] === check.id)
}

function navigateFix(fix: AutoFix | null): NavigateFix | null {
  if (fix === null || fix.kind !== 'navigate' || fix.target === 'preset') return null
  return fix.target === 'top_up' && fix.url === null ? null : fix
}

export function DropStrip({ item }: { item: DropItem }) {
  const { t } = useTranslation('home')
  const text = useText()
  const f = useFormat()
  const navigate = useNavigate()
  const handover = useHandover()
  const advanced = useAdvanced()
  const catalog = useModel3dCatalog(item.provider)
  const shownPath = useShownTarget(item)
  const target = useTargetView(shownPath)
  const missing = useEngineStore((s) => s.missingProjects)

  // re-check when the provider key or the balance changes, or an aged report comes back on screen
  const configured = useModel3dStatus(item.provider)?.configured
  const available = useBalance(item.provider).balance?.available
  const mounted = useRef(false)
  const reportedAt = item.check?.report?.createdAt ?? null
  useEffect(() => {
    if (item.phase !== 'ready') return
    if (!mounted.current) {
      mounted.current = true
      if (reportedAt === null || Date.now() - Date.parse(reportedAt) < STALE_AFTER_MS) return
    }
    void checkDrop(item.id)
  }, [configured, available, item.id])

  // engine names, asked for every waiting drop in arrival order (two 木桶.png become MuTong and MuTong01)
  const drops = useQuickDrop((state) => state.items)
  const waiting = useMemo(() => [...drops].reverse().filter((entry) => entry.phase === 'preparing' || entry.phase === 'ready' || entry.phase === 'submitting'), [drops])
  const names = useAvailableSlugs(
    waiting.map((entry) => wishOfDrop(entry).slug),
    waiting.map((entry) => entry.id)
  )
  const wish = wishOfDrop(item)
  const answer = names.answers[waiting.findIndex((entry) => entry.id === item.id)] ?? null
  // layout effect: set before `names.settled()` resolves
  useLayoutEffect(() => promiseDropSlug(item.id, wish.slug, answer), [item.id, wish.slug, answer])

  const prepared = item.prepared
  if (prepared === null) return null

  const check = item.check
  const report = check?.report ?? null
  const reading = report !== null ? readReport(report, isGoneTarget(shownPath, missing)) : null
  const submitting = item.phase === 'submitting'

  const findings = prepared.findings
  const finding = (found: ImageFinding, tone: Tone): Line => ({ key: `finding:${found.id}`, tone, text: text(describeImageFinding(found)), reminder: true, fix: null })
  const row = (entry: PreflightCheck, tone: Tone): Line => ({
    key: `row:${entry.id}:${entry.imageId ?? ''}`,
    tone,
    text: text(entry.detail ?? entry.label),
    reminder: tone !== 'info',
    fix: navigateFix(entry.autoFix)
  })
  const blockRows = reading?.blocks ?? []
  const every: Line[] = [
    ...blockRows.map((entry) => row(entry, 'block')),
    ...findings.filter((found) => found.severity === 'block' && !blockRows.some((entry) => repeatsFinding(entry, [found]))).map((found) => finding(found, 'block')),
    ...findings.filter((found) => found.severity === 'warn').map((found) => finding(found, 'warn')),
    ...(reading?.warnings ?? []).filter((entry) => !(entry.group === 'image' && repeatsFinding(entry, findings))).map((entry) => row(entry, 'warn')),
    ...findings.filter((found) => found.severity === 'info').map((found) => finding(found, 'info')),
    ...(reading?.notes ?? []).filter((entry) => !(entry.group === 'image' && repeatsFinding(entry, findings))).map((entry) => row(entry, 'info'))
  ]
  const reduced = item.reducedFrom
  if (reduced !== null) {
    every.push({
      key: 'reduced',
      tone: 'info',
      text: t('strip.reduced', { width: f.number(reduced.width), height: f.number(reduced.height), side: f.number(Math.max(prepared.source.width, prepared.source.height)) }),
      reminder: false,
      fix: null
    })
  }

  const engineName = answeredSlug(wish, answer)

  const lines = advanced ? every : every.filter((line) => line.tone !== 'info')

  const blocked = lines.some((line) => line.tone === 'block')
  const reminders = lines.filter((line) => line.tone !== 'block' && line.reminder).length
  const checking = check === null || (check.status === 'loading' && report === null)
  const canSubmit = !blocked && report !== null && !submitting
  const wayOut = lines.find((line) => line.tone === 'block' && line.fix !== null)?.fix ?? null

  const cost = report?.cost ?? null
  const free = cost !== null && cost.basis !== 'unknown' && cost.max <= 0
  const costText = report === null ? null : cost === null || cost.basis === 'unknown' ? t('common:cost.unknown') : free ? t('common:cost.free') : f.costEstimate(cost)
  const billing: string[] = []
  if (report !== null && !free) {
    if (report.balance !== null) billing.push(t('common:cost.balance', { amount: f.credits(report.balance.available, report.balance.unit) }))
    if (catalog?.cancel === 'none') billing.push(t('strip.billing.noCancel'))
    else if (catalog?.cancel === 'pending_only') billing.push(t('strip.billing.pendingOnly'))
    else billing.push(t('strip.billing.spends'))
  }

  const follow = (fix: NavigateFix): void => {
    switch (fix.target) {
      case 'settings.keys':
        void navigate(settingsPath('providers', item.provider))
        break
      case 'engine':
        void navigate(enginePath({ projectPath: target.path }))
        break
      case 'imageprep':
        handover(item)
        break
      case 'top_up':
        if (fix.url !== null) invoke('app:openExternal', { url: fix.url }).catch((thrown: unknown) => presentError(thrown))
        break
      case 'preset':
        break
    }
  }

  return (
    <article className="flex gap-4 rounded-lg border border-accent/45 bg-panel p-3.5 shadow-[0_0_0_1px_color-mix(in_srgb,var(--color-accent)_16%,transparent)]">
      <Thumb src={prepared.prepared.url} alt={t('strip.thumbAlt')} size={92} className="rounded-md" />

      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="grid grid-cols-[minmax(110px,1fr)_minmax(150px,1.35fr)_minmax(140px,1.05fr)_minmax(150px,1.25fr)] items-end gap-3">
          <Cell label={t('strip.name')}>
            <Input
              size="sm"
              value={item.name}
              maxLength={60}
              placeholder={t('strip.namePlaceholder')}
              aria-label={t('strip.name')}
              disabled={submitting}
              onChange={(event) => renameDrop(item.id, event.target.value)}
              onBlur={() => {
                if (check?.built !== null && check?.built !== undefined && check.built.request.naming.name !== item.name.trim()) void checkDrop(item.id)
              }}
            />
          </Cell>
          <Cell label={t('strip.preset')}>
            <PresetPicker item={item} disabled={submitting} />
          </Cell>
          <Cell label={t('strip.provider')}>
            <div className="flex h-7 min-w-0 items-center gap-2">
              <ProviderBadge provider={item.provider} size="md" />
              {costText !== null ? (
                <span className="min-w-0 truncate text-sm text-fg tabular-nums">
                  {costText}
                </span>
              ) : (
                <Spinner size="xs" className="text-subtle" />
              )}
            </div>
          </Cell>
          <Cell label={t('strip.target')} note={target.level !== null ? t(`common:delivery.level.${target.level}`) : null}>
            <TargetMenu item={item} disabled={submitting} />
          </Cell>
        </div>

        <p className="-mt-1 flex min-w-0 items-baseline gap-1.5 text-xs text-subtle" hidden={!advanced}>
          <span className="shrink-0">{t('strip.slug')}</span>
          <Tooltip content={t('strip.slugHint')}>
            <span className="shrink-0 font-mono text-muted">{engineName.slug}</span>
          </Tooltip>
          {engineName.heldBy !== null && (
            <span className="min-w-0 truncate" title={t(`strip.slugNumbered.${engineName.heldBy}`, { base: engineName.wish })}>
              {t(`strip.slugNumbered.${engineName.heldBy}`, { base: engineName.wish })}
            </span>
          )}
          {engineName.pinyin && engineName.heldBy === null && (
            <span className="min-w-0 truncate">
              {t('strip.slugPinyin')}
            </span>
          )}
        </p>

        <div className="flex min-w-0 items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {checking ? (
              <p className="flex items-center gap-1.5 text-sm text-subtle">
                <Spinner size="xs" />
                {t('strip.checking')}
              </p>
            ) : blocked ? (
              <p className="text-sm font-semibold text-danger">
                {t('strip.blocked')}
              </p>
            ) : reminders > 0 ? (
              <p className="text-sm text-muted">
                {t('strip.warnings', { count: reminders })}
              </p>
            ) : !advanced ? null : (
              <p className="flex items-center gap-1.5 text-sm text-success">
                <CircleCheck aria-hidden className="size-3.5 shrink-0" />
                {t('strip.ok')}
              </p>
            )}
            {lines.length > 0 && (
              <ul className={lines.length > 3 ? 'grid grid-cols-2 gap-x-6 gap-y-0.5' : 'flex flex-col gap-0.5'}>
                {lines.map((line) => (
                  <li key={line.key} className="flex items-start gap-1.5 text-sm text-muted">
                    <span className="flex h-[18px] shrink-0 items-center [&_svg]:size-3.5">{TONE_ICON[line.tone]}</span>
                    <span className="min-w-0">
                      {line.text}
                      {line.fix !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            if (line.fix !== null) follow(line.fix)
                          }}
                          className="ml-2 cursor-default rounded-xs text-accent-text underline decoration-accent/50 underline-offset-2 hover:text-fg"
                        >
                          {text(line.fix.label)}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {billing.length > 0 && (
              <p className="text-xs text-subtle">
                {billing.join(' · ')}
              </p>
            )}
          </div>
          {(!blocked || wayOut !== null) && (
            <Button size="sm" variant="ghost" leadingIcon={<SlidersHorizontal aria-hidden />} disabled={submitting} onClick={() => handover(item)}>
              {t('strip.adjust')}
            </Button>
          )}
        </div>

        {check?.status === 'error' && check.error !== null && <ErrorCallout compact error={check.error} title={t('strip.checkFailed')} onRetry={() => void checkDrop(item.id)} />}
        {item.submitError !== null && <ErrorCallout compact error={item.submitError} title={t('strip.submitFailed')} onRetry={() => void submitDrop(item.id)} />}
      </div>

      <div className="flex shrink-0 flex-col items-end justify-between gap-2">
        <IconButton label={t('strip.dismiss')} size="xs" disabled={submitting} onClick={() => dismissDrop(item.id)}>
          <X aria-hidden />
        </IconButton>
        {!blocked ? (
          <Button
            variant="gradient"
            size="lg"
            className="min-w-[104px]"
            leadingIcon={<Sparkles aria-hidden />}
            loading={submitting}
            aria-disabled={!canSubmit || undefined}
            // wait for the library's answer about a name just typed
            onClick={() => void names.settled().then(() => submitDrop(item.id))}
          >
            {t('strip.generate')}
          </Button>
        ) : wayOut !== null ? (
          <Button variant="primary" size="lg" onClick={() => follow(wayOut)}>
            {text(wayOut.label)}
          </Button>
        ) : (
          <Button variant="primary" size="lg" leadingIcon={<SlidersHorizontal aria-hidden />} onClick={() => handover(item)}>
            {t('strip.adjust')}
          </Button>
        )}
      </div>
    </article>
  )
}
