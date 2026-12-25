// Title of a run: "后处理 · 20 个资产 · 移动端·低端机", "发送到 Unity · 20 个资产 · VillageDefense".

import type { BatchKind } from '@shared/domain/job'
import { useFormat, useText, useTranslation } from '@/i18n'
import { findProject, usePresetTables, useUnityProjects } from '@/stores'
import { projectFolderName } from './model'
import type { RunSubject } from './model'

export type RunKind = Exclude<BatchKind, 'generate'>

export function useRunTitle(): (kind: RunKind, total: number, subject: RunSubject) => string {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const text = useText()
  const tables = usePresetTables()
  const projects = useUnityProjects()
  return (kind, total, subject) => {
    const parts = [t(`run.what.${kind}`), t('run.assets', { count: total, formatted: f.number(total) })]
    if (kind === 'postprocess' && subject.platform !== null) {
      const platform = tables?.platforms.find((profile) => profile.id === subject.platform)
      if (platform !== undefined) parts.push(text(platform))
    }
    if (kind === 'deliver' && subject.projectPath !== null) parts.push(findProject(projects, subject.projectPath)?.name ?? projectFolderName(subject.projectPath))
    return parts.join(' · ')
  }
}
