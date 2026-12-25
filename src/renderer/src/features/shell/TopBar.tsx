import type { CSSProperties, ReactNode } from 'react'
import { ArrowLeft, Box, Gamepad2, House, LayoutGrid, ListChecks, Settings, TriangleAlert } from 'lucide-react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { useLocale, useTranslation } from '@/i18n'
import { PRIMARY_ROUTES, ROUTES } from '@/lib/paths'
import { useAttentionJobCount, useRunningJobCount, useUiStore } from '@/stores'
import { Badge, Button, IconButton, Logo, Tooltip, cn } from '@/ui'
import { NoticesButton } from '@/features/notices'
import { useBackNavigation } from './back'
import { BridgeChip } from './BridgeChip'
import { ProviderChip } from './ProviderChip'

const NAV_ICON: Record<(typeof PRIMARY_ROUTES)[number], ReactNode> = {
  home: <House aria-hidden />,
  workspace: <Box aria-hidden />,
  assets: <LayoutGrid aria-hidden />,
  engine: <Gamepad2 aria-hidden />
}

// Windows paints the caption buttons over the top-right corner (`titleBarOverlay`, 44 px high). 140 px unless the
// Window Controls Overlay variables give the width.
const CAPTION_SPACE: CSSProperties = {
  paddingRight: 'max(140px, calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)))'
}

function NavTab({ route, index }: { route: (typeof PRIMARY_ROUTES)[number]; index: number }) {
  const { t } = useTranslation('common')
  const location = useLocation()
  // same page: replace the entry, with or without parameters in the URL
  const here = location.pathname === ROUTES[route]
  return (
    <Tooltip content={t(`nav.${route}`)} shortcut={['Ctrl', String(index + 1)]} side="bottom">
      <NavLink
        to={ROUTES[route]}
        replace={here}
        draggable={false}
        className={cn(
          'app-no-drag inline-flex h-7 cursor-default items-center gap-1.5 rounded-sm px-2.5 text-base whitespace-nowrap text-muted select-none',
          'transition-[background-color,color] duration-150 ease-out hover:bg-hover hover:text-fg',
          'aria-[current=page]:bg-active aria-[current=page]:text-fg [&_svg]:size-4 [&_svg]:shrink-0 aria-[current=page]:[&_svg]:text-accent-text'
        )}
      >
        {NAV_ICON[route]}
        {t(`nav.${route}`)}
      </NavLink>
    </Tooltip>
  )
}

function QueueButton() {
  const { t } = useTranslation('shell')
  const open = useUiStore((s) => s.queueOpen)
  const toggle = useUiStore((s) => s.toggleQueue)
  const active = useRunningJobCount()
  const attention = useAttentionJobCount()
  const hints = [t('queue.tooltip')]
  if (active > 0) hints.push(t('queue.active', { count: active }))
  if (attention > 0) hints.push(t('queue.attention', { count: attention }))
  return (
    <Tooltip content={hints.join(' · ')} side="bottom" align="end" disabled={open}>
      <Button
        variant="ghost"
        size="sm"
        data-queue-toggle
        aria-expanded={open}
        aria-haspopup="dialog"
        className="app-no-drag gap-1.5 px-2"
        leadingIcon={<ListChecks aria-hidden />}
        onClick={toggle}
      >
        {t('queue.button')}
        {active > 0 && (
          <Badge appearance="solid" tone="accent" pill size="sm" className="min-w-4 justify-center tabular-nums">
            {active > 99 ? '99+' : active}
          </Badge>
        )}
        {attention > 0 && (
          <Badge
            appearance="solid"
            tone="warning"
            pill
            size="sm"
            icon={<TriangleAlert aria-hidden />}
            role="img"
            aria-label={t('queue.attention', { count: attention })}
            className="min-w-4 justify-center gap-0.5 tabular-nums"
          >
            {attention > 99 ? '99+' : attention}
          </Badge>
        )}
      </Button>
    </Tooltip>
  )
}

function BackButton() {
  const { t } = useTranslation('shell')
  const { canGoBack, goBack } = useBackNavigation()
  return (
    <IconButton
      label={t('back.label')}
      tooltip={canGoBack ? t('back.label') : t('back.atStart')}
      shortcut="Esc"
      size="sm"
      tooltipSide="bottom"
      className="app-no-drag"
      disabled={!canGoBack}
      onClick={goBack}
    >
      <ArrowLeft aria-hidden />
    </IconButton>
  )
}

/** 44 px top bar and drag region (`app-drag`); controls opt out with `app-no-drag`. */
export function TopBar() {
  const { t } = useTranslation('shell')
  const { t: tc } = useTranslation('common')
  const locale = useLocale()
  const navigate = useNavigate()
  const location = useLocation()
  const onSettings = location.pathname === ROUTES.settings
  return (
    <header className="app-drag flex h-11 shrink-0 items-center gap-3 border-b border-line bg-surface pl-2" style={CAPTION_SPACE}>
      <BackButton />
      <Logo size="sm" className="mr-1" wordmark={locale === 'zh-CN' ? 'zh' : 'en'} />
      <nav aria-label={t('nav.label')} className="flex items-center gap-0.5">
        {PRIMARY_ROUTES.map((route, index) => (
          <NavTab key={route} route={route} index={index} />
        ))}
      </nav>
      <div className="min-w-4 flex-1" />
      <div className="flex min-w-0 items-center gap-1">
        <BridgeChip />
        <ProviderChip />
        <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-line-strong" />
        <span className="flex shrink-0 items-center gap-1">
          <NoticesButton />
          <QueueButton />
          <IconButton
            label={tc('nav.settings')}
            size="sm"
            tooltipSide="bottom"
            active={onSettings}
            className="app-no-drag"
            onClick={() => void navigate(ROUTES.settings, { replace: onSettings })}
          >
            <Settings aria-hidden />
          </IconButton>
        </span>
      </div>
    </header>
  )
}
