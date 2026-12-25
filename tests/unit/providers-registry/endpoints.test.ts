import { afterEach, describe, expect, it } from 'vitest'
import type { ProviderConfigStatus } from '@shared/domain/provider'
import { cleanupTempDirs } from '../providers-tripo/helpers'
import { closeDbs, makeHarness } from './fakes'

afterEach(() => {
  closeDbs()
  cleanupTempDirs()
})

function baseUrlOf(list: ProviderConfigStatus[], id: string): string | null {
  const hit = list.find((s) => s.ref.family === 'model3d' && s.ref.id === id)
  if (!hit) throw new Error(`no status for model3d/${id}`)
  return hit.baseUrl
}

describe('provider endpoints', () => {
  it('reports default endpoints before a key exists', async () => {
    const { registry } = makeHarness()
    const list = await registry.status()
    expect(baseUrlOf(list, 'meshy')).toBe('https://api.meshy.ai/openapi')
    // China site (TokenHub, Guangzhou)
    expect(baseUrlOf(list, 'hunyuan')).toBe('https://tokenhub.tencentmaas.com/v1')
    expect(baseUrlOf(list, 'demo')).toBeNull()
  })

  it('takes the Hunyuan region from the settings or the key', async () => {
    const pinned = makeHarness({ secrets: { hunyuan: 'sk-example0123456789' } })
    pinned.settings.value.model3d.providers.hunyuan = { region: 'global', baseUrl: null, defaultModel: null, poolLimits: {} }
    expect(baseUrlOf(await pinned.registry.status(), 'hunyuan')).toBe('https://tokenhub-intl.tencentmaas.com/v1')

    const probed = makeHarness({ secrets: { hunyuan: 'sk-example0123456789' } })
    await probed.secrets.setMeta('hunyuan', { region: 'global' })
    expect(baseUrlOf(await probed.registry.status(), 'hunyuan')).toBe('https://tokenhub-intl.tencentmaas.com/v1')
  })

  it('prefers a base URL override', async () => {
    const h = makeHarness({ secrets: { meshy: 'msy_example0123456789' } })
    h.settings.value.model3d.providers.meshy = { region: 'auto', baseUrl: 'https://relay.example.com/meshy/', defaultModel: null, poolLimits: {} }
    expect(baseUrlOf(await h.registry.status(), 'meshy')).toBe('https://relay.example.com/meshy')
  })
})
