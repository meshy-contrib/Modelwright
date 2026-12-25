import { useEffect } from 'react'
import { House, RotateCw } from 'lucide-react'
import { isRouteErrorResponse, useLocation, useNavigate, useRouteError } from 'react-router'
import { useTranslation } from '@/i18n'
import { dropHistories } from '@/lib/history'
import { ROUTES } from '@/lib/paths'
import { logToMain } from '@/stores'
import { Button } from '@/ui'
import { ErrorPanel } from './ErrorBoundary'

function asError(thrown: unknown): Error {
  if (thrown instanceof Error) return thrown
  if (isRouteErrorResponse(thrown)) return new Error(`${thrown.status} ${thrown.statusText}`)
  return new Error(typeof thrown === 'string' ? thrown : 'Unknown page error')
}

export function RouteError() {
  const { t } = useTranslation('shell')
  const thrown = useRouteError()
  const location = useLocation()
  const navigate = useNavigate()
  const error = asError(thrown)

  useEffect(() => {
    console.error('[shell] page error', error)
    logToMain('error', 'renderer', `page ${location.pathname}: ${error.stack ?? error.message}`)
    // One log line per error, not per render.
  }, [thrown])

  return (
    <div className="flex size-full items-center justify-center overflow-auto p-8">
      <ErrorPanel
        title={t('routeError.title')}
        description={t('routeError.description')}
        error={error}
        actions={
          <>
            {/* navigating to the same place resets the route's error boundary */}
            <Button variant="primary" leadingIcon={<RotateCw aria-hidden />} onClick={() => void navigate(`${location.pathname}${location.search}`, { replace: true })}>
              {t('routeError.retry')}
            </Button>
            {location.pathname !== ROUTES.home && (
              <Button leadingIcon={<House aria-hidden />} onClick={() => void navigate(ROUTES.home)}>
                {t('routeError.home')}
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                dropHistories()
                window.location.reload()
              }}
            >
              {t('routeError.reload')}
            </Button>
          </>
        }
      />
    </div>
  )
}
