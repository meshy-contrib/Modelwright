// Post-processing and delivery to Unity after a generation, for the panel and the batch dialog.

import { useNavigate } from 'react-router'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { enginePath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { useEngineStore, useUnityProjects } from '@/stores'
import { Checkbox, Field, Select, StatusDot, Switch, cn } from '@/ui'
import { TextLink, usePlanContext } from './context'
import { useDraft } from './store'

/** Hidden in short windows (minimum window 1100 × 700). */
const SHORT_WINDOW_HIDDEN = '[@media(max-height:760px)]:hidden'

function NavigateLink({ to, children }: { to: string; children: string }) {
  const navigate = useNavigate()
  return <TextLink onClick={() => void navigate(to)}>{children}</TextLink>
}

/** `roomy`: keeps the explanations in short windows. `simple`: the send-to-Unity switch alone. */
export function OneClick({ roomy = false, simple = false }: { roomy?: boolean; simple?: boolean }) {
  const { t } = useTranslation('generate')
  const plan = usePlanContext()
  const projects = useUnityProjects()
  const { oneClick, project } = plan
  const set = (patch: Partial<typeof oneClick>): void => useDraft.getState().setOneClick(patch, plan.settings.defaults.oneClick)
  const usable = projects.filter((entry) => entry.supported)
  // keep the project in use in the list even when it cannot take a delivery now
  const choices = project !== undefined && !usable.includes(project) ? [project, ...usable] : usable
  const delivering = oneClick.enabled && oneClick.deliver
  const short = roomy ? '' : SHORT_WINDOW_HIDDEN
  if (simple && choices.length === 0 && !delivering) return null
  return (
    <div className="flex flex-col gap-2">
      {!simple && (
      <Checkbox
        checked={oneClick.postprocess}
        onCheckedChange={(value) => set({ postprocess: value === true })}
        label={
          <span className="text-sm text-fg" title={t('footer.postprocessHint')}>
            {t('footer.postprocess')}
          </span>
        }
        description={<span className={cn('text-xs', short)}>{t('footer.postprocessHint')}</span>}
      />
      )}
      <Field
        layout="inline"
        label={
          <span className="text-base font-semibold text-fg" title={t('footer.oneClickHint')}>
            {t(simple ? 'simple.sendToUnity' : 'footer.oneClick')}
          </span>
        }
        hint={simple ? undefined : <span className={short}>{t('footer.oneClickHint')}</span>}
      >
        <Switch
          checked={delivering}
          onCheckedChange={(on) => {
            set(on ? { enabled: true, deliver: true } : { enabled: false })
            // finds a moved project folder
            if (on) void useEngineStore.getState().refreshProjects(true)
          }}
        />
      </Field>
      {delivering && (
        <div className="flex flex-col gap-1">
          {choices.length > 0 && (
            <Select<string>
              size="sm"
              aria-label={t('footer.project')}
              prefix={t('footer.project')}
              placeholder={t('footer.pickProject')}
              value={project?.path}
              onValueChange={(path) => set({ projectPath: path })}
              options={choices.map((entry) => ({
                value: entry.path,
                label: entry.name,
                icon: <StatusDot tone={entry.connectedEditorId !== null ? 'success' : 'neutral'} size="sm" />
              }))}
            />
          )}
          {project !== undefined ? (
            <>
              {project.connectedEditorId === null && <p className="text-xs text-subtle">{t('footer.projectOffline')}</p>}
              {oneClick.projectPath === null && !project.prefs.pinned && (
                <p className={cn('text-xs text-subtle', short)}>
                  {t('footer.projectBecauseOpen')} ·{' '}
                  <TextLink
                    onClick={() =>
                      void invoke('engine:setProjectPrefs', { path: project.path, prefs: { pinned: true } })
                        .then(() => useEngineStore.getState().refreshProjects(false))
                        .catch((thrown: unknown) => presentError(thrown, { title: t('footer.makeDefaultFailed') }))
                    }
                  >
                    {t('footer.makeDefault')}
                  </TextLink>
                </p>
              )}
            </>
          ) : plan.deliverTo !== null ? (
            // project folder from the settings that is not in the list (removed, renamed, drive missing)
            <p className="text-xs break-all text-warning">
              {t('footer.projectUnknown', { path: plan.deliverTo })}
            </p>
          ) : choices.length === 0 ? (
            <p className="text-xs text-warning">
              {t('footer.noProject')} · <NavigateLink to={enginePath()}>{t('footer.addProject')}</NavigateLink>
            </p>
          ) : (
            // several editors open or none, and nothing pinned: the result stays in the library
            <p className="text-xs text-warning">
              {t('footer.projectUnset')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
