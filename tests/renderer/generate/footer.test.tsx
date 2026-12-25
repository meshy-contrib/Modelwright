// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import type { PreflightReport } from '@shared/domain/preflight'
import type { AppSettings } from '@shared/domain/settings'
import type { Plan } from '@/features/workspace/generate/usePlan'

const submit = vi.hoisted(() => vi.fn())
vi.mock('@/ipc/client', async (original) => ({ ...(await original<typeof import('@/ipc/client')>()), invoke: () => Promise.resolve(null), on: () => () => undefined }))
vi.mock('@/features/flows', async (original) => ({ ...(await original<typeof import('@/features/flows')>()), submitChecked: submit }))

import { JobActionsProvider } from '@/features/queue'
import { PlanContext } from '@/features/workspace/generate/context'
import { Footer } from '@/features/workspace/generate/Footer'
import { useDraft } from '@/features/workspace/generate/store'
import { useSettingsStore } from '@/stores'

const settings = { ui: { advanced: false }, defaults: { confirmCostAboveCredits: 100, preset: {}, oneClick: {} }, model3d: { providers: {} } } as unknown as AppSettings
const warning = { id: 'PF-IMG-01', group: 'image', severity: 'warn', status: 'fail', label: { zh: '', en: '', ja: '' }, detail: null, value: null, imageId: null, view: null, autoFix: null }
const planOf = (checks: object[]): Plan => {
  const report = { checks, blocking: checks.filter((check) => (check as typeof warning).severity === 'block').length, cost: { amount: 40, min: 40, max: 40, unit: 'credits' }, fixedRequest: {} } as unknown as PreflightReport
  return {
    settings: { image: { defaultProvider: null } },
    provider: 'tripo',
    configured: ['tripo'],
    catalog: { balance: false },
    chain: [],
    resolved: null,
    cost: report.cost,
    pricing: false,
    inputIssue: null,
    oneClick: { enabled: false, postprocess: true, deliver: true, projectPath: null },
    project: undefined,
    deliverTo: null,
    report,
    reportCurrent: true,
    evaluate: () => Promise.resolve(report)
  } as unknown as Plan
}

async function shown(plan: Plan, check: () => void | Promise<void>): Promise<void> {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () =>
    root.render(
      <MemoryRouter>
        <JobActionsProvider>
          <PlanContext value={plan}>
            <Footer onReveal={() => undefined} onOpenBatch={() => undefined} onOpenConcept={() => undefined} />
          </PlanContext>
        </JobActionsProvider>
      </MemoryRouter>
    )
  )
  await check()
  await act(async () => root.unmount())
}

const press = (label: string): Promise<void> => act(async () => [...document.querySelectorAll('button')].find((entry) => entry.textContent!.startsWith(label))!.click())

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  submit.mockReset().mockResolvedValue({ status: 'blocked', report: { checks: [] } })
  useSettingsStore.setState({ settings })
  useDraft.setState({ mode: 'text', prompt: '木椅' })
})

it('generates with a warning and without a question', async () => {
  await shown(planOf([warning]), async () => {
    await press('Generate')
    expect(submit).toHaveBeenCalledTimes(1)
  })
})

it('asks again when the price rose after the question', async () => {
  const cost = { ...warning, id: 'PF-ACC-03', severity: 'block' }
  submit.mockImplementation((report: PreflightReport) => Promise.resolve({ status: 'needs_confirmation', report: { ...report, cost: { ...report.cost!, max: 55 } }, rights: false, cost: true }))
  await shown(planOf([cost]), async () => {
    await press('Generate')
    await act(async () => document.querySelector<HTMLElement>('[data-confirm-submit]')!.click())
    expect(submit).toHaveBeenCalledTimes(1)
    expect(useDraft.getState().confirmation?.report.cost?.max).toBe(55)
  })
  useDraft.setState({ confirmation: null })
})
