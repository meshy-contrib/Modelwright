import { describe, expect, it } from 'vitest'
import type { ImageId, JobId } from '@shared/common'
import { appError } from '@shared/common'
import { partsTemplate } from '@shared/data/parts'
import type { ImageModelDescriptor } from '@shared/domain/image'
import type { Job } from '@shared/domain/job'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import type { CheckResult, PartsPlan } from '@shared/domain/parts'
import { assembledAfterJob } from '@/features/workspace/parts/assemble'
import { prepareSheet } from '@/features/workspace/parts/run'
import type { ConceptModel } from '@/features/workspace/parts/sheets'

function model(maxPromptChars: number): ConceptModel {
  const descriptor = { aspectRatios: ['4:1'], maxRefs: 4, tiers: ['2K'], maxPromptChars } as unknown as ImageModelDescriptor
  return { providerId: 'tripo-image', modelId: 'test-model', descriptor }
}

const failed = (id: CheckResult['id'], sentence: string): CheckResult => ({ id, level: 'fail', value: null, text: { zh: sentence, en: sentence, ja: sentence } })

function plan(patch: Partial<PartsPlan> = {}): PartsPlan {
  const parts = partsTemplate('character_humanoid').map((spec) => newPartEntry(spec))
  const base = newPartsPlan({
    id: 'pln_sheetstest0000000000' as PartsPlan['id'],
    assetId: 'ast_sheetstest0000000000' as PartsPlan['assetId'],
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: 'img_sheetstest0000000000' as ImageId, views: {} },
    baseVersionId: null,
    verdict: { route: 'parts', reasons: [] },
    parts,
    now: '2026-11-01T00:00:00.000Z'
  })
  return { ...base, ...patch }
}

describe('prepareSheet', () => {
  const checks = [failed('C4_part', 'A'.repeat(100)), failed('C5_clean', 'B'.repeat(100))]
  const withAdvice = (): PartsPlan => {
    const empty = plan()
    return { ...empty, parts: empty.parts.map((part) => ({ ...part, sheets: { ...part.sheets, geometry: { ...part.sheets.geometry, checks, note: `${checks[0]!.text.en} ${checks[1]!.text.en}` } } })) }
  }
  const promptOf = (from: PartsPlan, limit: number, note: string | null = null): string => {
    const ready = prepareSheet({ plan: from, partId: 'body', kind: 'geometry', locale: 'en', model: model(limit), note })
    return ready.ok && ready.prepared.request.task === 'edit' ? ready.prepared.request.prompt : (ready as { problem: string }).problem
  }
  const bare = promptOf(plan(), 10_000).length

  it('keeps as many sentences of the checks as the prompt limit allows', () => {
    expect(promptOf(withAdvice(), bare + 300)).toMatch(/A{100} B{100}$/)
    expect(promptOf(withAdvice(), bare + 150)).toMatch(/Correction: A{100}$/)
    expect(promptOf(withAdvice(), bare)).toHaveLength(bare)
  })

  it('returns the note that is in the prompt', () => {
    const noteOf = (limit: number, note: string | null = null): string | null | undefined => {
      const ready = prepareSheet({ plan: withAdvice(), partId: 'body', kind: 'geometry', locale: 'en', model: model(limit), note })
      return ready.ok ? ready.prepared.note : undefined
    }
    expect(noteOf(bare + 300)).toBe(`${'A'.repeat(100)} ${'B'.repeat(100)}`)
    expect(noteOf(bare + 150)).toBe('A'.repeat(100))
    expect(noteOf(bare)).toBeNull()
    expect(noteOf(bare + 300, 'wider sleeves')).toBe('wider sleeves')
  })

  it('refuses a typed note that exceeds the prompt limit', () => {
    expect(promptOf(withAdvice(), bare + 150, 'C'.repeat(200))).toBe('prompt_too_long')
  })
})

describe('assembledAfterJob', () => {
  const jobId = 'job_sheetstest0000000000' as JobId
  const layout = {} as NonNullable<PartsPlan['pendingLayout']>['layout']

  it('stores the import error in the interface language, up to 500 characters', () => {
    const job = { id: jobId, status: 'failed', versionIds: [], error: appError('io', 'E'.repeat(600), { messageZh: '导'.repeat(600), messageJa: '読'.repeat(600) }) } as unknown as Job
    const next = assembledAfterJob(plan({ pendingLayout: { jobId, layout, status: 'importing', error: null } }), job)
    expect(next.pendingLayout).toMatchObject({ status: 'failed', error: '导'.repeat(500) })
  })
})
