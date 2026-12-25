import { describe, expect, it } from 'vitest'
import type { AppFailure } from '@shared/common'
import { ioFailure } from '@main/core/library/errors'

const coded = (code: string): Error => Object.assign(new Error(code), { code })

describe('ioFailure', () => {
  it('names a full disk', () => {
    const failure = ioFailure(coded('ENOSPC'), 'Saving') as AppFailure
    expect(failure.error).toMatchObject({ kind: 'io', messageZh: '磁盘空间不足' })
  })

  it('returns database errors unchanged', () => {
    const thrown = coded('ERR_SQLITE_ERROR')
    expect(ioFailure(thrown, 'Saving')).toBe(thrown)
  })
})
