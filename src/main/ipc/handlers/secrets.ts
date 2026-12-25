import { errorText, toAppError } from '@shared/common'
import type { AppError, LocalizedText } from '@shared/common'
import type { ImageProviderId, LlmProviderId, Model3dProviderId } from '@shared/domain/provider'
import { SECRET_SLOTS } from '@shared/domain/settings'
import type { AppSettings, KeySlot, SecretStatus, SecretTestResult, SettingsPatch } from '@shared/domain/settings'
import type { DomainHandlers, Services } from '../../services'

type TestTarget =
  | { family: 'model3d'; id: Model3dProviderId }
  | { family: 'image'; id: ImageProviderId }
  | { family: 'llm'; id: LlmProviderId }

const TARGETS: Record<KeySlot, TestTarget> = {
  tripo: { family: 'model3d', id: 'tripo' },
  tripo_global: { family: 'model3d', id: 'tripo' },
  meshy: { family: 'model3d', id: 'meshy' },
  hunyuan: { family: 'model3d', id: 'hunyuan' },
  'image.openai-compat': { family: 'image', id: 'openai-compat' },
  'image.gemini': { family: 'image', id: 'gemini' },
  'llm.anthropic': { family: 'llm', id: 'anthropic' },
  'llm.openai-compat': { family: 'llm', id: 'openai-compat' }
}

/** Settings that decide where a key is sent. Tripo's region follows from the slot. */
const ENDPOINTS: Record<KeySlot, (settings: AppSettings) => unknown[]> = {
  tripo: ({ model3d }) => [model3d.providers.tripo.baseUrl],
  tripo_global: ({ model3d }) => [model3d.providers.tripo.baseUrl],
  meshy: ({ model3d }) => [model3d.providers.meshy.baseUrl],
  hunyuan: ({ model3d }) => [model3d.providers.hunyuan.baseUrl, model3d.providers.hunyuan.region],
  'image.openai-compat': ({ image }) => [image.openaiCompat.dialect, image.openaiCompat.baseUrl],
  'image.gemini': ({ image }) => [image.gemini.baseUrl],
  'llm.anthropic': ({ llm }) => [llm.anthropic.baseUrl],
  'llm.openai-compat': ({ llm }) => [llm.openaiCompat.profile, llm.openaiCompat.baseUrl]
}

const TEST_TIMEOUT_MS = 30_000

function failed(slot: KeySlot, failure: NonNullable<SecretTestResult['failure']>, message: LocalizedText): SecretTestResult {
  return { slot, ok: false, failure, message, region: null, balance: null, latencyMs: null }
}

function failureOf(error: AppError): NonNullable<SecretTestResult['failure']> {
  if (error.kind === 'auth') return 'auth'
  if (error.kind === 'insufficient_credits') return 'insufficient_credits'
  if (error.kind === 'network' || error.kind === 'timeout') return 'network'
  return 'other'
}

function endpointOf(settings: AppSettings, slot: KeySlot): string {
  return JSON.stringify(ENDPOINTS[slot](settings))
}

/** Marks the keys whose address differs between the two settings as untested. */
export async function clearStaleVerdicts(services: Services, before: AppSettings, after: AppSettings): Promise<void> {
  for (const slot of Object.keys(ENDPOINTS) as KeySlot[]) {
    if (endpointOf(before, slot) === endpointOf(after, slot)) continue
    try {
      await services.secrets.setMeta(slot, { valid: null, lastTestedAt: null })
    } catch (error) {
      // the settings are already saved
      services.log.warn('cannot reset the test result of a key', { slot, error: toAppError(error).message })
    }
  }
}

/** LLM endpoint preset marked `keyOptional` in the catalog (a local runtime such as Ollama). */
function keyOptional(services: Services, target: TestTarget): boolean {
  if (target.family !== 'llm' || target.id !== 'openai-compat') return false
  const profile = services.settings.get().llm.openaiCompat.profile
  return services.providers.catalogs().llm.find((c) => c.id === target.id)?.profiles.find((p) => p.id === profile)?.keyOptional === true
}

/** The verdict belongs to this key revision at this address. */
function subjectOf(services: Services, slot: KeySlot, status: SecretStatus): string {
  return JSON.stringify([slot, status.present, status.updatedAt, status.hint, endpointOf(services.settings.get(), slot)])
}

/** Saving a key starts a test, the page asks for the same one right after. */
const running = new Map<string, Promise<SecretTestResult>>()

async function testSlot(services: Services, slot: KeySlot): Promise<SecretTestResult> {
  const target = TARGETS[slot]
  const status = await services.secrets.statusOf(slot)
  const keyless = !status.present && !status.needsReentry && keyOptional(services, target)
  if (!status.present && !keyless) {
    return failed(
      slot,
      'other',
      status.needsReentry
        ? { zh: '已保存的密钥无法在本机解密，请重新粘贴', en: 'The saved key cannot be decrypted on this computer. Paste it again', ja: '保存済みの API キーをこの PC で復号できません。もう一度貼り付けてください' }
        : { zh: '尚未保存密钥', en: 'No key has been saved yet', ja: 'API キーはまだ保存されていません' }
    )
  }

  const subject = subjectOf(services, slot, status)
  const test = running.get(subject) ?? askProvider(services, slot, status.present, subject).finally(() => running.delete(subject))
  running.set(subject, test)
  return test
}

async function askProvider(services: Services, slot: KeySlot, present: boolean, subject: string): Promise<SecretTestResult> {
  const target = TARGETS[slot]
  const signal = AbortSignal.timeout(TEST_TIMEOUT_MS)
  let result: SecretTestResult
  try {
    switch (target.family) {
      case 'model3d':
        result = await services.providers.model3d(target.id).testKey(services.providers.context(target.id, signal), slot)
        break
      case 'image':
        // both image slots belong to adapters with a key test
        result = await services.providers.image(target.id).testKey!(services.providers.imageContext(target.id, signal))
        break
      case 'llm':
        result = await services.providers.llm(target.id).testKey(services.providers.llmContext(target.id, signal))
        break
    }
  } catch (thrown) {
    const error = toAppError(thrown)
    result = failed(slot, failureOf(error), errorText(error))
  }
  result = { ...result, slot }

  // an unreachable host, or a test without a key, leaves `valid` unchanged
  const verdict = result.ok || result.failure === 'insufficient_credits' ? true : result.failure === 'auth' ? false : null
  if (verdict !== null && present && subjectOf(services, slot, await services.secrets.statusOf(slot)) === subject) {
    const testedAt = new Date(services.clock.now()).toISOString()
    await services.secrets.setMeta(slot, { valid: verdict, lastTestedAt: testedAt, ...(result.region ? { region: result.region } : {}) })
  }
  return result
}

function regionPatch(id: Model3dProviderId, region: string): SettingsPatch {
  const providers: NonNullable<NonNullable<SettingsPatch['model3d']>['providers']> = {}
  providers[id] = { region }
  return { model3d: { providers } }
}

export const secretsHandlers: DomainHandlers<'secrets'> = {
  'secrets:status': (_req, services) => services.secrets.status(),

  'secrets:set': async ({ slot, value, region }, services) => {
    await services.secrets.set(slot, value)
    if (slot === 'proxy.password') return services.secrets.statusOf(slot)
    const target = TARGETS[slot]
    if (target.family === 'model3d') {
      if (SECRET_SLOTS.some((s) => s.slot === slot && s.hasRegion)) {
        await services.settings.patch(regionPatch(target.id, region ?? 'auto'))
        // Tripo's region follows from the slot
        if (region !== null && region !== 'auto' && target.id !== 'tripo') await services.secrets.setMeta(slot, { region })
      }
      // finds the region of the key and whether it is accepted (outcome: `secrets:changed`)
      void testSlot(services, slot).catch((error: unknown) => {
        services.log.warn('background key test failed', { slot, error: toAppError(error).message })
      })
    }
    return services.secrets.statusOf(slot)
  },

  'secrets:delete': async (req, services) => {
    await services.secrets.delete(req.slot)
  },

  'secrets:test': (req, services) => testSlot(services, req.slot)
}
