// Picks the model format of a delivery. GLB is preferred (all local post-processing works on it), Humanoid needs
// Unity's FBX importer, OBJ is the fallback for static meshes without a glTF importer.
// `reason` is a phrase without full stop, `dropped.reason` a whole sentence.

import { AppFailure, appError } from '@shared/common'
import type { LocalizedText } from '@shared/common'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import type { AskDecision, DroppedFormat, FormatChoice, FormatDecision, FormatDropCode, UnityProject } from '@shared/domain/engine'
import type { ChooseModelFormat, FormatFacts } from './types'

const deliver = (format: SidecarModelFormat, reason: LocalizedText): FormatDecision => ({ action: 'deliver', format, reason })

const ask = (options: FormatChoice[], recommended: FormatChoice, reason: LocalizedText): AskDecision => ({
  action: 'ask',
  options,
  recommended,
  reason
})

export const FORMAT_LABEL: Record<SidecarModelFormat, string> = { glb: 'GLB', fbx: 'FBX', obj: 'OBJ' }

const WAY_IN: Record<SidecarModelFormat, FormatChoice> = { glb: 'install-gltfast', fbx: 'cloud-fbx', obj: 'local-obj' }

const DROP_WHY: Record<FormatDropCode, LocalizedText> = {
  no_fbx: { zh: '该资产没有 FBX 文件，也没有可用于云端转换的服务商', en: 'this asset has no FBX file and no provider can convert it in the cloud', ja: 'このアセットには FBX ファイルがなく、クラウドで変換できるプロバイダーもありません' },
  rigged_obj: { zh: 'OBJ 不支持骨骼和动画', en: 'OBJ does not support skeletons or animations', ja: 'OBJ はボーンとアニメーションに対応していません' },
  no_obj: { zh: '该资产没有可导出为 OBJ 的 GLB 文件', en: 'this asset has no GLB file to export as OBJ', ja: 'このアセットには OBJ に書き出せる GLB ファイルがありません' },
  no_importer: { zh: '项目中没有 glTF 导入器', en: 'the project has no glTF importer', ja: 'プロジェクトに glTF インポーターがありません' },
  no_glb: { zh: '该资产没有 GLB 文件', en: 'this asset has no GLB file', ja: 'このアセットには GLB ファイルがありません' }
}

export function sentenceBody(sentence: LocalizedText): LocalizedText {
  return { zh: sentence.zh.replace(/。$/, ''), en: sentence.en.replace(/\.$/, ''), ja: sentence.ja.replace(/。$/, '') }
}

export function noImporterQuestion(facts: Pick<FormatFacts, 'available' | 'canCloudConvertToFbx'>, reason: LocalizedText, canInstall: boolean): AskDecision {
  const obj = facts.available.includes('obj')
  const options: FormatChoice[] = canInstall ? ['install-gltfast'] : []
  if (facts.canCloudConvertToFbx) options.push('cloud-fbx')
  if (obj) options.push('local-obj')
  return ask(options, canInstall ? 'install-gltfast' : obj ? 'local-obj' : 'cloud-fbx', reason)
}

export const chooseModelFormat: ChooseModelFormat = (facts, project, preference) => {
  const has = (f: SidecarModelFormat): boolean => facts.available.includes(f)
  const importer = project.gltfImporter.id !== 'none'

  if (preference !== 'auto') {
    if (has(preference) && (preference !== 'glb' || importer)) {
      return deliver(preference, {
        zh: `使用指定的 ${FORMAT_LABEL[preference]}`,
        en: `Using ${FORMAT_LABEL[preference]}, as selected`,
        ja: `指定した ${FORMAT_LABEL[preference]} を使います`
      })
    }
    // a pinned FBX that has to be converted costs credits: ask
    if (preference === 'fbx' && facts.canCloudConvertToFbx) {
      return ask(['cloud-fbx'], 'cloud-fbx', {
        zh: '已指定 FBX，但该资产尚无 FBX 文件，需要云端转换（消耗积分）',
        en: 'FBX is selected, but this asset has no FBX file yet; it needs a cloud conversion (uses credits)',
        ja: 'FBX が指定されていますが、このアセットにはまだ FBX ファイルがありません。クラウドでの変換が必要です（クレジットを消費します）'
      })
    }
    const decision = automatic(facts, project.gltfImporter)
    if (decision.action === 'ask' && decision.options.includes(WAY_IN[preference])) return decision
    return { ...decision, dropped: droppedPin(preference, facts) }
  }

  return automatic(facts, project.gltfImporter)
}

function droppedPin(format: SidecarModelFormat, facts: FormatFacts): DroppedFormat {
  let code: FormatDropCode
  if (format === 'fbx') code = 'no_fbx'
  else if (format === 'obj') code = facts.kind === 'static' ? 'no_obj' : 'rigged_obj'
  else code = facts.available.includes('glb') ? 'no_importer' : 'no_glb'
  const why = DROP_WHY[code]
  return {
    format,
    code,
    reason: { zh: `无法使用指定的 ${FORMAT_LABEL[format]}：${why.zh}。`, en: `${FORMAT_LABEL[format]} cannot be used: ${why.en}.`, ja: `指定した ${FORMAT_LABEL[format]} は使えません：${why.ja}。` }
  }
}

function automatic(facts: FormatFacts, gltfImporter: UnityProject['gltfImporter']): FormatDecision {
  const has = (f: SidecarModelFormat): boolean => facts.available.includes(f)
  const importer = gltfImporter.id !== 'none'
  const canInstall = gltfImporter.recommendedGltfast !== null

  if (facts.kind !== 'static') {
    if (has('fbx')) {
      return deliver('fbx', {
        zh: '带骨骼 / 动画的资产使用 FBX',
        en: 'Rigged or animated assets use FBX',
        ja: 'ボーン / アニメーション付きのアセットは FBX を使います'
      })
    }
    const glbWorks = importer && has('glb')
    if (facts.canCloudConvertToFbx) {
      // the GLB arrives as a Generic rig, a Humanoid avatar needs the FBX
      if (glbWorks) {
        return ask(['glb-generic', 'cloud-fbx'], 'glb-generic', {
          zh: '带骨骼 / 动画的资产尚无 FBX 文件',
          en: 'Rigged / animated asset has no FBX file yet',
          ja: 'ボーン / アニメーション付きのアセットにはまだ FBX ファイルがありません'
        })
      }
      if (has('glb') && canInstall) {
        return ask(['install-gltfast', 'cloud-fbx'], 'install-gltfast', {
          zh: '带骨骼 / 动画的资产尚无 FBX 文件，项目中也没有 glTF 导入器',
          en: 'Rigged / animated asset has no FBX file yet, and the project has no glTF importer',
          ja: 'ボーン / アニメーション付きのアセットにはまだ FBX ファイルがなく、プロジェクトにも glTF インポーターがありません'
        })
      }
      return ask(['cloud-fbx'], 'cloud-fbx', {
        zh: '带骨骼 / 动画的资产尚无 FBX 文件，需要云端转换（消耗积分）',
        en: 'Rigged / animated asset has no FBX file yet; it needs a cloud conversion (uses credits)',
        ja: 'ボーン / アニメーション付きのアセットにはまだ FBX ファイルがありません。クラウドでの変換が必要です（クレジットを消費します）'
      })
    }
    if (glbWorks) {
      return deliver('glb', {
        zh: '没有可用的 FBX，通过 glTF 导入器以 Generic 骨架导入',
        en: 'No FBX is available, so it is imported as a Generic rig through the glTF importer',
        ja: '使える FBX がないため、glTF インポーター経由で Generic スケルトンとしてインポートします'
      })
    }
    if (!canInstall) {
      throw new AppFailure(
        appError('unsupported', 'The Unity version of this project cannot import a rigged GLB, and this asset has no FBX file. Choose a project with Unity 2022.3 or newer.', {
          messageZh: '该项目的 Unity 版本无法导入带骨骼的 GLB，此资产也没有 FBX 文件。请选择 2022.3 或更高版本的项目。',
          messageJa: 'このプロジェクトの Unity ではボーン付きの GLB をインポートできず、このアセットには FBX ファイルもありません。2022.3 以降のプロジェクトを選んでください。'
        })
      )
    }
    return ask(['install-gltfast'], 'install-gltfast', {
      zh: '带骨骼的资产没有 FBX，项目中也没有 glTF 导入器',
      en: 'Rigged asset has no FBX, and the project has no glTF importer',
      ja: 'ボーン付きのアセットに FBX がなく、プロジェクトにも glTF インポーターがありません'
    })
  }

  if (importer && has('glb')) {
    const name = gltfImporter.id === 'gltfast' ? 'glTFast' : 'UnityGLTF'
    return deliver('glb', {
      zh: `项目已安装 glTF 导入器（${name}）`,
      en: `The project has a glTF importer (${name})`,
      ja: `プロジェクトに glTF インポーター（${name}）がインストールされています`
    })
  }
  if (has('fbx')) {
    return deliver('fbx', {
      zh: importer ? '该资产没有 GLB 文件，使用已有的 FBX' : '项目中没有 glTF 导入器，使用已有的 FBX',
      en: importer ? 'This asset has no GLB file, so the existing FBX is used' : 'The project has no glTF importer, so the existing FBX is used',
      ja: importer ? 'このアセットには GLB ファイルがないため、既存の FBX を使います' : 'プロジェクトに glTF インポーターがないため、既存の FBX を使います'
    })
  }
  if (has('glb')) {
    return noImporterQuestion(facts, { zh: '项目中没有 glTF 导入器', en: 'The project has no glTF importer', ja: 'プロジェクトに glTF インポーターがありません' }, canInstall)
  }
  return deliver('obj', { zh: '该资产只有 OBJ 文件', en: 'This asset only has an OBJ file', ja: 'このアセットには OBJ ファイルしかありません' })
}
