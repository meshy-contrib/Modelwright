// Remembered projects whose folder is gone: relocate or remove from the list.

import { useState } from 'react'
import { FolderSearch, TriangleAlert } from 'lucide-react'
import type { MissingProject, UnityProject } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { sameProject, useEngineStore } from '@/stores'
import { Button, Callout } from '@/ui'

/** With `onMoved` the row only relocates, without it the project can also be removed from the list. */
export function MissingRow({ project, onMoved }: { project: MissingProject; onMoved?: (moved: UnityProject) => void }) {
  const { t } = useTranslation('engine')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [choices, setChoices] = useState<{ projects: UnityProject[]; question: string } | null>(null)

  const moveTo = async (target: UnityProject): Promise<void> => {
    setBusy(true)
    try {
      const moved = await invoke('engine:relocateProject', { from: project.path, to: target.path })
      setChoices(null)
      await useEngineStore.getState().refreshProjects(true)
      onMoved?.(moved)
    } catch (thrown) {
      presentError(thrown, { title: t('missing.relocateFailed') })
    } finally {
      setBusy(false)
    }
  }

  const relocate = async (): Promise<void> => {
    let target: UnityProject | null = null
    try {
      const picked = await invoke('app:pickFolder', { title: t('missing.pickTitle', { name: project.name }), defaultPath: null })
      if (picked.path === null) return
      setBusy(true)
      setNote(null)
      setChoices(null)
      const search = await invoke('engine:findProjects', { folder: picked.path })
      // relocate directly when the project itself or a folder inside it was picked
      const pointedAt = search.found.length === 1 && (search.insideProject !== null || sameProject(search.found[0]?.path ?? '', search.folder))
      const sameName = search.found.filter((found) => found.name.toLowerCase() === project.name.toLowerCase())
      if (pointedAt) target = search.found[0] ?? null
      else if (search.found.length === 0) setNote(search.complete ? t('missing.noneThere') : t('missing.partial'))
      else {
        const question =
          sameName.length === 1
            ? t('missing.sameOne', { name: project.name })
            : sameName.length > 1
              ? t('missing.sameSome', { count: sameName.length, name: project.name })
              : t(search.found.length === 1 ? 'missing.notSameOne' : 'missing.notSameSome', { name: project.name })
        setChoices({
          projects: [...sameName, ...search.found.filter((found) => !sameName.includes(found))],
          question: search.complete ? question : `${question} ${t('missing.partial')}`
        })
      }
    } catch (thrown) {
      presentError(thrown, { title: t('missing.relocateFailed') })
    } finally {
      setBusy(false)
    }
    if (target !== null) await moveTo(target)
  }

  const forget = async (): Promise<void> => {
    setBusy(true)
    try {
      await invoke('engine:removeProject', { path: project.path })
      await useEngineStore.getState().refreshProjects(false)
    } catch (thrown) {
      presentError(thrown, { title: t('missing.removeFailed') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Callout tone="warning" icon={<TriangleAlert aria-hidden />}>
      <div className="flex flex-col gap-2">
        <p className="font-medium text-fg">{t('missing.title', { name: project.name })}</p>
        <p className="break-all text-sm text-muted" data-selectable>
          {choices !== null && <span className="text-fg">{t('missing.oldPath')}</span>}
          {project.path}
        </p>
        {(project.pinned || project.oneClick) && <p className="text-sm text-muted">{t('missing.isDefault')}</p>}
        {note !== null && <p className="text-sm text-muted">{note}</p>}
        {choices !== null && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-fg">{choices.question}</p>
            <p className="text-sm text-muted">{t('missing.useThisHint')}</p>
            <ul className="flex flex-col gap-2">
              {choices.projects.map((candidate) => (
                <li key={candidate.path} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-fg">{candidate.name}</p>
                    <p className="break-all text-sm text-muted" data-selectable>
                      {candidate.path}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void moveTo(candidate)}>
                    {t('missing.useThis')}
                  </Button>
                </li>
              ))}
            </ul>
            <div>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setChoices(null)}>
                {t('missing.noneOfThese')}
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" leadingIcon={<FolderSearch aria-hidden />} loading={busy} onClick={() => void relocate()}>
            {t('missing.relocate')}
          </Button>
          {onMoved === undefined && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void forget()}>
              {t('missing.remove')}
            </Button>
          )}
        </div>
      </div>
    </Callout>
  )
}

export function MissingProjects() {
  const missing = useEngineStore((s) => s.missingProjects)
  if (missing.length === 0) return null
  return (
    <ul className="flex flex-col gap-2">
      {missing.map((project) => (
        <li key={project.path}>
          <MissingRow project={project} />
        </li>
      ))}
    </ul>
  )
}
