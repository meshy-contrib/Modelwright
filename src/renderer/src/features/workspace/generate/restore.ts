// 恢复上一条: puts the last submitted input back into the draft without submitting it.

import { sameSelection } from '@shared/domain/preset'
import { invoke } from '@/ipc/client'
import { intakeStored, intakeViewSet } from './intake'
import { useDraft } from './store'
import type { DraftState, LastInput, SingleMode } from './store'
import type { Plan } from './usePlan'

function inputEmpty(draft: Pick<DraftState, 'mode' | 'prompt' | 'image' | 'views' | 'work'>): boolean {
  if (draft.work !== null) return false
  switch (draft.mode) {
    case 'text':
      return draft.prompt.trim() === ''
    case 'image':
      return draft.image === null
    case 'multiview':
      return Object.values(draft.views).every((view) => view === undefined)
    case 'batch':
      return false
  }
}

export function restorable(draft: Pick<DraftState, 'mode' | 'prompt' | 'image' | 'views' | 'work' | 'lastInputs'>): { mode: SingleMode; last: LastInput } | null {
  if (draft.mode === 'batch' || !inputEmpty(draft)) return null
  const last = draft.lastInputs[draft.mode]
  return last === undefined ? null : { mode: draft.mode, last }
}

export function lastPrompt(draft: Pick<DraftState, 'lastInputs'>): string | null {
  const prompt = draft.lastInputs.text?.prompt ?? ''
  return prompt.trim() === '' ? null : prompt
}

export function fillLastPrompt(): void {
  const draft = useDraft.getState()
  const last = draft.lastInputs.text
  if (last === undefined) return
  draft.patch({ prompt: last.prompt, negativePrompt: last.negativePrompt, director: null, directorBrief: null, directorAdoption: null })
}

/** `missing` = the pictures are gone from the image store */
export type RestoreOutcome = 'restored' | 'partial' | 'missing'

/** Restores input, preset and, within the session, the "AI 优化" answer. */
export async function restoreLast(plan: Plan): Promise<RestoreOutcome | null> {
  const draft = useDraft.getState()
  const offer = restorable(draft)
  if (offer === null) return null
  const { mode, last } = offer
  draft.setOpen('input', true)
  if (last.selection !== null && !sameSelection(last.selection, plan.selection)) draft.patch({ selection: last.selection, selectionRemembered: false })
  draft.patch({ name: null, slug: null })

  if (mode === 'text') {
    const kept = draft.lastSubmitted
    const same = kept !== null && draft.lastJobId === kept.jobId
    draft.patch({
      prompt: last.prompt,
      negativePrompt: last.negativePrompt,
      director: same ? kept.director : null,
      directorBrief: same ? kept.directorBrief : null,
      directorAdoption: same ? kept.directorAdoption : null
    })
    return 'restored'
  }

  if (mode === 'image') {
    if (last.imageId === null) return 'missing'
    const { images } = await invoke('images:get', { ids: [last.imageId] })
    const image = images[0]
    if (image === undefined) return 'missing'
    await intakeStored(image, plan.provider)
    return 'restored'
  }

  const taken = await intakeViewSet(last.views, plan.provider)
  if (taken === null) return null
  if (taken.lost.length === Object.keys(last.views).length) return 'missing'
  return taken.lost.length > 0 ? 'partial' : 'restored'
}
