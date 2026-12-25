import { useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, FileText, RotateCcw } from 'lucide-react'
import type { Locale } from '@shared/common'
import type { AppSettings } from '@shared/domain/settings'
import { ConfirmDialog } from '@/features/common'
import { useNoticesPreference } from '@/features/notices'
import { LOCALES, LOCALE_NAMES, translate, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useAppInfo, useSetting, useSettingsStore } from '@/stores'
import { Badge, Button, Field, IconButton, LogoMark, SegmentedControl, Switch, toast } from '@/ui'
import { FormRow, Group, Row, ScreenHeader } from '../components/layout'
import { PathLine, copyText } from '../components/misc'
import { samePath } from '../lib/paths'
import { saveSettings } from '../lib/save'
import { NoticesDialog } from './NoticesDialog'
import { NOTICES } from './notices'

function child(dir: string, name: string): string {
  const separator = dir.includes('\\') ? '\\' : '/'
  return `${dir.replace(/[\\/]+$/, '')}${separator}${name}`
}

function parentOf(path: string): string {
  return path.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '')
}

export function GeneralScreen({ anchor }: { anchor: 'general' | 'about' }) {
  const announcements = useNoticesPreference()
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const info = useAppInfo()
  const language = useSetting((s) => s.language)
  const advanced = useSetting((s) => s.ui.advanced)
  const about = useRef<HTMLDivElement>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [noticesOpen, setNoticesOpen] = useState(false)

  useEffect(() => {
    if (anchor !== 'about') return
    const frame = requestAnimationFrame(() => about.current?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [anchor])

  if (info === null) return null

  // `app:showInFolder` accepts the log folder, its parent is the data folder
  const dataReveal = samePath(parentOf(info.logsDir), info.userDataDir) ? info.logsDir : info.userDataDir
  const openLogs = (): void => {
    invoke('app:showInFolder', { path: child(info.logsDir, 'main.log') })
      .catch(() => invoke('app:showInFolder', { path: info.logsDir }))
      .catch((thrown: unknown) => presentError(thrown, { title: t('about.about.openLogs') }))
  }

  const versionText = [
    `Modelwright ${info.version}${info.portable ? ' (portable)' : ''}`,
    `Electron ${info.versions.electron}`,
    `Chromium ${info.versions.chrome}`,
    `Node.js ${info.versions.node}`,
    `Unity plugin ${info.bundledPluginVersion}`
  ].join(' · ')

  const reset = async (): Promise<void> => {
    let fresh: AppSettings
    try {
      fresh = await useSettingsStore.getState().resetToDefaults()
    } catch (thrown) {
      presentError(thrown, { title: t('about.reset.failed') })
      throw thrown
    }
    // the reset may have changed the language
    toast.success(translate('settings:about.reset.done', { lng: fresh.language }))
  }

  return (
    <div>
      <ScreenHeader title={t('about.title')} />

      <Group title={t('about.language.title')}>
        <Row>
          <Field layout="inline" label={t('about.language.label')}>
            <SegmentedControl<Locale>
              aria-label={t('about.language.label')}
              value={language}
              options={LOCALES.map((locale) => ({ value: locale, label: LOCALE_NAMES[locale] }))}
              onValueChange={(next) => {
                if (next !== language) void saveSettings({ language: next })
              }}
            />
          </Field>
        </Row>
        <Row>
          <Field layout="inline" label={t('about.advanced.label')} hint={t('about.advanced.hint')}>
            <Switch checked={advanced} onCheckedChange={(on) => void saveSettings({ ui: { advanced: on } })} />
          </Field>
        </Row>
        <Row>
          <Field layout="inline" label={t('about.announcements.label')} hint={t('about.announcements.hint')}>
            <div className="flex items-center gap-3">
              <Switch checked={announcements.autoShow} onCheckedChange={(on) => announcements.setAutoShow(on)} aria-label={t('about.announcements.label')} />
              <Button size="sm" onClick={announcements.show}>
                {t('about.announcements.open')}
              </Button>
            </div>
          </Field>
        </Row>
      </Group>

      <div ref={about} className="scroll-mt-4">
        <Group title={t('about.about.title')}>
          <Row className="flex items-center gap-3.5 py-4">
            <LogoMark size={40} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span className="text-xl font-semibold text-fg">{tc('app.name')}</span>
                <span data-selectable className="text-md text-muted tabular-nums">
                  {info.version}
                </span>
                {info.portable && (
                  <Badge tone="neutral" title={t('about.about.portableHint')}>
                    {t('about.about.portable')}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-sm text-muted">{tc('app.tagline')}</p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              leadingIcon={<Copy aria-hidden />}
              onClick={() => copyText(versionText, t('about.about.copied'), t('action.copyFailed'))}
            >
              {t('about.about.copy')}
            </Button>
          </Row>
          <FormRow label={t('about.about.runtime')}>
            <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1 text-base text-fg tabular-nums" data-selectable>
              <span>
                <span className="text-muted">Electron</span> {info.versions.electron}
              </span>
              <span>
                <span className="text-muted">Chromium</span> {info.versions.chrome}
              </span>
              <span>
                <span className="text-muted">Node.js</span> {info.versions.node}
              </span>
            </div>
          </FormRow>
          <FormRow label={t('about.about.plugin')}>
            <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="text-base text-fg tabular-nums" data-selectable>
                com.modelwright.bridge {info.bundledPluginVersion}
              </span>
              <span className="text-sm text-subtle">{t('about.about.pluginHint')}</span>
            </div>
          </FormRow>
          <FormRow label={t('about.about.dataDir')} hint={t('about.about.dataHint')}>
            <PathLine path={info.userDataDir} revealPath={dataReveal} revealLabel={t('about.about.openData')} />
          </FormRow>
          <FormRow label={t('about.about.logsDir')} hint={t('about.about.logsHint')}>
            <PathLine path={info.logsDir} onReveal={openLogs} revealLabel={t('about.about.openLogs')} />
          </FormRow>
        </Group>

        <Group title={t('about.reset.title')}>
          <Row className="flex items-center gap-4">
            <p className="min-w-0 flex-1 text-sm text-muted">{t('about.reset.description')}</p>
            <Button variant="outline" leadingIcon={<RotateCcw aria-hidden />} onClick={() => setConfirmReset(true)}>
              {t('about.reset.button')}
            </Button>
          </Row>
        </Group>

        <Group
          title={t('about.notices.title')}
          description={t('about.notices.description')}
          actions={
            <Button size="sm" variant="outline" leadingIcon={<FileText aria-hidden />} onClick={() => setNoticesOpen(true)}>
              {t('about.notices.open')}
            </Button>
          }
        >
          <div role="table" aria-label={t('about.notices.title')}>
            <div role="row" className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.8fr)_28px] gap-x-3 px-4 py-2 text-xs text-subtle">
              <span role="columnheader">{t('about.notices.component')}</span>
              <span role="columnheader">{t('about.notices.license')}</span>
              <span role="columnheader">{t('about.notices.usedFor')}</span>
              <span />
            </div>
            {NOTICES.map((notice) => (
              <div key={notice.use} role="row" className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1.8fr)_28px] items-center gap-x-3 border-t border-line/60 px-4 py-1 text-sm">
                <span role="cell" className="truncate text-fg" title={notice.name}>
                  {notice.name}
                </span>
                <span role="cell" className="truncate font-mono text-xs text-muted">
                  {notice.license}
                </span>
                <span role="cell" className="truncate text-muted" title={t(`about.notices.use.${notice.use}`)}>
                  {t(`about.notices.use.${notice.use}`)}
                </span>
                <IconButton
                  size="xs"
                  label={`${t('about.notices.homepage')} · ${notice.name}`}
                  tooltip={notice.url}
                  tooltipSide="left"
                  onClick={() => {
                    invoke('app:openExternal', { url: notice.url }).catch((thrown: unknown) => presentError(thrown, { title: t('guides:openFailed') }))
                  }}
                >
                  <ExternalLink aria-hidden />
                </IconButton>
              </div>
            ))}
          </div>
        </Group>
      </div>

      <NoticesDialog open={noticesOpen} onOpenChange={setNoticesOpen} />

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        tone="danger"
        title={t('about.reset.confirmTitle')}
        description={t('about.reset.confirmBody')}
        confirmLabel={t('about.reset.confirm')}
        onConfirm={reset}
      />
    </div>
  )
}
