import { beforeEach, expect, it, vi } from 'vitest'
import type { PreparedSheet } from '@/features/workspace/parts/run'

const lab = vi.hoisted(() => ({ draw: vi.fn(), error: vi.fn() }))
vi.mock('@/features/workspace/parts/run', () => ({ drawSheet: lab.draw }))
vi.mock('@/lib/present-error', () => ({ presentError: lab.error }))

import { runSheets, sheetRunOf, stopSheets } from '@/features/workspace/parts/sheetRuns'

const input = { plan: { id: 'pln_runs' }, locale: 'zh', provider: 'tripo', model: null } as unknown as Parameters<typeof runSheets>[0]
const items = ['head', 'hair', 'body'].map((partId) => ({ prepared: { partId, kind: 'geometry' } as unknown as PreparedSheet, note: null }))
const drawn = (): string[] => lab.draw.mock.calls.map(([call]) => call.prepared.partId)

beforeEach(() => {
  lab.draw.mockReset().mockResolvedValue({})
  lab.error.mockReset()
})

it('draws the sheets one after the other', async () => {
  const run = runSheets(input, items, () => undefined)
  expect(sheetRunOf('pln_runs')).toEqual({ partId: 'head', kind: 'geometry', stopping: false })
  await run
  expect(drawn()).toEqual(['head', 'hair', 'body'])
  expect(sheetRunOf('pln_runs')).toBeNull()
})

it('finishes the current sheet after a stop', async () => {
  const run = runSheets(input, items, () => undefined)
  stopSheets('pln_runs')
  await run
  expect(drawn()).toEqual(['head'])
})

it('ends without an error when the plan is gone', async () => {
  lab.draw.mockResolvedValueOnce(null)
  await runSheets(input, items, () => undefined)
  expect(drawn()).toEqual(['head'])
  expect(lab.error).not.toHaveBeenCalled()
})

it('ends at a failed sheet and shows the error', async () => {
  const failure = new Error('refused')
  lab.draw.mockRejectedValueOnce(failure)
  await runSheets(input, items, () => undefined)
  expect(drawn()).toEqual(['head'])
  expect(lab.error).toHaveBeenCalledWith(failure, { title: '部件图绘制失败' })
  expect(sheetRunOf('pln_runs')).toBeNull()
})
