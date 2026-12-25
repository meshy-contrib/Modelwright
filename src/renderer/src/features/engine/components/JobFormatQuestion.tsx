// Answers a deliver job stopped at `format_choice`, or abandons it.

import { useEffect, useState } from 'react'
import type { VersionId } from '@shared/common'
import type { AskDecision, DeliveryOptions, FormatChoice, UnityProject } from '@shared/domain/engine'
import type { Job } from '@shared/domain/job'
import { ConfirmDialog } from '@/features/common'
import { useAsync } from '@/hooks'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { useEngineStore, useJobsStore } from '@/stores'
import { Button } from '@/ui'
import { rememberedFormat } from '../model'
import { FormatQuestion, initialChoice } from './FormatQuestion'

export interface JobFormatQuestionProps {
  job: Job
  decision: AskDecision
  project: UnityProject | null
  connected: boolean
  versionId: VersionId | null
  options: DeliveryOptions
  onAnswered?: (choice: FormatChoice) => void
}

export function JobFormatQuestion({ job, decision, project, connected, versionId, options, onAnswered }: JobFormatQuestionProps) {
  const { t } = useTranslation('engine')
  const [choice, setChoice] = useState<FormatChoice | null>(() => initialChoice(decision))
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState<'answer' | 'abandon' | null>(null)
  const [confirmAbandon, setConfirmAbandon] = useState(false)

  // the same job can ask again with other options (glTFast install failed)
  const signature = `${decision.options.join(',')}|${decision.recommended}`
  useEffect(() => {
    setChoice(initialChoice(decision))
    setRemember(false)
  }, [signature])

  const projectPath = project?.path ?? null
  const price = useAsync(
    async () => {
      if (versionId === null || projectPath === null) return null
      const plan = await invoke('engine:planDelivery', { versionId, projectPath, options })
      return { credits: plan.cloudConvertCredits, provider: plan.cloudConvertProvider ?? null }
    },
    [versionId, projectPath, JSON.stringify(options)],
    { enabled: decision.options.includes('cloud-fbx') }
  )

  const answer = (): void => {
    if (choice === null || busy !== null) return
    setBusy('answer')
    const format = rememberedFormat(choice)
    if (remember && format !== null && project !== null) {
      invoke('engine:setProjectPrefs', { path: project.path, prefs: { format } }).then(
        (updated) => useEngineStore.getState().applyProject(updated),
        (thrown: unknown) => presentError(thrown, { title: t('question.rememberFailed') })
      )
    }
    useJobsStore
      .getState()
      .resolve(job.id, { type: 'format_choice', choice })
      .then(
        () => onAnswered?.(choice),
        (thrown: unknown) => presentError(thrown, { title: t('question.answerFailed'), id: `answer-${job.id}` })
      )
      .finally(() => setBusy(null))
  }

  const abandon = async (): Promise<void> => {
    setBusy('abandon')
    try {
      await useJobsStore.getState().abandon(job.id)
    } catch (thrown) {
      presentError(thrown, { title: t('question.abandonFailed'), id: `abandon-${job.id}` })
      throw thrown
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <FormatQuestion
        decision={decision}
        value={choice}
        onValueChange={setChoice}
        project={project}
        connected={connected}
        convertCredits={price.data?.credits ?? null}
        convertProvider={price.data?.provider ?? null}
        remember={remember}
        onRememberChange={setRemember}
        disabled={busy !== null}
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" aria-disabled={busy !== null || undefined} onClick={() => setConfirmAbandon(true)}>
          {t('question.abandon')}
        </Button>
        <Button size="sm" variant="primary" loading={busy === 'answer'} aria-disabled={choice === null || busy === 'abandon' || undefined} onClick={answer}>
          {t('question.continue')}
        </Button>
      </div>
      {confirmAbandon && (
        <ConfirmDialog
          open
          tone="danger"
          title={t('question.abandonTitle')}
          description={t('question.abandonBody')}
          confirmLabel={t('question.abandon')}
          cancelLabel={t('question.abandonKeep')}
          onOpenChange={(open) => !open && setConfirmAbandon(false)}
          onConfirm={abandon}
        />
      )}
    </div>
  )
}
