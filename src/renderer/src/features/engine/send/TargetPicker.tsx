import { useState } from 'react'
import { Plus, Star } from 'lucide-react'
import type { ConnectedEditor, UnityProject } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { sameProject } from '@/stores'
import { Button, RadioCards, StatusDot } from '@/ui'
import type { RadioCardOption } from '@/ui'
import { AddProject } from '../components/AddProject'
import { ProjectPath } from '../components/ProjectPath'
import { LevelBadge } from '../components/badges'
import { editorOf, projectLevel } from '../model'

const INITIAL_VISIBLE = 6

export interface TargetPickerProps {
  /** Pinned, connected, most recently used. */
  projects: readonly UnityProject[]
  editors: readonly ConnectedEditor[]
  value: string | null
  onChange: (projectPath: string) => void
  disabled?: boolean
}

export function TargetPicker({ projects, editors, value, onChange, disabled = false }: TargetPickerProps) {
  const { t } = useTranslation('send')
  const { t: te } = useTranslation('engine')
  const [showAll, setShowAll] = useState(false)
  const [adding, setAdding] = useState(false)

  const selectedIndex = value === null ? -1 : projects.findIndex((project) => sameProject(project.path, value))
  const visible = showAll || projects.length <= INITIAL_VISIBLE ? projects : projects.slice(0, Math.max(INITIAL_VISIBLE, selectedIndex + 1))

  const options: RadioCardOption[] = visible.map((project) => {
    const editor = editorOf(project, editors)
    const level = projectLevel(project, editor)
    const version = project.editor === null ? te('project.editorUnknown') : `${te(`flavor.${project.editor.flavor}`)} ${project.editor.tuanjieVersion ?? project.editor.raw}`
    let connection: string
    if (editor !== null) connection = `${te('connection.connected')} · ${te(`connection.state.${editor.state}`)}`
    else if (project.editor !== null && !project.supported) connection = t('target.unsupported')
    else if (!project.plugin.installed) connection = t('target.noPlugin')
    else connection = t(project.openState === 'open' ? 'target.openNotConnected' : 'target.closed')
    return {
      value: project.path,
      icon: <StatusDot tone={editor !== null ? (editor.needsUpgrade ? 'warning' : 'success') : 'neutral'} pulse={editor !== null && editor.state !== 'ready'} />,
      // the kit's ellipsis does not work with inline-flex
      title: (
        <span title={project.name}>
          {project.prefs.pinned && <Star aria-label={te('project.defaultTarget')} className="mr-1 inline-block size-3 fill-current align-[-1px] text-accent-text" />}
          {project.name}
        </span>
      ),
      description: (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>
            {version} · {te(`pipeline.${project.renderPipeline}`)} · {connection}
          </span>
          <ProjectPath path={project.path} className="text-xs" />
        </span>
      ),
      badge: <LevelBadge level={level} size="sm" explain={false} />
    }
  })

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <RadioCards
        columns={visible.length === 1 ? 1 : 2}
        size="sm"
        options={options}
        clampDescription={false}
        value={selectedIndex >= 0 ? (projects[selectedIndex]?.path ?? '') : ''}
        onValueChange={onChange}
        disabled={disabled}
        aria-label={t('target.title')}
      />
      <div className="flex items-center gap-2">
        {visible.length < projects.length && (
          <Button size="sm" variant="ghost" onClick={() => setShowAll(true)}>
            {t('target.showAll', { count: projects.length - visible.length })}
          </Button>
        )}
        {!adding && (
          <Button size="sm" variant="ghost" leadingIcon={<Plus aria-hidden />} disabled={disabled} onClick={() => setAdding(true)}>
            {t('target.add')}
          </Button>
        )}
      </div>
      {adding && (
        <AddProject
          size="sm"
          autoFocus
          onAdded={(project) => {
            setAdding(false)
            setShowAll(true)
            onChange(project.path)
          }}
        />
      )}
    </div>
  )
}
