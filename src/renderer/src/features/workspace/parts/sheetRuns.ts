// Draws confirmed part sheets one after the other. A run goes on while another page or character is open.
import { create } from 'zustand'
import type { SheetKind } from '@shared/domain/parts'
import { translate } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { drawSheet } from './run'
import type { DrawSheetInput } from './run'

export interface SheetRun {
  partId: string
  kind: SheetKind
  /** Ends after this sheet. */
  stopping: boolean
}

/** By plan id. */
export const useSheetRuns = create<{ runs: Record<string, SheetRun> }>()(() => ({ runs: {} }))

export function sheetRunOf(planId: string): SheetRun | null {
  return useSheetRuns.getState().runs[planId] ?? null
}

function setRun(planId: string, run: SheetRun | null): void {
  useSheetRuns.setState(({ runs }) => {
    const { [planId]: _, ...others } = runs
    return { runs: run === null ? others : { ...others, [planId]: run } }
  })
}

export function stopSheets(planId: string): void {
  const run = sheetRunOf(planId)
  if (run !== null) setRun(planId, { ...run, stopping: true })
}

export type SheetItem = Pick<DrawSheetInput, 'prepared' | 'note'>

/** Ends at the first failure and shows it. Ends silently when the plan or its character is gone. */
export async function runSheets(input: Omit<DrawSheetInput, keyof SheetItem>, items: readonly SheetItem[], onDrawn: (item: SheetItem) => void): Promise<void> {
  const planId = input.plan.id
  try {
    for (const item of items) {
      if (sheetRunOf(planId)?.stopping === true) break
      setRun(planId, { partId: item.prepared.partId, kind: item.prepared.kind, stopping: false })
      if ((await drawSheet({ ...input, ...item })) === null) break
      onDrawn(item)
    }
  } catch (thrown) {
    presentError(thrown, { title: translate('workspace:parts.sheets.runFailed') })
  } finally {
    setRun(planId, null)
  }
}
