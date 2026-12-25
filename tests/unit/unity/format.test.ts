import { describe, expect, it } from 'vitest'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import type { AssetKind } from '@shared/domain/asset'
import type { DeliveryFormat, FormatDecision, UnityProject } from '@shared/domain/engine'
import { chooseModelFormat } from '@main/core/unity/format'
import type { FormatFacts } from '@main/core/unity/types'

type ProjectBits = Pick<UnityProject, 'gltfImporter' | 'plugin'>

const project = (importer: 'gltfast' | 'unitygltf' | 'none', recommendedGltfast: string | null = '6.14.1'): ProjectBits => ({
  gltfImporter: { id: importer, version: importer === 'none' ? null : '6.14.1', recommendedGltfast },
  plugin: { installed: true, version: '0.1.0', mode: 'embedded', bundledVersion: '0.1.0', state: 'up_to_date' }
})

const facts = (kind: AssetKind, available: SidecarModelFormat[], canCloudConvertToFbx = true): FormatFacts => ({
  kind,
  available,
  canCloudConvertToFbx,
  cloudConvertCredits: canCloudConvertToFbx ? 5 : null,
  cloudConvertProvider: canCloudConvertToFbx ? 'tripo' : null,
  materialSourceGlb: available.includes('glb') ? '/lib/a.glb' : null
})

/** "glb" or "ask:install-gltfast,cloud-fbx,local-obj>install-gltfast" */
const short = (d: FormatDecision): string => (d.action === 'deliver' ? d.format : `ask:${d.options.join(',')}>${d.recommended}`)

/** "fbx:no_fbx", or "-" without a dropped pin. */
const dropped = (d: FormatDecision): string => (d.dropped === undefined ? '-' : `${d.dropped.format}:${d.dropped.code ?? '?'}`)

describe('chooseModelFormat', () => {
  const rows: Array<[string, FormatFacts, ProjectBits, DeliveryFormat, string, string]> = [
    // auto, static
    ['sends a static asset as GLB through glTFast', facts('static', ['glb', 'obj']), project('gltfast'), 'auto', 'glb', '-'],
    ['sends a static asset as GLB through UnityGLTF', facts('static', ['glb', 'obj']), project('unitygltf'), 'auto', 'glb', '-'],
    ['prefers GLB over an existing FBX for a static asset', facts('static', ['glb', 'fbx', 'obj']), project('gltfast'), 'auto', 'glb', '-'],
    ['uses the existing FBX of a static asset without an importer', facts('static', ['glb', 'fbx', 'obj']), project('none'), 'auto', 'fbx', '-'],
    ['offers three ways for a static asset without importer and FBX', facts('static', ['glb', 'obj']), project('none'), 'auto', 'ask:install-gltfast,cloud-fbx,local-obj>install-gltfast', '-'],
    ['leaves out the cloud conversion when no provider converts', facts('static', ['glb', 'obj'], false), project('none'), 'auto', 'ask:install-gltfast,local-obj>install-gltfast', '-'],
    ['sends a static asset that has only an FBX as FBX', facts('static', ['fbx']), project('gltfast'), 'auto', 'fbx', '-'],
    ['sends a static asset that has only an OBJ as OBJ', facts('static', ['obj'], false), project('none'), 'auto', 'obj', '-'],
    ['sends a static asset as GLB when nobody converts it', facts('static', ['glb', 'obj'], false), project('gltfast'), 'auto', 'glb', '-'],
    ['recommends the OBJ when the editor is too old for glTFast', facts('static', ['glb', 'obj']), project('none', null), 'auto', 'ask:cloud-fbx,local-obj>local-obj', '-'],
    ['offers only the cloud conversion when the editor is too old for glTFast', facts('rigged', ['glb']), project('none', null), 'auto', 'ask:cloud-fbx>cloud-fbx', '-'],
    // auto, rigged / animated
    ['prefers FBX for a rigged asset even with an importer', facts('rigged', ['glb', 'fbx']), project('gltfast'), 'auto', 'fbx', '-'],
    ['sends an animated asset with an FBX as FBX', facts('animated', ['glb', 'fbx']), project('none'), 'auto', 'fbx', '-'],
    ['recommends the free GLB for a rigged asset without FBX', facts('rigged', ['glb']), project('gltfast'), 'auto', 'ask:glb-generic,cloud-fbx>glb-generic', '-'],
    ['recommends the free GLB for an animated asset without FBX', facts('animated', ['glb']), project('unitygltf'), 'auto', 'ask:glb-generic,cloud-fbx>glb-generic', '-'],
    ['recommends glTFast for a rigged asset without FBX and importer', facts('rigged', ['glb']), project('none'), 'auto', 'ask:install-gltfast,cloud-fbx>install-gltfast', '-'],
    ['recommends glTFast for an animated asset without FBX and importer', facts('animated', ['glb']), project('none'), 'auto', 'ask:install-gltfast,cloud-fbx>install-gltfast', '-'],
    ['offers only the cloud conversion for a rigged asset without files', facts('rigged', [], true), project('gltfast'), 'auto', 'ask:cloud-fbx>cloud-fbx', '-'],
    ['sends a rigged asset as GLB when nobody converts it', facts('rigged', ['glb'], false), project('gltfast'), 'auto', 'glb', '-'],
    ['offers only glTFast for a rigged GLB that nobody converts', facts('rigged', ['glb'], false), project('none'), 'auto', 'ask:install-gltfast>install-gltfast', '-'],
    // pinned
    ['follows a GLB pin for a static asset', facts('static', ['glb', 'fbx', 'obj']), project('gltfast'), 'glb', 'glb', '-'],
    ['follows a GLB pin for a rigged asset with an FBX', facts('rigged', ['glb', 'fbx']), project('gltfast'), 'glb', 'glb', '-'],
    ['follows a GLB pin for a rigged asset without FBX', facts('rigged', ['glb']), project('gltfast'), 'glb', 'glb', '-'],
    ['confirms the billed conversion of a rigged asset pinned to FBX', facts('rigged', ['glb']), project('gltfast'), 'fbx', 'ask:cloud-fbx>cloud-fbx', '-'],
    ['falls back to FBX when a GLB pin has no importer', facts('static', ['glb', 'fbx', 'obj']), project('none'), 'glb', 'fbx', 'glb:no_importer'],
    ['asks when a GLB pin has neither importer nor FBX', facts('static', ['glb', 'obj']), project('none'), 'glb', 'ask:install-gltfast,cloud-fbx,local-obj>install-gltfast', '-'],
    ['follows an FBX pin when the file exists', facts('static', ['glb', 'fbx', 'obj']), project('gltfast'), 'fbx', 'fbx', '-'],
    ['confirms the billed conversion of a static asset pinned to FBX', facts('static', ['glb', 'obj']), project('gltfast'), 'fbx', 'ask:cloud-fbx>cloud-fbx', '-'],
    ['falls back to GLB when nobody converts to the pinned FBX', facts('static', ['glb', 'obj'], false), project('gltfast'), 'fbx', 'glb', 'fbx:no_fbx'],
    ['follows an OBJ pin without an importer', facts('static', ['glb', 'obj']), project('none'), 'obj', 'obj', '-'],
    ['follows an OBJ pin with an importer', facts('static', ['glb', 'obj']), project('gltfast'), 'obj', 'obj', '-'],
    ['falls back to FBX for a rigged asset pinned to OBJ', facts('rigged', ['glb', 'fbx']), project('gltfast'), 'obj', 'fbx', 'obj:rigged_obj'],
    ['drops an FBX pin without a file, a converter and an importer', facts('static', ['glb', 'obj'], false), project('none'), 'fbx', 'ask:install-gltfast,local-obj>install-gltfast', 'fbx:no_fbx'],
    ['drops an OBJ pin on a rigged asset without FBX', facts('rigged', ['glb']), project('gltfast'), 'obj', 'ask:glb-generic,cloud-fbx>glb-generic', 'obj:rigged_obj'],
    ['drops an OBJ pin on an asset that has only an FBX', facts('static', ['fbx']), project('gltfast'), 'obj', 'fbx', 'obj:no_obj'],
    ['asks when a GLB pin on a rigged asset has no importer', facts('rigged', ['glb']), project('none'), 'glb', 'ask:install-gltfast,cloud-fbx>install-gltfast', '-'],
    ['drops a GLB pin on an asset that has only an FBX', facts('static', ['fbx']), project('gltfast'), 'glb', 'fbx', 'glb:no_glb'],
    ['drops a GLB pin on an FBX asset without an importer', facts('static', ['fbx']), project('none'), 'glb', 'fbx', 'glb:no_glb'],
    ['offers only glTFast for a pinned rigged GLB that nobody converts', facts('rigged', ['glb'], false), project('none'), 'glb', 'ask:install-gltfast>install-gltfast', '-']
  ]

  it.each(rows)('%s', (_name, f, p, preference, decision, drop) => {
    const d = chooseModelFormat(f, p, preference)
    expect(short(d)).toBe(decision)
    expect(dropped(d)).toBe(drop)
  })

  it('gives a reason in every language', () => {
    for (const [, f, p, preference] of rows) {
      const d = chooseModelFormat(f, p, preference)
      expect(d.reason.zh.length).toBeGreaterThan(0)
      expect(d.reason.en.length).toBeGreaterThan(0)
      expect(d.reason.ja.length).toBeGreaterThan(0)
      if (d.action === 'ask') expect(d.options).toContain(d.recommended)
    }
  })

  it('names the dropped format and the reason', () => {
    const d = chooseModelFormat(facts('static', ['glb', 'obj'], false), project('gltfast'), 'fbx')
    expect(d.dropped).toMatchObject({
      format: 'fbx',
      code: 'no_fbx',
      reason: { en: 'FBX cannot be used: this asset has no FBX file and no provider can convert it in the cloud.' }
    })
    expect(d.reason.zh).toContain('glTF 导入器')
    for (const [, f, p, preference] of rows) {
      const made = chooseModelFormat(f, p, preference).dropped
      if (made === undefined) continue
      expect(made.format).toBe(preference)
      expect(made.reason.zh).toContain(made.format.toUpperCase())
      expect(made.reason.en).toContain(made.format.toUpperCase())
      expect(made.reason.zh).toMatch(/。$/)
      expect(made.reason.en).toMatch(/\.$/)
    }
  })

  it('names the importer as Unity shows it', () => {
    const reason = (importer: 'gltfast' | 'unitygltf'): string => chooseModelFormat(facts('static', ['glb']), project(importer), 'auto').reason.en
    expect(reason('gltfast')).toBe('The project has a glTF importer (glTFast)')
    expect(reason('unitygltf')).toBe('The project has a glTF importer (UnityGLTF)')
  })

  it('writes the reason without a full stop', () => {
    for (const [, f, p, preference] of rows) {
      const d = chooseModelFormat(f, p, preference)
      expect(d.reason.zh, d.reason.zh).not.toMatch(/[。.]$/)
      expect(d.reason.en, d.reason.en).not.toMatch(/\.$/)
    }
  })
})
