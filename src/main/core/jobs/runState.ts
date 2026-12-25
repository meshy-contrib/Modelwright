// JobRunState plus engine-private hints, persisted in the run-state JSON under the key `engine`.

import type { IsoDateTime, VersionId } from '@shared/common'
import { isId, isRecord } from '@shared/common'
import type { FormatChoice } from '@shared/domain/engine'
import type { PlatformProfile, PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import { parseMotionsFile } from '@shared/motion/recipe'
import type { MotionsFile } from '@shared/motion/recipe'
import type { JobRunState } from './types'
import { parseCompletionRecord } from './completion'
import type { CompletionRecord } from './completion'

export interface EngineExtras {
  deliverChoice: Exclude<FormatChoice, 'cloud-fbx'> | null
  deliverFormat: 'fbx' | null
  /** step id -> when "keep waiting" restarted the lost-task deadline */
  waitFrom: Record<string, IsoDateTime>
  stageFiles: Record<string, StageFileRecord>
  bakes: Record<string, BakeRecord>
  completion: CompletionRecord | null
  presets: FrozenPreset[]
  /** by version id, saved before the commit */
  pipelineDecisions: Record<string, PipelineDecision>
  /** stopped while a billed result was downloading: cancel once it is saved */
  stopRequested: boolean
}

/** `heldBack`: the result stays in the history, `sourceVersionId` stays current. `codes`: new validator codes. */
export interface PipelineDecision {
  sourceVersionId: VersionId
  heldBack: boolean
  codes: string[]
  at: IsoDateTime
}

export interface FrozenPreset {
  key: string
  selection: PresetSelection
  resolved: ResolvedPreset | null
  platform: PlatformProfile | null
  at: IsoDateTime
}

/** Fixed before staging; retries and restarts bake the same motions. */
export interface BakeRecord {
  sourceVersionId: VersionId
  motionsSha256: string | null
  motions: MotionsFile
  at: IsoDateTime
}

/** Files of an earlier stage (Meshy text motion: the clip of the prime task), kept before the next billed stage. */
export interface StageFileRecord {
  taskId: string
  /** `pending` = tried again when the result is collected, `missing` = given up */
  status: 'saved' | 'pending' | 'missing'
  files: Array<{ name: string; bytes: number; sha256: string; format: string; label: string | null }>
  error: string | null
  at: IsoDateTime
}

export interface EngineRunState extends JobRunState {
  engine: EngineExtras
}

function noExtras(): EngineExtras {
  return { deliverChoice: null, deliverFormat: null, waitFrom: {}, stageFiles: {}, bakes: {}, completion: null, presets: [], pipelineDecisions: {}, stopRequested: false }
}

/** Missing or malformed parts become their defaults. */
function extrasOf(state: JobRunState): EngineExtras {
  const raw: unknown = 'engine' in state ? state.engine : null
  const extras = noExtras()
  if (!isRecord(raw)) return extras
  extras.stopRequested = raw['stopRequested'] === true
  const presets = raw['presets']
  if (Array.isArray(presets)) {
    for (const entry of presets as unknown[]) {
      if (!isRecord(entry) || typeof entry['key'] !== 'string' || !isRecord(entry['selection']) || typeof entry['at'] !== 'string') continue
      const resolved = entry['resolved']
      const platform = entry['platform']
      extras.presets.push({
        key: entry['key'],
        selection: entry['selection'] as unknown as PresetSelection,
        resolved: isRecord(resolved) ? (resolved as unknown as ResolvedPreset) : null,
        platform: isRecord(platform) ? (platform as unknown as PlatformProfile) : null,
        at: entry['at']
      })
    }
  }
  const choice = raw['deliverChoice']
  if (choice === 'install-gltfast' || choice === 'local-obj' || choice === 'glb-generic') extras.deliverChoice = choice
  if (raw['deliverFormat'] === 'fbx') extras.deliverFormat = 'fbx'
  const waitFrom = raw['waitFrom']
  if (isRecord(waitFrom)) {
    for (const [stepId, at] of Object.entries(waitFrom)) {
      if (typeof at === 'string') extras.waitFrom[stepId] = at
    }
  }
  const stageFiles = raw['stageFiles']
  if (isRecord(stageFiles)) {
    for (const [stepId, record] of Object.entries(stageFiles)) {
      if (!isRecord(record) || typeof record['taskId'] !== 'string' || typeof record['at'] !== 'string') continue
      const status = record['status']
      if (status !== 'saved' && status !== 'pending' && status !== 'missing') continue
      const files = Array.isArray(record['files'])
        ? record['files'].flatMap((f: unknown) =>
            isRecord(f) && typeof f['name'] === 'string' && typeof f['bytes'] === 'number' && typeof f['sha256'] === 'string' && typeof f['format'] === 'string'
              ? [{ name: f['name'], bytes: f['bytes'], sha256: f['sha256'], format: f['format'], label: typeof f['label'] === 'string' ? f['label'] : null }]
              : []
          )
        : []
      extras.stageFiles[stepId] = { taskId: record['taskId'], status, files, error: typeof record['error'] === 'string' ? record['error'] : null, at: record['at'] }
    }
  }
  const bakes = raw['bakes']
  if (isRecord(bakes)) {
    for (const [stepId, record] of Object.entries(bakes)) {
      if (!isRecord(record) || !isId('ver', record['sourceVersionId']) || typeof record['at'] !== 'string') continue
      const motions = parseMotionsFile(record['motions'])
      if (motions === null) continue
      const sha = record['motionsSha256']
      extras.bakes[stepId] = { sourceVersionId: record['sourceVersionId'], motionsSha256: typeof sha === 'string' ? sha : null, motions, at: record['at'] }
    }
  }
  extras.completion = parseCompletionRecord(raw['completion'])
  const decisions = raw['pipelineDecisions']
  if (isRecord(decisions)) {
    for (const [versionId, record] of Object.entries(decisions)) {
      if (!isId('ver', versionId) || !isRecord(record) || !isId('ver', record['sourceVersionId']) || typeof record['heldBack'] !== 'boolean' || typeof record['at'] !== 'string') continue
      const codes = Array.isArray(record['codes']) ? record['codes'].filter((code): code is string => typeof code === 'string') : []
      extras.pipelineDecisions[versionId] = { sourceVersionId: record['sourceVersionId'], heldBack: record['heldBack'], codes, at: record['at'] }
    }
  }
  return extras
}

export function newRunState(lastVersionId: VersionId | null): EngineRunState {
  return {
    stagedDir: null,
    lastVersionId,
    images: {},
    models: {},
    engine: noExtras()
  }
}

export function toEngineState(state: JobRunState | null, lastVersionId: VersionId | null): EngineRunState {
  if (state === null) return newRunState(lastVersionId)
  return {
    stagedDir: state.stagedDir,
    lastVersionId: state.lastVersionId,
    images: state.images,
    models: state.models,
    engine: extrasOf(state)
  }
}
