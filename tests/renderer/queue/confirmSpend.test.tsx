// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { CostEstimate } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import { ConfirmSpendDialog } from '@/features/queue/ConfirmSpend'
import { useSettingsStore } from '@/stores'

it('names the cost limit only when the price is above it', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const estimate: CostEstimate = { provider: 'tripo', unit: 'credits', amount: 40, min: 40, max: 40, money: null, lines: [], basis: 'list_price' }
  const shown = async (limit: number): Promise<string> => {
    useSettingsStore.setState({ settings: { defaults: { confirmCostAboveCredits: limit }, model3d: { providers: {} } } as AppSettings })
    const root = createRoot(document.createElement('div'))
    await act(async () => root.render(<ConfirmSpendDialog intent="generate" provider={null} cost={{ estimate }} rights={null} onConfirm={() => undefined} onClose={() => undefined} />))
    const text = document.body.textContent
    await act(async () => root.unmount())
    return text
  }
  expect(await shown(77)).not.toContain('77')
  expect(await shown(37)).toContain('37')
})
