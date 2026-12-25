// Passes a catalog-derived mapping through the provider's `validate` and adopts what its rules change.
// A route the rules block is mapped again along the next one.

import type { ImageId } from '@shared/common'
import type { ViewSlot } from '@shared/domain/image'
import type { MappingNote, PresetInputMode, ProviderPresetMapping, ResolvedPreset } from '@shared/domain/preset'
import type {
  ChainOpSpec,
  CloudRequest,
  GenerateRequest,
  ImageInput,
  ParamIssue,
  ParamValidation,
  UpstreamFacts
} from '@shared/domain/provider'
import { chainRequest, specOf, upstreamFactsAfter } from '@shared/domain/provider'
import { overshootNote } from './mapper'
import type { MappingRoute, RoutedMapping } from './mapper'

export type ValidateFn = <R extends CloudRequest>(request: R, upstream?: UpstreamFacts | null) => ParamValidation<R>

export type MapFn = (target: ResolvedPreset, avoidRoutes: readonly MappingRoute[]) => RoutedMapping

// placeholder inputs, `validate` does not resolve image ids
const PLACEHOLDER_IMAGE: ImageInput = { kind: 'library', imageId: 'img_00000000000000000000' satisfies ImageId }
const PLACEHOLDER_PROMPT = 'object'
const INPUT_PATHS = ['prompt', 'negativePrompt', 'image', 'views', 'source']

const TRIANGLE_OVERSHOOT_CODES: readonly string[] = ['local_decimation', 'rigged_not_decimated_locally']

/** The mapper has three routes. */
const MAX_ATTEMPTS = 3

function placeholderRequest(mapping: ProviderPresetMapping, input: PresetInputMode): GenerateRequest {
  const { provider, params } = mapping
  if (input.mode === 'text') return { op: 'text_to_3d', provider, prompt: PLACEHOLDER_PROMPT, negativePrompt: null, params }
  if (input.mode === 'image') return { op: 'image_to_3d', provider, image: PLACEHOLDER_IMAGE, params }
  const views: Partial<Record<ViewSlot, ImageInput>> = {}
  for (const slot of input.views) views[slot] = PLACEHOLDER_IMAGE
  return { op: 'multiview_to_3d', provider, views, params }
}

function isInputPath(path: string): boolean {
  return INPUT_PATHS.some((p) => path === p || path.startsWith(`${p}.`))
}

interface Conformed {
  mapping: ProviderPresetMapping
  /** The rule that blocks this mapping. */
  objection: ParamIssue | null
}

function conformOnce(mapping: ProviderPresetMapping, resolved: ResolvedPreset, input: PresetInputMode, validate: ValidateFn): Conformed {
  const notes: MappingNote[] = [...mapping.notes]
  const seen = new Set(notes.map((n) => n.code))
  const absorb = (issues: readonly ParamIssue[], op: CloudRequest['op']): void => {
    for (const issue of issues) {
      if (isInputPath(issue.path)) continue
      if (issue.fix === null && issue.severity === 'info') continue
      // the rig height is only a hint, not every provider has the field
      if (op === 'rig' && issue.path === 'heightMeters' && issue.fix !== null) continue
      const code = `provider_rule:${issue.code}`
      if (seen.has(code)) continue
      seen.add(code)
      notes.push({ code, severity: issue.fix !== null ? 'info' : 'warn', message: issue.message })
    }
  }

  const generation = validate(placeholderRequest(mapping, input), null)
  absorb(generation.issues, generation.request.op)
  const objection = generation.issues.find((i) => i.severity === 'block' && i.fix === null && !isInputPath(i.path)) ?? null
  const params = generation.request.params
  let facts: UpstreamFacts = upstreamFactsAfter(generation.request, null)

  const chain: ChainOpSpec[] = []
  for (const spec of mapping.chain) {
    const checked = validate(chainRequest(spec, mapping.provider), facts)
    absorb(checked.issues, checked.request.op)
    chain.push(specOf(checked.request))
    facts = upstreamFactsAfter(checked.request, facts)
  }

  // the face count may have changed: decide again who decimates an overshoot
  const quadSomewhere =
    params.topology === 'quad' || chain.some((c) => (c.op === 'remesh' && c.topology === 'quad') || (c.op === 'convert' && c.quad))
  const rigged = chain.some((c) => c.op === 'rig')
  const overshoot = !quadSomewhere && (params.targetFaces === null || params.targetFaces > resolved.tris.max)
  const verdict = overshoot ? overshootNote(rigged ? 'rigged' : 'local', resolved.tris.target) : null
  const settled = notes.filter((n) => !TRIANGLE_OVERSHOOT_CODES.includes(n.code) || n.code === verdict?.code)
  if (verdict !== null && !settled.some((n) => n.code === verdict.code)) settled.push(verdict)
  return {
    mapping: { ...mapping, params, chain, notes: settled },
    objection
  }
}

function conformRoute(
  resolved: ResolvedPreset,
  input: PresetInputMode,
  mapped: ProviderPresetMapping,
  remap: (target: ResolvedPreset) => ProviderPresetMapping,
  validate: ValidateFn
): Conformed {
  const first = conformOnce(mapped, resolved, input, validate)
  if (mapped.params.topology !== 'quad' || first.mapping.params.topology !== 'triangle') return first
  // quads refused: map again for triangles, keep the explanation
  const again = conformOnce(remap({ ...resolved, topology: 'triangle' }), resolved, input, validate)
  const explained = first.mapping.notes.filter((n) => n.code.startsWith('provider_rule:') && !again.mapping.notes.some((m) => m.code === n.code))
  return { ...again, mapping: { ...again.mapping, notes: [...explained, ...again.mapping.notes] } }
}

/** When every route is blocked, returns the first mapping with the objections as warnings. */
export function conformMapping(resolved: ResolvedPreset, input: PresetInputMode, map: MapFn, validate: ValidateFn): ProviderPresetMapping {
  let rejected: Conformed | null = null
  const avoid: MappingRoute[] = []
  const tried = new Set<string>()
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { mapping: mapped, route } = map(resolved, avoid)
    if (!mapped.supported) return rejected?.mapping ?? mapped
    // same parameters again: no route left
    const key = JSON.stringify(mapped.params)
    if (tried.has(key)) break
    tried.add(key)
    const result = conformRoute(resolved, input, mapped, (target) => map(target, avoid).mapping, validate)
    if (result.objection === null) {
      if (rejected === null) return result.mapping
      const why = rejected.objection!.message
      return {
        ...result.mapping,
        notes: [
          {
            code: 'route_changed',
            severity: 'info',
            message: {
              zh: `该服务商不支持首选的参数组合（${why.zh}），已改用其他生成方式。`,
              en: `The provider does not accept the first-choice parameters (${why.en}), so another generation method is used.`,
              ja: `このプロバイダーは第一候補のパラメーターの組み合わせ（${why.ja}）を受け付けないため、別の生成方法に切り替えました。`
            }
          },
          ...result.mapping.notes
        ]
      }
    }
    rejected ??= result
    if (route === null) break
    avoid.push(route)
  }
  return rejected!.mapping
}
