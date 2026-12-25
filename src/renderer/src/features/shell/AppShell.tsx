import { Suspense, useEffect } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import { GlobalDialogs } from '@/features/dialogs'
import { NoticesDialog, useNoticesAtStart } from '@/features/notices'
import { JobActionsProvider, QueueDrawer, useJobNotifications } from '@/features/queue'
import { isEditableTarget, modalLayerOpen, useHotkey, useIpcEvent } from '@/hooks'
import { PRIMARY_ROUTES, ROUTES } from '@/lib/paths'
import { useFirstRun } from '@/stores'
import { useLocale } from '@/i18n'
import { Logo, Spinner } from '@/ui'
import { canGoBack, commitField, escapeShouldGoBack, useBackNavigation } from './back'
import { LeaveGuard } from './leaveGuard'
import { TopBar } from './TopBar'

function PageLoading() {
  return (
    <div className="flex size-full items-center justify-center">
      <Spinner size="lg" className="text-subtle" />
    </div>
  )
}

function ShellBehaviour() {
  const navigate = useNavigate()
  const location = useLocation()
  const { goBack } = useBackNavigation()
  useHotkey(
    PRIMARY_ROUTES.map((_, index) => `ctrl+${index + 1}`),
    (event) => {
      const route = PRIMARY_ROUTES[Number(event.key) - 1]
      if (route === undefined) return
      commitField()
      // same page: replace the entry (see NavTab)
      void navigate(ROUTES[route], { replace: location.pathname === ROUTES[route] })
    }
  )
  useHotkey('alt+arrowleft', goBack)
  useEffect(() => {
    window.addEventListener('beforeunload', commitField)
    return () => window.removeEventListener('beforeunload', commitField)
  }, [])
  // after the dispatch: dialogs, menus and inline editors handle Escape first
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      const editableTarget = isEditableTarget(event.target)
      setTimeout(() => {
        const env = { defaultPrevented: event.defaultPrevented, modalOpen: modalLayerOpen(), editableTarget, canGoBack: canGoBack(window.history.state) }
        if (escapeShouldGoBack(event, env)) goBack()
      }, 0)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goBack])
  useIpcEvent('shell:command', (payload) => {
    if (payload.command === 'back') goBack()
  })
  useJobNotifications()
  useNoticesAtStart()
  return null
}

export function AppShell() {
  const firstRun = useFirstRun()
  if (firstRun) return <Navigate to={ROUTES.onboarding} replace />
  return (
    <JobActionsProvider>
      <div className="flex h-full flex-col bg-surface text-fg" data-app-shell>
        <TopBar />
        <main className="relative min-h-0 flex-1 overflow-hidden">
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
      <QueueDrawer />
      <GlobalDialogs />
      <NoticesDialog />
      <ShellBehaviour />
      <LeaveGuard />
    </JobActionsProvider>
  )
}

export function OnboardingFrame() {
  const locale = useLocale()
  return (
    <div className="flex h-full flex-col bg-surface text-fg">
      <header className="app-drag flex h-11 shrink-0 items-center pl-3.5">
        <Logo size="sm" wordmark={locale === 'zh-CN' ? 'zh' : 'en'} />
      </header>
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}
