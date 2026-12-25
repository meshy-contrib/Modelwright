import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { ioFailure, meshStatsFromRendererFacts, planPostprocess, slugsOnTheWay } from '@main/core/library'
import type { DomainHandlers } from '@main/services'
import { AppFailure, appError } from '@shared/common'
import type { AssetId, VersionId } from '@shared/common'
import { proposeWeightFix } from '@shared/mesh/weightFixProposal'
import { readRiggedFileFacts, readMeshNodeNames } from '@main/core/library/weightFixFiles'
import { versionNotFound } from '@main/core/library/errors'
import { hashFile } from '@main/core/library/fsx'
import { isUnsubmitted } from '@main/core/jobs/model'
import { ASSEMBLY_SCRATCH } from '@main/core/storage'
import { isJobSettled } from '@shared/domain/job'
import { confirmRelocation } from '../consent'

const UNSHOWABLE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2028\u2029\u2066-\u2069]/

/** Bridges the gap until the window has queued its import job. */
const ASSEMBLY_HANDOVER_MS = 60_000

async function guarded<T>(what: string, call: () => Promise<T> | T): Promise<T> {
  try {
    return await call()
  } catch (thrown) {
    throw ioFailure(thrown, what)
  }
}

export const libraryHandlers: DomainHandlers<'library'> = {
  'library:query': (req, { library }) => library.query(req),

  'library:get': (req, { library }) => library.getDetail(req.assetId),

  'library:versions': (req, { library }) => ({ versions: library.resolveVersions(req.versionIds) }),

  'library:postprocessPlan': (req, { library, presets, settings, jobs }) =>
    guarded('Planning the post-processing', async () => ({
      rows: await planPostprocess(
        {
          library,
          presets,
          defaultSelection: () => settings.get().defaults.preset,
          busyAssets: () => new Set(jobs.snapshot().jobs.flatMap((job) => (job.assetId !== null && job.kind !== 'deliver' && !isJobSettled(job.status) ? [job.assetId] : [])))
        },
        req
      )
    })),

  'library:facets': (_req, { library }) => library.facets(),

  'library:availableSlugs': (req, { library, jobs }) => ({
    slugs: library.availableSlugs(
      req.wishes,
      slugsOnTheWay(jobs.snapshot().jobs, (assetId) => library.getAsset(assetId) !== null)
    )
  }),

  'library:update': (req, { library }) => guarded('Updating the asset', () => library.updateAsset(req.assetId, req.patch)),

  'library:setCurrentVersion': (req, { library }) =>
    guarded('Switching the version', () => library.setCurrentVersion(req.assetId, req.versionId)),

  'library:labelVersion': (req, { library }) => guarded('Labelling the version', () => library.labelVersion(req.versionId, req.label)),

  'library:deleteVersion': (req, { library }) => guarded('Deleting the version', () => library.deleteVersion(req.versionId)),

  'library:delete': (req, { library, jobs }) =>
    guarded('Deleting assets', async () => {
      const plans = await Promise.all(req.assetIds.map((assetId) => library.readPartsPlan(assetId)))
      await library.deleteAssets(req.assetIds, req.permanent)
      // 拆件建模: cancel the part models of a deleted character that are still waiting in the queue
      for (const plan of plans) {
        for (const { model } of plan?.parts ?? []) {
          if (model.status !== 'generating') continue
          const job = jobs.snapshot().jobs.find((entry) => entry.id === model.jobId)
          if (job !== undefined && (job.status === 'queued' || job.status === 'running') && isUnsubmitted(job)) await jobs.stopJob(job.id)
        }
      }
    }),

  'library:deleteFromTrash': (req, { library }) => guarded('Deleting assets', () => library.deleteFromTrash(req.entries)),

  'library:restore': (req, { library }) => guarded('Restoring assets', () => library.restoreAssets(req.assetIds)),

  'library:folders': (_req, { library }) => library.listFolders(),
  'library:createFolder': (req, { library }) => guarded('Creating the folder', () => library.createFolder(req)),
  'library:updateFolder': (req, { library }) => guarded('Updating the folder', () => library.updateFolder(req.folderId, req.patch)),
  'library:deleteFolder': (req, { library }) => guarded('Deleting the folder', () => library.deleteFolder(req.folderId)),
  'library:moveToFolder': (req, { library }) => guarded('Filing assets', () => library.moveToFolder(req.assetIds, req.folderId)),
  'library:reorderFolders': (req, { library }) => guarded('Ordering folders', () => library.reorderFolders(req.folderIds)),

  'library:export': (req, { library }) => guarded('Exporting', () => library.export(req)),

  // external clips (e.g. from Mixamo): FBX, or GLB / glTF with clips, named after the file
  'library:attachAnimations': (req, { library }) =>
    guarded('Attaching animation files', () => {
      const inputs = req.paths.map((p) => {
        const base = p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1)
        const match = /\.(fbx|glb|gltf)$/i.exec(base)
        if (match === null) {
          throw new AppFailure(appError('invalid_input', `The motion file must be FBX, GLB or glTF (from Mixamo, choose FBX for Unity): ${base}`, { messageZh: `动作文件必须是 FBX、GLB 或 glTF（从 Mixamo 下载时请选择 FBX for Unity）：${base}`, messageJa: `モーションファイルは FBX、GLB、glTF のいずれかにしてください（Mixamo からダウンロードする場合は FBX for Unity を選択）：${base}` }))
        }
        return { sourcePath: p, role: 'animation' as const, label: base.slice(0, -match[0].length).slice(0, 60) }
      })
      return library.attachFiles(req.versionId, inputs)
    }),

  'library:detachFile': (req, { library }) => guarded('Removing an attached file', () => library.detachFile(req.versionId, req.path)),

  'library:neuronAnalyze': (req, { library, mesh }) =>
    guarded('Analysing the parts', async () => {
      const version = library.getVersion(req.versionId)
      if (!version) {
        throw versionNotFound()
      }
      if (version.modelFormat !== 'glb') {
        throw new AppFailure(appError('unsupported', 'A neuron rig needs a GLB version. Convert FBX / OBJ versions to GLB in your 3D software, then import them again.', { messageZh: '仅 GLB 版本支持神经元绑定。FBX / OBJ 版本请在建模软件中转换为 GLB 后重新导入。', messageJa: 'ニューロンリグに対応しているのは GLB バージョンだけです。FBX / OBJ のバージョンは、3D 制作ツールで GLB に変換してから、もう一度インポートしてください。' }))
      }
      return mesh.neuronAnalyze({ path: library.abs(version.modelPath), resolution: req.resolution })
    }),

  // 动作设计台: designed motions, a JSON file next to the model
  'library:motions': (req, { library }) => guarded('Reading the motions', () => library.readMotions(req.versionId)),
  'library:motionsSnapshot': (req, { library }) => guarded('Reading the motions', () => library.readMotionsSnapshot(req.versionId)),
  'library:textureEditOpen': (req, { textureEdit }) => guarded('Opening the colour fix', () => textureEdit.open(req.versionId)),

  'library:textureEditPixels': (req, { textureEdit }) => guarded('Reading the picture', () => textureEdit.pixels(req.sessionId, req.imageIndex)),

  'library:textureEditSave': (req, { textureEdit }) => guarded('Saving the colour fix', () => textureEdit.save(req)),

  'library:textureEditClose': (req, { textureEdit }) => textureEdit.close(req.sessionId),

  'library:setMotions': (req, { library }) =>
    guarded('Saving the motions', () => library.setMotions(req.versionId, req.file, { ...(req.expectedSha256 !== undefined ? { expectedSha256: req.expectedSha256 } : {}), ...(req.backup !== undefined ? { backup: req.backup } : {}) })),

  // 拆件建模: geometry report of a part version
  'library:partGeometry': (req, { library, mesh }) =>
    guarded('Measuring the part', async () => {
      const version = library.getVersion(req.versionId)
      if (!version) {
        throw versionNotFound()
      }
      if (version.modelFormat !== 'glb') {
        throw new AppFailure(appError('unsupported', 'Only GLB models can be checked as parts', { messageZh: '仅 GLB 模型支持部件几何检查', messageJa: 'パーツの形状チェックは GLB モデルのみ対応しています' }))
      }
      return mesh.partGeometry({ path: library.abs(version.modelPath) })
    }),

  // 拆件建模: fits the parts onto the base version and writes one GLB into the scratch folder
  'library:assembleParts': (req, { library, mesh, paths, storage }) =>
    guarded('Assembling the parts', async () => {
      const glbOf = (versionId: VersionId, what: string): { file: string; recorded: string | null } => {
        const version = library.getVersion(versionId)
        if (!version) throw versionNotFound()
        if (version.modelFormat !== 'glb') throw new AppFailure(appError('unsupported', `${what} must be a GLB model`, { messageZh: '用于组装的模型必须是 GLB 格式', messageJa: '組み立てに使うモデルは GLB 形式にしてください' }))
        const recorded = version.files.find((entry) => entry.role === 'model')?.sha256 ?? null
        return { file: library.abs(version.modelPath), recorded: recorded === null ? null : recorded.toLowerCase() }
      }
      const tampered = (who: string, whoZh: string, whoJa: string, details: Record<string, string>): AppFailure =>
        new AppFailure(appError('validation', `The model file of ${who} was changed after it was saved, so it cannot be used for assembly`, { messageZh: `${whoZh}的模型文件已被修改，无法用于组装。`, messageJa: `${whoJa}のモデルファイルが保存後に変更されているため、組み立てに使えません。`, details }))
      const baseSource = glbOf(req.baseVersionId, 'The base')
      const basePath = baseSource.file
      const baseSha256 = (await hashFile(basePath)).sha256
      if (baseSource.recorded !== null && baseSource.recorded !== baseSha256) throw tampered('the whole-body base', '整身底座', '全身ベース', { part: 'base', recorded: baseSource.recorded, actual: baseSha256 })
      if (req.expectBaseSha256 != null && req.expectBaseSha256 !== baseSha256) {
        throw new AppFailure(appError('validation', 'The whole-body base has changed since the layout was confirmed, so it cannot be reassembled with the same layout', { messageZh: '整身底座在确认摆放后已更改，无法按原摆放重新组装。', messageJa: '配置を確定した後に全身ベースが変更されたため、同じ配置では組み立て直せません。', details: { part: 'base', expected: req.expectBaseSha256, actual: baseSha256 } }))
      }
      const parts = await Promise.all(
        req.parts.map(async (part) => {
          const source = glbOf(part.versionId, `Part ${part.partId}`)
          const file = source.file
          const sha256 = (await hashFile(file)).sha256
          if (source.recorded !== null && source.recorded !== sha256) throw tampered(`part ${part.partId}`, `「${part.partId}」`, `「${part.partId}」`, { part: part.partId, recorded: source.recorded, actual: sha256 })
          if (part.expectSha256 != null && part.expectSha256 !== sha256) {
            throw new AppFailure(appError('validation', `Part ${part.partId} has changed since the layout was confirmed, so it cannot be reassembled with the same layout. Check it again as a replaced part`, { messageZh: `「${part.partId}」在确认摆放后已更改，无法按原摆放重新组装。请将其作为更换过的部件重新检查。`, messageJa: `配置を確定した後に「${part.partId}」が変更されたため、同じ配置では組み立て直せません。交換したパーツとしてもう一度チェックしてください。`, details: { part: part.partId, expected: part.expectSha256, actual: sha256 } }))
          }
          return { id: part.partId, path: file, nominal: part.nominal, nests: part.nests, wraps: part.wraps, method: part.method, opening: part.opening, manual: part.manual, slot: part.slot ?? null, versionId: part.versionId, sha256 }
        })
      )
      const dir = path.join(paths.temp, ASSEMBLY_SCRATCH)
      const outputPath = path.join(dir, `${req.baseVersionId}-${Date.now()}.glb`)
      const release = await storage.holdScratch(outputPath)
      let handedOver = false
      try {
        await mkdir(dir, { recursive: true })
        const result = await mesh.assemble({ basePath, baseVersionId: req.baseVersionId, baseSha256, parts, outputPath })
        handedOver = true
        return { filePath: outputPath, result: { ...result, sources: parts.map((part) => ({ id: part.id, versionId: part.versionId, sha256: part.sha256 })), baseSha256 } }
      } finally {
        if (handedOver) setTimeout(release, ASSEMBLY_HANDOVER_MS).unref()
        else release()
      }
    }),

  // 权重整理: parts behind the mesh nodes and the proposed fix (shared/mesh/weightFixProposal.ts)
  'library:weightFixProposal': (req, { library }) =>
    guarded('Reading the parts behind the rigged model', async () => {
      const version = library.getVersion(req.versionId)
      if (!version) throw versionNotFound()
      if (version.modelFormat !== 'glb' || !version.flags.rigged) return null
      const partOf = library.getAsset(version.assetId)?.tags.find((tag) => tag.startsWith('part-of:'))?.slice('part-of:'.length)
      if (partOf === undefined) return null
      const plan = await library.readPartsPlan(partOf as AssetId)
      if (plan === null) return null
      const facts = await readRiggedFileFacts(library.abs(version.modelPath))
      const partNodesByVersion: Record<string, string[]> = {}
      for (const entry of plan.parts) {
        const partVersionId = plan.layout?.parts[entry.spec.id]?.versionId ?? entry.model.versionId ?? null
        if (partVersionId === null || partVersionId in partNodesByVersion) continue
        const partVersion = library.getVersion(partVersionId)
        if (partVersion === null || partVersion.modelFormat !== 'glb') continue
        try {
          partNodesByVersion[partVersionId] = await readMeshNodeNames(library.abs(partVersion.modelPath))
        } catch {
          partNodesByVersion[partVersionId] = []
        }
      }
      return proposeWeightFix({ version, plan, riggedNodes: facts.meshNodes, partNodesByVersion, skeleton: facts.skeleton })
    }),

  'library:partsPlan': (req, { library }) => guarded('Reading the parts plan', () => library.readPartsPlan(req.assetId)),
  'library:setPartsPlan': (req, { library }) => guarded('Saving the parts plan', () => library.setPartsPlan(req.plan)),
  'library:deletePartsPlan': (req, { library }) => guarded('Deleting the parts plan', () => library.deletePartsPlan(req.assetId)),


  'library:setThumbnail': (req, { library, preflight, log }) =>
    guarded('Storing the thumbnail', async () => {
      const version = library.getVersion(req.versionId)
      if (!version) {
        throw versionNotFound()
      }
      // Statistics first, `awaitThumbnail` callers expect them. A picture that arrives without facts is still stored.
      if (req.facts !== null && version.stats === null) {
        const model = version.files.find((file) => file.role === 'model')
        await library.setAnalysis(version.id, {
          stats: meshStatsFromRendererFacts(req.facts, model?.bytes ?? 0),
          ...(req.facts.textures === undefined ? {} : { texturesSeen: req.facts.textures })
        })
        // FBX / OBJ versions get their statistics at the first render: grade the acceptance again
        try {
          await preflight.acceptanceFor(version.id, null)
        } catch (error) {
          log.warn('could not regrade the version after its statistics arrived', { versionId: version.id, error: String(error) })
        }
      }
      await library.setThumbnail(req.versionId, req.thumbnail, req.turntable)
    }),

  'library:thumbnailFailed': (req, { library }) =>
    guarded('Recording the thumbnail failure', () => library.thumbnailFailed(req.versionId, req.message)),

  'library:requestThumbnails': (req, { library }) => ({ requested: library.requestThumbnails(req.versionIds) }),

  'library:relocate': (req, { library, settings }, ctx) =>
    guarded('Moving the asset library', async () => {
      // changes which folder is served to the page, needs a native confirmation
      if (UNSHOWABLE.test(req.path)) {
        throw new AppFailure(appError('validation', 'The library location contains characters that cannot be displayed', { messageZh: '资产库位置包含无法显示的字符', messageJa: 'アセットライブラリの場所に、表示できない文字が含まれています', retryable: false }))
      }
      const target = path.resolve(req.path)
      if (!(await confirmRelocation({ path: target, mode: req.mode, senderId: ctx.senderId }))) {
        throw new AppFailure(
          appError('cancelled', 'Not confirmed, so the library location was not changed', {
            messageZh: '未确认，资产库位置未更改',
            messageJa: '確認されなかったため、アセットライブラリの場所は変更していません',
            retryable: false,
            details: { reason: 'not_confirmed' }
          })
        )
      }
      await library.relocate(target, req.mode)
      return settings.get()
    }),

  'library:location': (_req, { library }) => guarded('Comparing the library places', () => library.locationQuestion()),

  'library:keepLocation': (_req, { settings }) => guarded('Keeping the library location', () => settings.keepLibraryLocation())
}
