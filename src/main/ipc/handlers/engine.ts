import type { DomainHandlers } from '@main/services'
import { AppFailure, appError } from '@shared/common'
import type { UnityProject } from '@shared/domain/engine'
import type { UnityService } from '@main/core/unity/types'

async function inspectAfter(unity: UnityService, projectPath: string): Promise<UnityProject> {
  const project = await unity.inspectProject(projectPath)
  if (project === null) {
    throw new AppFailure(
      appError('not_found', `The Unity project was not found: ${projectPath}`, { messageZh: `找不到该 Unity 项目：${projectPath}`, messageJa: `Unity プロジェクトが見つかりません：${projectPath}` })
    )
  }
  return project
}

export const engineHandlers: DomainHandlers<'engine'> = {
  'engine:state': (_req, { bridge }) => ({ bridge: bridge.status(), editors: bridge.editors() }),

  'engine:projects': async (req, { unity }) => {
    const projects = await unity.listProjects(req.refresh)
    return { projects, missing: unity.missingProjects() }
  },

  'engine:addProject': (req, { unity }) => unity.addProject(req.path),
  'engine:findProjects': (req, { unity }) => unity.findProjects(req.folder),
  'engine:relocateProject': async (req, { unity, jobs }) => {
    const project = await unity.relocateProject(req.from, req.to)
    jobs.moveProject(req.from, project.path)
    return project
  },
  'engine:connectProject': (req, { unity }) => unity.connectProject(req.path, req.purpose),
  'engine:connectState': async (req, { unity }) => unity.connectState(req.path),
  'engine:cancelConnect': async (req, { unity }) => unity.cancelConnect(req.path),
  'engine:openHub': (_req, { unity }) => unity.openHub(),

  'engine:removeProject': (req, { unity }) => unity.removeProject(req.path),

  'engine:setProjectPrefs': (req, { unity }) => unity.setProjectPrefs(req.path, req.prefs),

  'engine:installPlugin': async (req, { unity }) => {
    const result = await unity.installPlugin(req.projectPath)
    return { result, project: await inspectAfter(unity, req.projectPath) }
  },

  'engine:uninstallPlugin': async (req, { unity }) => {
    const result = await unity.uninstallPlugin(req.projectPath)
    return { result, project: await inspectAfter(unity, req.projectPath) }
  },

  'engine:pluginDependents': (req, { unity }) => unity.pluginDependents(req.projectPath),

  'engine:installGltfImporter': (req, { unity }) => unity.installGltfImporter(req.projectPath),

  'engine:planDelivery': (req, { unity }) => unity.planDelivery(req.versionId, req.projectPath, req.options, req.resendOf ?? null, req.formatChoice),

  'engine:deliveries': async (req, { unity }) => {
    await unity.listProjects(false).catch(() => undefined)
    return unity.listDeliveries({ projectPath: req.projectPath, assetId: req.assetId, offset: req.offset, limit: req.limit })
  },

  'engine:reveal': (req, { unity }) => unity.reveal(req.deliveryId),

  'engine:deliveryHome': async (req, { unity }) => {
    await unity.listProjects(false).catch(() => undefined)
    return unity.deliveryHome(req.deliveryId)
  },

  'engine:focusEditor': async (req, { unity }) => ({ focused: await unity.focusEditor(req.projectPath) }),

  // New port, token and discovery file. The plugin reads that file again on 401 / 410 and re-registers.
  'engine:restartBridge': async (_req, { bridge, restartBridge }) => {
    await restartBridge()
    const status = bridge.status()
    if (status.error !== null) throw new AppFailure(status.error)
    return status
  }
}
