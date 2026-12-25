// 导出带动作的 GLB: the version's own clips plus the saved motions (one clip per name, designed first) in one file.

import * as THREE from 'three'
import type { AssetVersion } from '@shared/domain/asset'
import type { InfeasibleRecipe, UnplayableRecipe } from '@shared/motion/recipe'
import { unplayableRecipes } from '@shared/motion/recipe'
import { invoke } from '@/ipc/client'
import { userFailure } from '@/lib/errors'
import { resolveAssetUrl } from '@/lib/asset-url'
import { addRestTracks, captureRestSkeleton, disposeObjectTree, loadModel, restoreFilePose, synthesiseMotionClips } from '@/viewer'
import { exportAnimatedGlb } from '@/viewer/glbExport'
import { bakeSkirtHelperTracks } from '@/viewer/skirtUpright'

export interface AnimatedExport {
  /** null = the save dialog was closed */
  path: string | null
  clips: string[]
  bones: number
}

export function infeasibleText(t: (key: string, values?: Record<string, unknown>) => string, recipes: readonly InfeasibleRecipe[]): string {
  const names = recipes.map((recipe) => (recipe.limit === null ? t('motion.walkTag.none', { name: recipe.name, stride: recipe.stride }) : t('motion.walkTag.limit', { name: recipe.name, stride: recipe.stride, limit: recipe.limit })))
  return t('motion.exportGlb.infeasible', { names: names.join(t('motion.revision.separator')) })
}

export function unplayableText(t: (key: string, values?: Record<string, unknown>) => string, recipes: readonly UnplayableRecipe[]): string {
  return t('motion.exportGlb.unplayable', { names: recipes.map((recipe) => recipe.name).join(t('motion.revision.separator')) })
}

/** `own` reads the textures, null = a throw-away renderer. */
export async function exportAnimatedVersion(
  version: Pick<AssetVersion, 'id' | 'modelPath' | 'modelFormat'>,
  fileName: string,
  messages: { noModel: string; noClips: string; unplayable: (recipes: readonly UnplayableRecipe[]) => string; infeasible: (recipes: readonly InfeasibleRecipe[]) => string },
  own: THREE.WebGLRenderer | null
): Promise<AnimatedExport> {
  const url = resolveAssetUrl(version.modelPath)
  if (url === null) throw userFailure(messages.noModel)
  const saved = await invoke('library:motionsSnapshot', { versionId: version.id })
  const unplayable = unplayableRecipes(saved.file)
  if (unplayable.length > 0) throw userFailure(messages.unplayable(unplayable))
  const renderer = own ?? new THREE.WebGLRenderer({ canvas: document.createElement('canvas') })
  try {
    const loaded = await loadModel(url, renderer, { format: version.modelFormat })
    try {
      const rest = captureRestSkeleton(loaded.root)
      const clips: THREE.AnimationClip[] = []
      if (rest !== null && saved.file !== null) {
        const synthesised = synthesiseMotionClips(rest, saved.file)
        if (synthesised.infeasible.length > 0) throw userFailure(messages.infeasible(synthesised.infeasible))
        // designed clips carry their rest pose, the file's own pose becomes the joint defaults (restChannels.ts)
        for (const clip of synthesised.clips) addRestTracks(clip, rest)
        clips.push(...synthesised.clips)
      }
      const designed = new Set(clips.map((clip) => clip.name.toLowerCase()))
      clips.push(...loaded.animations.filter((clip) => !designed.has(clip.name.toLowerCase())))
      if (clips.length === 0) throw userFailure(messages.noClips)
      // 权重整理: the drive of the skirt helpers is written into every clip
      const baked = bakeSkirtHelperTracks(loaded.root, clips)
      restoreFilePose(loaded.root)
      const exported = await exportAnimatedGlb(loaded.root, baked)
      const result = await invoke('app:saveBytes', { name: fileName, kind: 'glb', bytes: exported.bytes })
      return { path: result.path, clips: exported.clips, bones: exported.bones }
    } finally {
      disposeObjectTree(loaded.root)
    }
  } finally {
    if (own === null) {
      renderer.dispose()
      renderer.forceContextLoss()
    }
  }
}
