// 局部修色 in the main process:
//   open    lists the pictures of a version and which of them can be edited
//   pixels  decodes one picture to straight RGBA
//   save    puts the changed texels into a copy of the GLB and commits it as a new `texture_edit` version

import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { Clock, Logger, VersionId } from '@shared/common'
import { VERSION_FILES, versionDir } from '@shared/domain/asset'
import type { AssetFlags, AssetVersion, VersionRecipe } from '@shared/domain/asset'
import type { PipelineManifest } from '@shared/domain/postprocess'
import type { TextureEditBlock, TextureEditImage, TextureEditOpened, TextureEditSaveRequest, TextureEditSaved } from '@shared/domain/textureEdit'
import { TEXTURE_EDIT_MAX_SIDE } from '@shared/domain/textureEdit'
import { GlbPatchError, assertGlbImagePatchSupported, glbImageBytes, imageEditBlock, listGlbImages, parseGlb, replaceGlbImage } from '@shared/mesh/glbImagePatch'
import type { ParsedGlb } from '@shared/mesh/glbImagePatch'
import { MOTIONS_FILE_NAME } from '@shared/motion/recipe'
import { fail, nameInVersion, remapOrigins } from '../jobs/completion'
import type { FrozenFile } from '../jobs/completion'
import { hashFile, sha256Hex } from '../library/fsx'
import type { CommitVersionInput, Library, StagedFile } from '../library/types'
import type { MeshService } from '../mesh/types'
import type { PreflightService } from '../preflight/types'
import { colourChunksOf, withColourChunks } from './pngColour'

export interface TextureEditDeps {
  library: Library
  mesh: Pick<MeshService, 'inspect'>
  preflight: Pick<PreflightService, 'acceptance'>
  log: Logger
  clock: Clock
}

export interface TextureEditService {
  open(versionId: VersionId): Promise<TextureEditOpened>
  pixels(sessionId: string, imageIndex: number): Promise<{ width: number; height: number; rgba: Uint8Array }>
  save(request: TextureEditSaveRequest): Promise<TextureEditSaved>
  close(sessionId: string): void
}

interface Session {
  id: string
  versionId: VersionId
  modelSha256: string
  currentAtOpen: VersionId | null
  images: Map<number, TextureEditImage>
  queue: Promise<unknown>
}

/** Stored texel values: Sharp would convert a picture with an ICC profile to sRGB. three.js shows them unconverted. */
async function decode(bytes: Uint8Array): Promise<{ data: Uint8Array; width: number; height: number; opaque: boolean }> {
  const { data, info } = await sharp(bytes, { failOn: 'none', ignoreIcc: true, limitInputPixels: TEXTURE_EDIT_MAX_SIDE * TEXTURE_EDIT_MAX_SIDE }).raw().toBuffer({ resolveWithObject: true })
  const pixels = info.width * info.height
  const channels = info.channels
  const out = new Uint8Array(pixels * 4)
  let opaque = true
  for (let i = 0; i < pixels; i++) {
    const s = i * channels
    const d = i * 4
    if (channels >= 3) {
      out[d] = data[s]!
      out[d + 1] = data[s + 1]!
      out[d + 2] = data[s + 2]!
      out[d + 3] = channels === 4 ? data[s + 3]! : 255
    } else {
      out[d] = out[d + 1] = out[d + 2] = data[s]!
      out[d + 3] = channels === 2 ? data[s + 1]! : 255
    }
    if (out[d + 3] !== 255) opaque = false
  }
  return { data: out, width: info.width, height: info.height, opaque }
}

/** PNG with the colour profile (ICC, sRGB, gamma or chromaticity chunks) of the picture it replaces. */
async function encodePng(rgba: Uint8Array, width: number, height: number, opaque: boolean, original: Uint8Array): Promise<Uint8Array> {
  let pipeline = sharp(rgba, { raw: { width, height, channels: 4 }, limitInputPixels: TEXTURE_EDIT_MAX_SIDE * TEXTURE_EDIT_MAX_SIDE })
  // same RGBA without the alpha channel, a quarter smaller
  if (opaque) pipeline = pipeline.removeAlpha()
  const out = await pipeline.png({ compressionLevel: 6, adaptiveFiltering: true }).toBuffer()
  return withColourChunks(new Uint8Array(out.buffer, out.byteOffset, out.byteLength), await colourChunksOf(original))
}

async function pictureBlock(bytes: Uint8Array): Promise<{ block: TextureEditBlock; width: number; height: number }> {
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
  try {
    meta = await sharp(bytes, { failOn: 'none' }).metadata()
  } catch {
    return { block: 'unreadable', width: 0, height: 0 }
  }
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (width === 0 || height === 0) return { block: 'unreadable', width, height }
  if (width > TEXTURE_EDIT_MAX_SIDE || height > TEXTURE_EDIT_MAX_SIDE) return { block: 'too_large', width, height }
  if (meta.depth !== undefined && meta.depth !== 'uchar') return { block: 'bit_depth', width, height }
  if (meta.orientation !== undefined && meta.orientation !== 1) return { block: 'orientation', width, height }
  return { block: null, width, height }
}

export function createTextureEditService(deps: TextureEditDeps): TextureEditService {
  const log = deps.log.child('texture-edit')
  const sessions = new Map<string, Session>()

  const sourceOf = (versionId: VersionId): AssetVersion => {
    const version = deps.library.getVersion(versionId)
    if (version === null) throw fail('not_found', 'This model version does not exist or was deleted', '该模型版本不存在或已被删除', 'このモデルバージョンは存在しないか、削除されています', 'source_missing')
    return version
  }

  const sessionOf = (sessionId: string): Session => {
    const session = sessions.get(sessionId)
    if (session === undefined) throw fail('not_found', 'This color fix session has ended. Open “Fix colors” again', '本次修色已结束，请重新打开「局部修色」', 'この修正はすでに終了しています。「色の部分修正」を開き直してください', 'session_gone')
    return session
  }

  async function readSource(session: Session): Promise<{ version: AssetVersion; bytes: Uint8Array }> {
    const version = sourceOf(session.versionId)
    const bytes = new Uint8Array(await readFile(deps.library.abs(version.modelPath)))
    if (sha256Hex(bytes) !== session.modelSha256) {
      throw fail('validation', 'The model file was changed while you were editing, so the edits were not saved. Open “Fix colors” again', '模型文件在修色期间被修改，本次修改未保存。请重新打开「局部修色」', '色の修正中にモデルファイルが変更されたため、今回の修正は保存されていません。「色の部分修正」を開き直してください', 'source_changed')
    }
    return { version, bytes }
  }

  function parse(bytes: Uint8Array): ParsedGlb {
    try {
      const parsed = parseGlb(bytes)
      assertGlbImagePatchSupported(parsed)
      return parsed
    } catch (thrown) {
      if (thrown instanceof GlbPatchError) throw fail('unsupported', thrown.message, '该模型文件不支持修色', 'このモデルファイルは色を修正できません', thrown.problem)
      throw thrown
    }
  }

  async function save(request: TextureEditSaveRequest): Promise<TextureEditSaved> {
    const session = sessionOf(request.sessionId)
    const source = sourceOf(session.versionId)
    // a repeated save returns the version it already made
    const made = deps.library.getDetail(source.assetId).versions.find((v) => v.recipe.kind === 'texture_edit' && v.recipe.sessionId === session.id && v.recipe.revision === request.revision)
    if (made !== undefined) return { version: made, madeCurrent: deps.library.getAsset(source.assetId)?.currentVersionId === made.id, bytesBefore: source.files.find((f) => f.path === source.modelPath)?.bytes ?? 0, bytesAfter: made.files.find((f) => f.path === made.modelPath)?.bytes ?? 0 }

    const { bytes: original } = await readSource(session)
    const parsedOriginal = parse(original)

    // 1. pictures: fresh decode, painted texels on top
    const recipeImages: Extract<VersionRecipe, { kind: 'texture_edit' }>['images'] = []
    const painted = new Map<number, Uint8Array>()
    for (const edit of request.images) {
      const info = session.images.get(edit.index)
      if (info === undefined || info.block !== null) throw fail('validation', `Texture ${edit.index} cannot be edited`, '此贴图不支持修色', 'このテクスチャは色を修正できません', 'not_editable')
      if (painted.has(edit.index)) throw fail('validation', `Texture ${edit.index} was submitted twice`, '同一张贴图被重复提交', '同じテクスチャが重複して送信されました', 'duplicate_image')
      const encoded = glbImageBytes(parsedOriginal, edit.index)
      const base = await decode(encoded)
      const total = base.width * base.height
      if (edit.runs.length % 2 !== 0) throw fail('validation', 'The color edit data is malformed', '修色数据格式错误', '色修正データの形式が正しくありません', 'bad_runs')
      let texels = 0
      for (let i = 0; i < edit.runs.length; i += 2) {
        const start = edit.runs[i]!
        const length = edit.runs[i + 1]!
        if (length === 0 || start + length > total) throw fail('validation', 'The color edits reach outside the texture', '修色数据超出贴图范围', '色修正データがテクスチャの範囲を超えています', 'bad_runs')
        texels += length
      }
      if (edit.rgb.byteLength !== texels * 3) throw fail('validation', 'The number of colors does not match the edit data', '修色数据的颜色数量不匹配', '色修正データの色の数が一致しません', 'bad_runs')
      const rgba = base.data
      let changed = false
      let cursor = 0
      for (let i = 0; i < edit.runs.length; i += 2) {
        const start = edit.runs[i]!
        const length = edit.runs[i + 1]!
        for (let t = start; t < start + length; t++) {
          const d = t * 4
          const r = edit.rgb[cursor]!
          const g = edit.rgb[cursor + 1]!
          const b = edit.rgb[cursor + 2]!
          cursor += 3
          if (rgba[d] !== r || rgba[d + 1] !== g || rgba[d + 2] !== b) {
            rgba[d] = r
            rgba[d + 1] = g
            rgba[d + 2] = b
            changed = true
          }
        }
      }
      if (!changed) continue
      painted.set(edit.index, await encodePng(rgba, base.width, base.height, base.opaque, encoded))
      recipeImages.push({ index: edit.index, width: base.width, height: base.height })
    }
    if (painted.size === 0) throw fail('validation', 'Nothing was changed, so no new version was created', '没有实际改动，未创建新版本', '変更がないため、新しいバージョンは作成していません', 'no_change')

    // 2. model: swap the painted pictures; a painted WebP also replaces its PNG fallback (`showOnlyImage`)
    let glb = original
    try {
      for (const [index, png] of painted) glb = replaceGlbImage(glb, index, png, 'image/png', { showOnly: true })
    } catch (thrown) {
      if (thrown instanceof GlbPatchError) throw fail('unsupported', thrown.message, '该模型文件不支持修色', 'このモデルファイルは色を修正できません', thrown.problem)
      throw thrown
    }

    // 3. sidecars in their current state, the motions can have changed while painting
    const attachments: Array<FrozenFile & { recordedSha256: string }> = []
    for (const file of sourceOf(session.versionId).files) {
      if (file.role !== 'animation') continue
      try {
        const { sha256 } = await hashFile(deps.library.abs(file.path))
        attachments.push({ path: file.path, sha256, recordedSha256: file.sha256 ?? sha256, label: file.label, format: file.format })
      } catch {
        throw fail('validation', `A motion attachment is missing: ${file.path}. The edits were not saved. Check the file and try again`, `动作附件缺失：${file.path}。本次修改未保存，请检查后重试`, `モーションの添付ファイルが見つかりません：${file.path}。今回の修正は保存されていません。確認してからもう一度お試しください`, 'source_changed')
      }
    }
    const motions = await deps.library.readMotionsSnapshot(session.versionId)

    const staged = await deps.library.beginVersion(source.assetId)
    let input: CommitVersionInput
    try {
      const modelName = nameInVersion(source, source.modelPath)
      const modelAbs = path.join(staged.dir, ...modelName.split('/'))
      await mkdir(path.dirname(modelAbs), { recursive: true })
      await writeFile(modelAbs, glb)
      const files: StagedFile[] = [{ role: 'model', name: modelName, label: null }]

      const copied: Array<{ from: FrozenFile; toPath: string }> = []
      for (const attachment of attachments) {
        const name = nameInVersion(source, attachment.path)
        if (name === MOTIONS_FILE_NAME || name.toLowerCase() === modelName.toLowerCase()) continue
        const to = path.join(staged.dir, ...name.split('/'))
        await mkdir(path.dirname(to), { recursive: true })
        await copyFile(deps.library.abs(attachment.path), to)
        if ((await hashFile(to)).sha256 !== attachment.sha256) throw fail('validation', `The motion attachment ${name} changed while it was copied. The edits were not saved. Try again`, `动作附件 ${name} 在复制时发生变化，本次修改未保存，请重试`, `モーションの添付ファイル ${name} がコピー中に変更されました。今回の修正は保存されていません。もう一度お試しください`, 'source_changed')
        files.push({ role: 'animation', name, label: attachment.label })
        copied.push({ from: attachment, toPath: `${versionDir(staged.assetId, staged.versionId)}/${name}` })
      }
      if (motions.file !== null) {
        await writeFile(path.join(staged.dir, MOTIONS_FILE_NAME), Buffer.from(JSON.stringify(remapOrigins(motions.file, copied), null, 2), 'utf8'))
        files.push({ role: 'motion', name: MOTIONS_FILE_NAME, label: null })
      }

      let pipeline: PipelineManifest | null = null
      if (source.pipeline !== null && source.pipeline !== undefined) {
        pipeline = { ...source.pipeline, assetId: staged.assetId, versionId: staged.versionId, createdAt: new Date(deps.clock.now()).toISOString() }
        await writeFile(path.join(staged.dir, VERSION_FILES.pipelineManifest), Buffer.from(JSON.stringify(pipeline, null, 2), 'utf8'))
        files.push({ role: 'manifest', name: VERSION_FILES.pipelineManifest, label: null })
      }

      let quality = null
      try {
        quality = await deps.mesh.inspect({ path: modelAbs, limits: null })
      } catch (thrown) {
        log.warn('could not inspect the repainted model', thrown)
      }

      const basis = source.recipe.kind === 'postprocess' ? source.recipe : source.recipe.kind === 'texture_edit' ? (source.recipe.basis ?? null) : null
      const flags: AssetFlags = { ...source.flags }
      const asset = deps.library.getAsset(source.assetId)
      input = {
        staged,
        asset: null,
        parentId: source.id,
        op: 'texture_edit',
        jobId: null,
        provenance: null,
        recipe: {
          kind: 'texture_edit',
          sourceVersionId: source.id,
          images: recipeImages,
          sessionId: session.id,
          revision: request.revision,
          basis
        },
        prompt: source.prompt,
        inputImageIds: source.inputImageIds,
        preset: source.preset ?? null,
        files,
        kind: source.kind,
        flags,
        stats: quality?.stats ?? source.stats ?? null,
        quality: quality ?? null,
        pipeline,
        rigSkipped: source.rigSkipped ?? null,
        makeCurrent: asset !== null && asset.currentVersionId === session.currentAtOpen,
        currentVersionAtCommit: session.currentAtOpen,
        // compared with the library's records, the files on disk can differ from them (restored backup)
        sourceFilesAtCommit: {
          versionId: source.id,
          files: [
            { path: source.modelPath, role: 'model', sha256: source.files.find((file) => file.path === source.modelPath)?.sha256 ?? session.modelSha256 },
            ...attachments.map((file) => ({ path: file.path, role: 'animation' as const, sha256: file.recordedSha256 })),
            ...(motions.sha256 === null ? [] : [{ path: `${versionDir(source.assetId, source.id)}/${MOTIONS_FILE_NAME}`, role: 'motion' as const, sha256: motions.recordedSha256 ?? motions.sha256 }])
          ]
        }
      }
    } catch (thrown) {
      await deps.library.abortVersion(staged).catch((e: unknown) => log.warn('could not remove a staging directory', e))
      throw thrown
    }

    let version: AssetVersion
    try {
      version = await deps.library.commitVersion(input)
    } catch (thrown) {
      await deps.library.abortVersion(staged).catch((e: unknown) => log.warn('could not remove a staging directory', e))
      throw thrown
    }
    try {
      const acceptance = deps.preflight.acceptance({ version, quality: version.quality, preset: version.preset?.resolved ?? null, gates: ['A', 'B'] })
      await deps.library.setAnalysis(version.id, { acceptance })
    } catch (thrown) {
      log.warn('acceptance grading of the repainted version failed', thrown)
    }
    const madeCurrent = deps.library.getAsset(source.assetId)?.currentVersionId === version.id
    if (madeCurrent) session.currentAtOpen = version.id
    return { version: deps.library.getVersion(version.id) ?? version, madeCurrent, bytesBefore: original.byteLength, bytesAfter: glb.byteLength }
  }

  return {
    async open(versionId) {
      const version = sourceOf(versionId)
      if (version.modelFormat !== 'glb') {
        throw fail(
          'unsupported',
          version.modelFormat === 'fbx' ? 'Only GLB models can be color-fixed. For a rigged FBX, press “Complete base motions (local)” in the motion studio to create a GLB version. Convert any other FBX to GLB in your 3D software, then import it again.' : `Only GLB models can be color-fixed (this version is ${version.modelFormat.toUpperCase()}). Convert it to GLB in your 3D software, then import it again.`,
          version.modelFormat === 'fbx' ? '仅 GLB 模型支持修色。已绑骨的 FBX 可在动作设计台点击「补全基础动作（本地）」生成 GLB 版本；其他 FBX 请在建模软件中转换为 GLB 后重新导入。' : `仅 GLB 模型支持修色（此版本为 ${version.modelFormat.toUpperCase()}）。请在建模软件中转换为 GLB 后重新导入。`,
          version.modelFormat === 'fbx' ? '色の修正は GLB モデルのみ対応しています。リギング済みの FBX は、モーションスタジオの「基本モーションを補完（ローカル）」で GLB バージョンを作成できます。それ以外の FBX は、3D 制作ツールで GLB に変換してから、もう一度インポートしてください。' : `色の修正は GLB モデルのみ対応しています（このバージョンは ${version.modelFormat.toUpperCase()} です）。3D 制作ツールで GLB に変換してから、もう一度インポートしてください。`,
          'format'
        )
      }
      const bytes = new Uint8Array(await readFile(deps.library.abs(version.modelPath)))
      const parsed = parse(bytes)
      const images: TextureEditImage[] = []
      const materials = (parsed.json.materials ?? []) as Array<{ name?: string }>
      for (const info of listGlbImages(parsed)) {
        const base = info.uses.filter((use) => use.slot === 'baseColor')
        if (base.length === 0) continue // no base colour picture
        let block: TextureEditBlock = imageEditBlock(parsed, info)
        let width = 0
        let height = 0
        if (info.embedded) {
          const picture = await pictureBlock(glbImageBytes(parsed, info.index))
          width = picture.width
          height = picture.height
          if (block === null) block = picture.block
        }
        images.push({
          index: info.index,
          name: info.name,
          width,
          height,
          block,
          materials: [...new Set(base.map((use) => use.material))].map((m) => ({ index: m, name: typeof materials[m]?.name === 'string' ? (materials[m]!.name as string) : null }))
        })
      }
      const session: Session = {
        id: randomUUID(),
        versionId,
        modelSha256: sha256Hex(bytes),
        currentAtOpen: deps.library.getAsset(version.assetId)?.currentVersionId ?? null,
        images: new Map(images.map((image) => [image.index, image])),
        queue: Promise.resolve()
      }
      sessions.set(session.id, session)
      if (sessions.size > 8) sessions.delete(sessions.keys().next().value as string)
      return { sessionId: session.id, images }
    },

    async pixels(sessionId, imageIndex) {
      const session = sessionOf(sessionId)
      const info = session.images.get(imageIndex)
      if (info === undefined || info.block !== null) throw fail('validation', `Texture ${imageIndex} cannot be edited`, '此贴图不支持修色', 'このテクスチャは色を修正できません', 'not_editable')
      const { bytes } = await readSource(session)
      const decoded = await decode(glbImageBytes(parse(bytes), imageIndex))
      return { width: decoded.width, height: decoded.height, rgba: decoded.data }
    },

    save(request) {
      const session = sessionOf(request.sessionId)
      const run = session.queue.then(
        () => save(request),
        () => save(request)
      )
      session.queue = run.catch(() => undefined)
      return run
    },

    close(sessionId) {
      sessions.delete(sessionId)
    }
  }
}
