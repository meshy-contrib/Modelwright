// Animation files (Mixamo etc.) for a rigged FBX version. Unity retargets them to the Humanoid avatar on import.
import { Plus } from 'lucide-react'
import type { AssetVersion } from '@shared/domain/asset'
import { useAsyncCallback } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { Button, Callout, Field } from '@/ui'
import { fileLabel } from '../../motion/importNames'
import { pickMotionFiles } from '../../motion/pickMotionFiles'
import { RemoveMotionFile } from './RemoveMotionFile'

export function ExternalClips({ version }: { version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const clips = version.files.filter((file) => file.role === 'animation' && file.format === 'fbx')
  const add = useAsyncCallback(
    async () => {
      const paths = await pickMotionFiles(['fbx'])
      if (paths.length === 0) return null
      return invoke('library:attachAnimations', { versionId: version.id, paths })
    },
    { onError: (error) => presentError(error, { title: t('animate.external.failed'), id: 'external-clips-add' }) }
  )
  const remove = useAsyncCallback(async (path: string) => invoke('library:detachFile', { versionId: version.id, path }), {
    onError: (error) => presentError(error, { title: t('animate.external.removeFailed'), id: 'external-clips-remove' })
  })
  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <Field label={t('animate.external.label')} hint={t('animate.external.hint')}>
        <div className="flex flex-col gap-2">
          {clips.map((file) => (
            <div key={file.path} className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate text-sm text-fg" title={fileLabel(file)}>
                {fileLabel(file)}
              </span>
              <span className="text-xs text-muted tabular-nums">{f.bytes(file.bytes)}</span>
              <RemoveMotionFile name={fileLabel(file)} disabled={remove.loading} onRemove={() => remove.run(file.path)} />
            </div>
          ))}
          <Button variant="secondary" size="sm" loading={add.loading} onClick={() => void add.run()}>
            <Plus aria-hidden />
            {t('animate.external.add')}
          </Button>
        </div>
      </Field>
      <Callout compact tone="info" title={t('animate.external.mixamo.title')}>
        {t('animate.external.mixamo.steps')}
      </Callout>
    </div>
  )
}
