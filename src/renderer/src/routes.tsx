// Hash routes. Each page is the default export of `features/<name>/index.tsx`, loaded on first visit.

import { lazy } from 'react'
import type { ComponentType } from 'react'
import { Navigate, createHashRouter } from 'react-router'
import type { RouteObject } from 'react-router'
import { AppShell, OnboardingFrame } from '@/features/shell/AppShell'
import { RouteError } from '@/features/shell/RouteError'
import { PRIMARY_ROUTES, ROUTES } from '@/lib/paths'
import type { RouteName } from '@/lib/paths'

const PAGES: Record<RouteName, ComponentType> = {
  home: lazy(() => import('@/features/home')),
  workspace: lazy(() => import('@/features/workspace')),
  assets: lazy(() => import('@/features/assets')),
  engine: lazy(() => import('@/features/engine')),
  settings: lazy(() => import('@/features/settings')),
  onboarding: lazy(() => import('@/features/onboarding'))
}

export type AppRouter = ReturnType<typeof createHashRouter>

export function createAppRouter(): AppRouter {
  const page = (name: RouteName): RouteObject => {
    const Page = PAGES[name]
    return { path: ROUTES[name], element: <Page />, ErrorBoundary: RouteError }
  }
  return createHashRouter([
    {
      ErrorBoundary: RouteError,
      children: [
        { index: true, element: <Navigate to={ROUTES.home} replace /> },
        { element: <AppShell />, children: [...PRIMARY_ROUTES.map(page), page('settings')] },
        { element: <OnboardingFrame />, children: [page('onboarding')] },
        { path: '*', element: <Navigate to={ROUTES.home} replace /> }
      ]
    }
  ])
}
