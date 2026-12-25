import { useEffect, useState } from 'react'
import { RouterProvider } from 'react-router/dom'
import { BootScreen } from '@/features/shell/BootScreen'
import { CrashScreen, ErrorBoundary } from '@/features/shell/ErrorBoundary'
import { ThumbnailHost } from '@/features/thumbnailer'
import { ConvertHost } from './features/convert/ConvertHost'
import { useTranslation } from '@/i18n'
import { startStores, useBootState } from '@/stores'
import { Toaster, TooltipProvider } from '@/ui'
import { createAppRouter } from './routes'
import type { AppRouter } from './routes'

function Routes() {
  // created in an effect so React's double mount in development disposes the history listener
  const [router, setRouter] = useState<AppRouter | null>(null)
  useEffect(() => {
    const created = createAppRouter()
    setRouter(created)
    return () => {
      created.dispose()
      setRouter(null)
    }
  }, [])
  return router === null ? null : <RouterProvider router={router} />
}

function Boot() {
  useEffect(() => startStores(), [])
  const boot = useBootState()
  if (boot.status !== 'ready') return <BootScreen error={boot.status === 'error' ? boot.error : null} onRetry={boot.retry} />
  return (
    <>
      <Routes />
      <ThumbnailHost />
      <ConvertHost />
    </>
  )
}

function Toasts() {
  const { t } = useTranslation('common')
  return <Toaster offset={{ top: 52 }} containerAriaLabel={t('toast.region')} toastOptions={{ closeButtonAriaLabel: t('toast.close') }} />
}

export function App() {
  return (
    <ErrorBoundary fallback={(error) => <CrashScreen error={error} />}>
      <TooltipProvider>
        <Boot />
        <Toasts />
      </TooltipProvider>
    </ErrorBoundary>
  )
}
