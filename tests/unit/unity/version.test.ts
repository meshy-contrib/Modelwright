import { describe, expect, it } from 'vitest'
import { readMetaGuid, unityGuid } from '@main/core/unity/guid'
import { metaFolder, metaGuidOnly, metaTextureV12 } from '@main/core/unity/meta'
import { importRootFrom, isSafeFileName, normalizeAssetsRelative, normalizeProjectPath, projectKey, sameProject } from '@main/core/unity/paths'
import { findEditorProcess, isSecondaryEditor, parseProcessListJson, projectPathArg } from '@main/core/unity/process'
import {
  compareVersions,
  isSupportedEditor,
  oldCleanupMessage,
  parseEditorVersion,
  parseProjectVersionTxt,
  recommendedGltfastVersion
} from '@main/core/unity/version'
import { TUANJIE_OPAQUE_GUID } from './fixtures'

describe('editor version parsing', () => {
  it('parses international, China, Tuanjie and Unity 6 versions', () => {
    expect(parseEditorVersion('2022.3.62f3')).toMatchObject({ major: 2022, minor: 3, patch: 62, type: 'f', build: 3, china: false, flavor: 'unity' })
    expect(parseEditorVersion('2022.3.62f1c1')).toMatchObject({ patch: 62, build: 1, china: true, flavor: 'unity-china' })
    expect(parseEditorVersion('2022.3.61t8')).toMatchObject({ type: 't', build: 8, china: false, flavor: 'tuanjie' })
    expect(parseEditorVersion(' 6000.3.25f1 \n')).toMatchObject({ raw: '6000.3.25f1', major: 6000, minor: 3, patch: 25 })
    expect(parseEditorVersion('6000.7.0b2')).toMatchObject({ type: 'b', build: 2 })
  })

  it('rejects invalid version strings', () => {
    for (const bad of ['', '2022.3', '2022.3.62', '2022.3.62q1', 'v2022.3.62f1', '2022.3.62f1c', '2022.3.62f1 (abc)']) {
      expect(parseEditorVersion(bad), bad).toBeNull()
    }
  })

  it('reads ProjectVersion.txt with revision and Tuanjie version', () => {
    const tj = parseProjectVersionTxt('m_EditorVersion: 2022.3.61t8\nm_EditorVersionWithRevision: 2022.3.61t8 (4d1c4dc33c81)\nm_TuanjieEditorVersion: 1.6.7\n')
    expect(tj).toMatchObject({ raw: '2022.3.61t8', revision: '4d1c4dc33c81', tuanjieVersion: '1.6.7', flavor: 'tuanjie' })
    const unity = parseProjectVersionTxt('m_EditorVersion: 2022.3.62f3\r\nm_EditorVersionWithRevision: 2022.3.62f3 (96770f904ca7)\r\n')
    expect(unity).toMatchObject({ raw: '2022.3.62f3', revision: '96770f904ca7', tuanjieVersion: null, flavor: 'unity' })
    expect(parseProjectVersionTxt('m_EditorVersion: 2021.3.45f1\n')).toMatchObject({ revision: null })
    expect(parseProjectVersionTxt('nothing here')).toBeNull()
  })

  it('supports editors from 2022.3', () => {
    const v = (raw: string): boolean => isSupportedEditor(parseEditorVersion(raw)!)
    expect(v('2021.3.45f1')).toBe(false)
    expect(v('2022.2.21f1')).toBe(false)
    expect(v('2022.3.0f1')).toBe(true)
    expect(v('2022.3.61t8')).toBe(true)
    expect(v('2023.2.20f1')).toBe(true)
    expect(v('6000.0.84f1')).toBe(true)
  })
})

describe('glTFast version table', () => {
  const rec = (raw: string): string | null => recommendedGltfastVersion(parseEditorVersion(raw)!)
  it('recommends a glTFast version per editor', () => {
    expect(rec('6000.0.84f1')).toBe('6.20.0')
    expect(rec('6000.6.4f1')).toBe('6.20.0')
    expect(rec('2022.3.62f3')).toBe('6.14.1') // last public 2022.3 patch
    expect(rec('2022.3.62f1c1')).toBe('6.14.1') // China build
    expect(rec('2022.3.61t8')).toBe('6.14.1') // Tuanjie 1.x
    expect(rec('2022.3.67f2')).toBe('6.18.0') // extended-support patch
    expect(rec('2022.3.70f1')).toBe('6.18.0')
    expect(rec('2023.2.20f1')).toBe('6.14.1')
    expect(rec('2021.3.46f1')).toBe('6.14.1')
    expect(rec('2021.3.45f1')).toBeNull()
    expect(rec('2019.4.40f1')).toBeNull()
  })
  it('keeps Tuanjie on 6.14.1', () => {
    expect(rec('2022.3.67t1')).toBe('6.14.1')
  })
})

describe('compareVersions', () => {
  it('compares numerically and puts pre-releases first', () => {
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0)
    expect(compareVersions('0.0.9', '0.1.0')).toBeLessThan(0)
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.0.0-pre.1', '1.0.0')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0-exp.2')).toBeGreaterThan(0)
    expect(compareVersions('garbage', '0.0.0')).toBe(0)
  })
})

describe('oldCleanupMessage', () => {
  it('counts the mesh copies in each language', () => {
    const text = oldCleanupMessage({ hazard: 'cloth_copy', state: 'disk_old', running: null, onDisk: '0.1.30' }, ['Hero_Cloth.mesh', 'Hero_Cloth_2.mesh', 'Hero_Cloth_3.mesh'])
    expect(text.zh).toContain('（Hero_Cloth.mesh 等 3 个）')
    expect(text.en).toContain('(Hero_Cloth.mesh and 2 more)')
    expect(text.ja).toContain('（Hero_Cloth.mesh ほか 2 件）')
  })
})

describe('GUIDs', () => {
  it('is stable and differs by asset, role and copy key', () => {
    const a = unityGuid('ast_0000000001abcdefghjk', 'model:WoodenChair.glb')
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(unityGuid('ast_0000000001abcdefghjk', 'model:WoodenChair.glb')).toBe(a)
    expect(unityGuid('ast_0000000001abcdefghjk', 'model:WoodenChair.glb', '')).toBe(a)
    expect(unityGuid('ast_0000000001abcdefghjk', 'model:WoodenChair.glb', 'c2')).not.toBe(a)
    expect(unityGuid('ast_0000000001abcdefghjk', 'baseColor:WoodenChair_BaseColor.png')).not.toBe(a)
    expect(unityGuid('ast_0000000002abcdefghjk', 'model:WoodenChair.glb')).not.toBe(a)
  })

  it('hashes the asset id, copy key and role with MD5', async () => {
    const { createHash } = await import('node:crypto')
    const expected = createHash('md5').update('modelwright\u0000asset-1\u0000c2\u0000model:Chair.glb').digest('hex')
    expect(unityGuid('asset-1', 'model:Chair.glb', 'c2')).toBe(expected)
    expect(unityGuid('folder', 'Assets/Modelwright')).toBe(createHash('md5').update('modelwright\u0000folder\u0000\u0000Assets/Modelwright').digest('hex'))
  })

  it('reads hex GUIDs and opaque Tuanjie tokens', () => {
    expect(readMetaGuid('fileFormatVersion: 2\nguid: 5f0c8d1e2a3b4c5d6e7f8091a2b3c4d5\n')).toEqual({ kind: 'hex', guid: '5f0c8d1e2a3b4c5d6e7f8091a2b3c4d5' })
    expect(readMetaGuid(`fileFormatVersion: 2\r\nguid: ${TUANJIE_OPAQUE_GUID}\r\nTextureImporter:\r\n`)).toEqual({ kind: 'opaque', token: TUANJIE_OPAQUE_GUID })
    // Unity writes lower-case hex
    expect(readMetaGuid('guid: 5F0C8D1E2A3B4C5D6E7F8091A2B3C4D5\n')).toEqual({ kind: 'opaque', token: '5F0C8D1E2A3B4C5D6E7F8091A2B3C4D5' })
    expect(readMetaGuid('fileFormatVersion: 2\nfolderAsset: yes\n')).toBeNull()
    // `guid` inside the importer block
    expect(readMetaGuid('fileFormatVersion: 2\n  script: {fileID: 0, guid: 5f0c8d1e2a3b4c5d6e7f8091a2b3c4d5, type: 3}\n')).toBeNull()
  })
})

describe('.meta templates', () => {
  const guid = '5f0c8d1e2a3b4c5d6e7f8091a2b3c4d5'
  it('writes GUID-only and folder metas with LF endings', () => {
    expect(metaGuidOnly(guid)).toBe(`fileFormatVersion: 2\nguid: ${guid}\n`)
    const folder = metaFolder(guid)
    expect(folder).toBe(`fileFormatVersion: 2\nguid: ${guid}\nfolderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n`)
    expect(folder).not.toContain('\r')
  })

  it('writes the TextureImporter v12 block per role', () => {
    const normal = metaTextureV12(guid, 'normal', 2048, false)
    expect(normal.startsWith(`fileFormatVersion: 2\nguid: ${guid}\nTextureImporter:\n`)).toBe(true)
    expect(normal).toContain('  serializedVersion: 12\n')
    expect(normal).toContain('    sRGBTexture: 0\n')
    expect(normal).toContain('  textureType: 1\n')
    expect(normal).toContain('  userData: \n')
    expect(normal.endsWith('\n')).toBe(true)
    expect(normal).not.toContain('\r')

    const base = metaTextureV12(guid, 'baseColor', 1024, true)
    expect(base).toContain('    sRGBTexture: 1\n')
    expect(base).toContain('  textureType: 0\n')
    expect(base).toContain('  alphaUsage: 1\n')
    expect(base).toContain('  alphaIsTransparency: 1\n')
    expect(base.match(/maxTextureSize: 1024/g)).toHaveLength(3) // importer + two platform entries

    const mask = metaTextureV12(guid, 'mask', 2048, true)
    expect(mask).toContain('    sRGBTexture: 0\n')
    expect(mask).toContain('  textureType: 0\n')
    expect(mask).toContain('  alphaUsage: 1\n')
    expect(mask).toContain('  alphaIsTransparency: 0\n') // alpha is smoothness
  })

  it('has the key set of the TextureImporter template', () => {
    const keys = metaTextureV12(guid, 'normal', 2048, false)
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => l.replace(/:.*$/, '').trim())
    for (const key of ['internalIDToNameTable', 'mipmaps', 'bumpmap', 'textureSettings', 'platformSettings', 'spriteSheet', 'pSDShowRemoveMatteOption', 'assetBundleVariant']) {
      expect(keys, key).toContain(key)
    }
    expect(keys.filter((k) => k === '- serializedVersion')).toHaveLength(2)
  })
})

describe('paths', () => {
  it('ignores case and separators in project paths', () => {
    expect(normalizeProjectPath('d:\\Games\\My Project\\')).toBe('D:\\Games\\My Project')
    expect(normalizeProjectPath('d:/Games/My Project/')).toBe(normalizeProjectPath('D:\\Games\\My Project'))
    // lookup key, also stored in old rows of the `deliveries` table
    expect(projectKey('D:\\Games\\My Project\\')).toBe('d:/games/my project')
    expect(projectKey('D:\\Games\\My Project')).toBe(projectKey('d:/games/my project/'))
    expect(sameProject('D:/Games/A', 'd:\\games\\a')).toBe(true)
    expect(sameProject('D:/Games/A', 'D:/Games/AB')).toBe(false)
  })

  it('accepts only plain folders inside Assets/', () => {
    expect(normalizeAssetsRelative('Assets/Modelwright')).toBe('Assets/Modelwright')
    expect(normalizeAssetsRelative('Assets\\Art\\Modelwright\\')).toBe('Assets/Art/Modelwright')
    expect(normalizeAssetsRelative('Assets')).toBe('Assets')
    expect(normalizeAssetsRelative('Assets/Console/Auxiliary')).toBe('Assets/Console/Auxiliary')
    for (const bad of ['', 'Modelwright', 'Assets/../Packages', 'C:/x/Assets/Modelwright', '/Assets/Modelwright', 'Assets//Modelwright', 'Assets/.hidden', 'Assets/Skip~/x', 'Assets/foo.', 'Assets/foo./x', 'Assets/foo /x', 'AssetsExtra/x', 'Assets/a:b', 'Assets/a*b', 'Assets/a?b', 'Assets/CON', 'Assets/Art/aux/Props', 'Assets/nul.models', 'Assets/COM1 .x/y']) {
      expect(normalizeAssetsRelative(bad), bad).toBeNull()
    }
  })

  it('reads a pasted import folder', () => {
    for (const input of ['Art/Props', '/Assets/Art/Props', 'assets/Art/Props/', '"D:~Games~Demo~Assets~Art~Props"', 'd:/games/demo/Assets/Art/Props']) {
      expect(importRootFrom(input.replaceAll('~', '\\'), 'D:/Games/Demo'), input).toBe('Assets/Art/Props')
    }
    expect(importRootFrom('Assets', 'D:/Games/Demo')).toBe('Assets')
    for (const bad of ['D:/Other/Assets/Art', '//server/Assets/Art', '../Art', 'Art//Props', 'D:/Games/Demo/Packages/x']) expect(importRootFrom(bad, 'D:/Games/Demo'), bad).toBeNull()
  })

  it('recognises plain file names', () => {
    expect(isSafeFileName('WoodenChair_BaseColor.png')).toBe(true)
    expect(isSafeFileName('Hero@Walk.fbx')).toBe(true)
    for (const bad of ['', '.', '..', 'a/b.png', 'a\\b.png', 'C:x', 'x?.png', 'x\u0001.png', 'x'.repeat(201)]) expect(isSafeFileName(bad), bad).toBe(false)
  })
})

describe('editor process matching', () => {
  const editor = '"C:\\Program Files\\Unity\\Hub\\Editor\\2022.3.62f3\\Editor\\Unity.exe" -projectpath "D:\\Games\\My Project" -useHub -hubIPC'
  const worker =
    '"C:\\Program Files\\Unity\\Hub\\Editor\\2022.3.62f3\\Editor\\Unity.exe" -adb2 -batchMode -noUpm -name AssetImportWorker0 -projectPath "D:/Games/My Project" -logFile Logs/AssetImportWorker0.log -srvPort 51234'
  const batch = 'Unity.exe -batchmode -quit -projectPath D:\\Games\\MyProject -executeMethod Build.Run'

  it('recognises import workers and batch-mode editors', () => {
    expect(isSecondaryEditor(editor)).toBe(false)
    expect(isSecondaryEditor(worker)).toBe(true)
    expect(isSecondaryEditor(batch)).toBe(true)
    expect(isSecondaryEditor('Unity.exe -name AssetImportWorker12 -projectPath x')).toBe(true)
    expect(isSecondaryEditor('Unity.exe -projectpath D:\\batchmode-tests')).toBe(false)
  })

  it('reads -projectPath in any quoting and casing', () => {
    expect(projectPathArg(editor)).toBe('D:\\Games\\My Project')
    expect(projectPathArg(batch)).toBe('D:\\Games\\MyProject')
    expect(projectPathArg('Tuanjie.exe -ProjectPath "E:/tj/Game"')).toBe('E:/tj/Game')
    expect(projectPathArg('Unity.exe -createProject D:\\x')).toBeNull()
  })

  it('finds the interactive editor of a project', () => {
    const list = [
      { pid: 100, name: 'Unity.exe', commandLine: worker },
      { pid: 101, name: 'Unity.exe', commandLine: 'Unity.exe -projectpath "D:\\Games\\Other"' },
      { pid: 102, name: 'Unity.exe', commandLine: editor }
    ]
    expect(findEditorProcess(list, 'd:/games/my project')?.pid).toBe(102)
    expect(findEditorProcess([list[0]!], 'D:/Games/My Project')).toBeNull()
    expect(findEditorProcess(list, 'D:/Games/Nope')).toBeNull()
  })

  it('parses the PowerShell process list', () => {
    expect(parseProcessListJson('')).toEqual([])
    expect(parseProcessListJson('not json')).toEqual([])
    expect(parseProcessListJson('{"ProcessId":7,"Name":"Unity.exe","CommandLine":"Unity.exe -projectpath D:\\\\a"}')).toEqual([
      { pid: 7, name: 'Unity.exe', commandLine: 'Unity.exe -projectpath D:\\a' }
    ])
    expect(parseProcessListJson('[{"ProcessId":7,"Name":"Unity.exe","CommandLine":null},{"Name":"x"}]')).toEqual([{ pid: 7, name: 'Unity.exe', commandLine: '' }])
  })
})
