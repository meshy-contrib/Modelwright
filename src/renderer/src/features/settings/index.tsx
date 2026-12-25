// Settings page, `/settings?section=<SettingsSection>`. Every control saves at once.

import { useEffect, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Boxes, CaseSensitive, FolderOpen, Globe, Languages, SlidersHorizontal, Table2, WandSparkles } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { useSettingsSection } from '@/lib/paths'
import { useModel3dStatus, useProvidersStore, useSetting } from '@/stores'
import { StatusDot, Tooltip, cn } from '@/ui'
import { GeneralScreen } from './about/GeneralScreen'
import { PlainHttpConfirmHost } from './components/endpoint'
import { DefaultsScreen } from './defaults/DefaultsScreen'
import { LibraryScreen } from './library/LibraryScreen'
import { NamingScreen } from './naming/NamingScreen'
import { NetworkScreen } from './network/NetworkScreen'
import { PresetsScreen } from './presets/PresetsScreen'
import { ProvidersScreen } from './providers/ProvidersScreen'
import { DEFAULT_SECTION, NAV_GROUPS, SCREEN_OF, SECTION_OF } from './sections'
import type { SettingsScreen } from './sections'
import { ServicesScreen } from './services/ServicesScreen'

const ICON: Record<SettingsScreen, ReactNode> = {
  providers: <Boxes aria-hidden />,
  services: <WandSparkles aria-hidden />,
  network: <Globe aria-hidden />,
  library: <FolderOpen aria-hidden />,
  defaults: <SlidersHorizontal aria-hidden />,
  naming: <CaseSensitive aria-hidden />,
  presets: <Table2 aria-hidden />,
  general: <Languages aria-hidden />
}

export default function SettingsPage() {
  const { t } = useTranslation('settings')
  const [requested, setSection] = useSettingsSection()
  const section = requested ?? DEFAULT_SECTION
  const screen = SCREEN_OF[section]
  const scroller = useRef<HTMLDivElement>(null)
  const defaultProvider = useSetting((s) => s.model3d.defaultProvider)
  const providerNeedsKey = useProvidersStore(
    (s) => s.statusState === 'ready' && s.statuses.some((row) => row.ref.family === 'model3d' && row.ref.id === defaultProvider && !row.configured)
  )
  const providerKeyRejected = useModel3dStatus(defaultProvider)?.keyRejected === true
  const navWarning = providerNeedsKey ? t('nav.needsKey') : providerKeyRejected ? t('nav.keyRejected') : null

  // start each section at the top; screens with an anchor scroll afterwards
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [screen, section])

  const onNavKey = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-settings-nav]')]
    const index = items.findIndex((item) => item === document.activeElement)
    if (index < 0) return
    event.preventDefault()
    items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
  }

  return (
    <div className="flex size-full min-h-0">
      <PlainHttpConfirmHost />
      <nav aria-label={t('nav.label')} className="flex w-[208px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-raised/60 px-2.5 pt-5 pb-4" onKeyDown={onNavKey}>
        <p className="px-2.5 text-lg font-semibold text-fg">{t('title')}</p>
        {NAV_GROUPS.map((group) => (
          <div key={group.id} className="flex flex-col gap-0.5">
            <p className="px-2.5 pb-1 text-xs text-subtle">{t(`nav.group.${group.id}`)}</p>
            {group.screens.map((id) => (
              <button
                key={id}
                type="button"
                aria-current={id === screen ? 'page' : undefined}
                data-settings-nav={id}
                onClick={() => {
                  if (id !== screen) setSection(SECTION_OF[id])
                }}
                className={cn(
                  'flex h-8 w-full min-w-0 cursor-default items-center gap-2.5 rounded-sm px-2.5 text-left text-base text-muted select-none',
                  'transition-[background-color,color] duration-150 ease-out hover:bg-hover hover:text-fg',
                  'aria-[current=page]:bg-active aria-[current=page]:text-fg [&_svg]:size-4 [&_svg]:shrink-0 aria-[current=page]:[&_svg]:text-accent-text'
                )}
              >
                {ICON[id]}
                <span className="min-w-0 flex-1 truncate">{t(`nav.${id}`)}</span>
                {id === 'providers' && navWarning !== null && (
                  <Tooltip content={navWarning} side="right">
                    <StatusDot tone="warning" role="img" aria-label={navWarning} />
                  </Tooltip>
                )}
              </button>
            ))}
          </div>
        ))}
        <p className="mt-auto px-2.5 text-xs text-subtle">{t('save.auto')}</p>
      </nav>

      <div ref={scroller} className="min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto w-full max-w-[980px] px-8 pt-6 pb-14">
          {screen === 'providers' && <ProvidersScreen />}
          {screen === 'services' && <ServicesScreen tab={section === 'llm' ? 'llm' : 'image'} onTab={setSection} />}
          {screen === 'network' && <NetworkScreen />}
          {screen === 'library' && <LibraryScreen />}
          {screen === 'defaults' && <DefaultsScreen />}
          {screen === 'naming' && <NamingScreen />}
          {screen === 'presets' && <PresetsScreen />}
          {screen === 'general' && <GeneralScreen anchor={section === 'about' ? 'about' : 'general'} />}
        </div>
      </div>
    </div>
  )
}
