import { expect, it } from 'vitest'
import type { AssetFile } from '@shared/domain/asset'
import { builtinPresetTables } from '@shared/data/presets'
import { gradeAcceptance } from '@main/core/preflight/acceptance'
import { resolvePreset } from '@main/core/presets/resolve'
import { selection } from '../presets/fakes'
import { version } from './helpers'

it('asks for no LOD levels a small model cannot have', () => {
  const lodRow = (triangles: number): string | undefined => {
    const model = version()
    const pipeline = { ...model.pipeline!, lods: [{ ...model.pipeline!.lods[0]!, triangles }] }
    const preset = resolvePreset(builtinPresetTables(), selection('prop_medium', 'mobile_mid', 'stylized'))
    const report = gradeAcceptance({ version: { ...model, pipeline }, quality: null, preset: { ...preset, lod: { ...preset.lod, levels: 2 } }, gates: ['A', 'B'] }, model.createdAt)
    return report.checks.find((check) => check.id === 'QG-LOD-01')?.status
  }
  expect(lodRow(12)).toBe('skipped')
  expect(lodRow(1400)).toBe('warn')
})

it('accepts any name for the files next to the model', () => {
  const model = version()
  const side = (name: string): AssetFile => ({ role: 'texture', format: 'png', path: `assets/a/${name}`, bytes: 1000, sha256: null, label: null })
  const files = [...model.files, side('石灯笼.png'), side('stone wall.png')]
  const report = gradeAcceptance({ version: { ...model, files }, quality: null, preset: null, gates: ['A', 'B'] }, model.createdAt)
  expect(report.checks.find((check) => check.id === 'QG-FILE-01')).toMatchObject({ status: 'pass', detail: null })
})
