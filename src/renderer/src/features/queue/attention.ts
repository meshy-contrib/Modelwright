import { useCallback } from 'react'
import type { JobAttention } from '@shared/domain/job'
import { pickText, useFormat, useLocale, useTranslation } from '@/i18n'
import { creditFacts, creditSummaryVariant, refusedDespiteBalance } from './model'

/** Why a job waits for the user, as "积分不足" and "此步骤需要 25 积分，当前余额 10 积分。". */
export function useAttentionSummary(): (attention: JobAttention) => { label: string; detail: string } {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const locale = useLocale()
  return useCallback(
    (attention) => {
      switch (attention.type) {
        case 'submit_indeterminate':
          return {
            label: t('attention.submit_indeterminate.label'),
            detail:
              attention.candidates.length > 0
                ? t('attention.submit_indeterminate.withCandidates', { count: attention.candidates.length })
                : t('attention.submit_indeterminate.noCandidates')
          }
        case 'task_lost':
          return { label: t('attention.task_lost.label'), detail: t('attention.task_lost.summary') }
        case 'format_choice':
          return { label: t('attention.format_choice.label'), detail: pickText(attention.decision.reason, locale) }
        case 'insufficient_credits': {
          const facts = creditFacts(attention)
          if (refusedDespiteBalance(attention)) {
            return {
              label: t('attention.insufficient_credits.refusedLabel'),
              detail: t('attention.insufficient_credits.refusedSummary', { needed: f.credits(facts.needed ?? 0), available: f.credits(facts.available ?? 0) })
            }
          }
          return {
            label: t('attention.insufficient_credits.label'),
            detail: t(`attention.insufficient_credits.summary.${creditSummaryVariant(facts)}`, {
              needed: facts.needed !== null ? f.credits(facts.needed) : '',
              available: facts.available !== null ? f.credits(facts.available) : ''
            })
          }
        }
      }
    },
    [t, f, locale]
  )
}
