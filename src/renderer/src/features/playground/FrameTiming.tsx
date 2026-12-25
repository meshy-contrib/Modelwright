// Frame timing since the last restart: p95 / p99, mean FPS, longest frame, frames over 50 / 100 ms. Pauses excluded.

import { useFormat, useTranslation } from '@/i18n'
import type { FrameTiming } from './frameStats'

export function FrameTimingLine({ timing, onRestart }: { timing: FrameTiming; onRestart: () => void }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  return (
    <div className="flex flex-col gap-0.5 text-xs text-muted tabular-nums">
      {timing.frames === 0 ? (
        <span>{t('playground.panel.timing.none')}</span>
      ) : (
        <>
          <span>{t('playground.panel.timing.tail', { p95: f.number(timing.p95, 1), p99: f.number(timing.p99, 1), max: f.number(timing.max, 0) })}</span>
          <span>{t('playground.panel.timing.long', { over50: timing.over50, over100: timing.over100 })}</span>
          <span>{t('playground.panel.timing.run', { seconds: f.number(timing.seconds, 1), frames: f.number(timing.frames), fps: f.number(timing.fps, 1) })}</span>
        </>
      )}
      <button type="button" className="mt-0.5 cursor-default self-start rounded-xs text-subtle underline decoration-line-strong underline-offset-2 hover:text-fg" onClick={onRestart}>
        {t('playground.panel.timing.restart')}
      </button>
    </div>
  )
}
