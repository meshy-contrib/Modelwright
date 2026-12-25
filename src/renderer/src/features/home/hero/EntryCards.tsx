import { ArrowRight, Box, Gem } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { DemoModelInfo } from '@shared/ipc/contract'
import { useWorkspace } from '@/features/workspace/store'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { workspacePath } from '@/lib/paths'
import { Card, cn } from '@/ui'
import { ModelVisual } from './ModelVisual'

type Intent = 'hd' | 'game'

/** Samples with a readable wireframe at card size, best first. */
const GAME_SAMPLES = ['cottage', 'wooden-crate', 'rocket', 'robot'] as const

function sampleFor(intent: Intent, models: readonly DemoModelInfo[]): DemoModelInfo | undefined {
  if (intent === 'hd') return models.find((model) => model.tier === 'highpoly')
  const lowpoly = models.filter((model) => model.tier === 'lowpoly')
  for (const slug of GAME_SAMPLES) {
    const model = lowpoly.find((row) => row.slug === slug)
    if (model !== undefined) return model
  }
  return lowpoly[0]
}

/** Wraps at full-width commas. */
function Clauses({ text }: { text: string }) {
  const parts = text.split(/(?<=，)/)
  if (parts.length < 2) return text
  return parts.map((part, index) => (
    <span key={index} className="inline-block">
      {part}
    </span>
  ))
}

function EntryCard({ intent, sample, pending }: { intent: Intent; sample: DemoModelInfo | undefined; pending: boolean }) {
  const { t } = useTranslation('home')
  const f = useFormat()
  const navigate = useNavigate()

  const open = (): void => {
    useWorkspace.getState().seedGenerate({ kind: 'intent', intent })
    void navigate(workspacePath({ module: 'generate' }))
  }

  return (
    // both cards share the grid rows and split at the same height
    <Card interactive onClick={open} className="group/entry row-span-2 grid min-w-0 grid-rows-subgrid gap-0 overflow-hidden">
      <div
        className={cn(
          '@container relative border-b border-line',
          intent === 'hd'
            ? 'bg-[radial-gradient(120%_90%_at_50%_0%,color-mix(in_srgb,var(--color-accent)_26%,transparent),transparent_70%)]'
            : 'bg-[radial-gradient(120%_90%_at_50%_0%,color-mix(in_srgb,var(--color-cyan)_18%,transparent),transparent_70%)]'
        )}
      >
        <ModelVisual
          url={pending ? undefined : (sample?.url ?? null)}
          wireframe={intent === 'game'}
          light={intent === 'hd' ? 1.25 : 1}
          fallback={intent === 'hd' ? <Gem aria-hidden strokeWidth={1.25} /> : <Box aria-hidden strokeWidth={1.25} />}
          className="absolute inset-0"
        />
        {sample !== undefined && (
          <span className="absolute top-2.5 left-2.5 rounded-xs bg-surface/70 px-1.5 py-0.5 text-xs text-muted tabular-nums backdrop-blur-sm">
            <span className="hidden @min-[336px]:inline">{t('hero.entry.sample.lead')} · </span>
            {t('hero.entry.sample.triangles', { triangles: f.number(sample.triangles) })}
          </span>
        )}
      </div>
      <div className="flex items-start gap-3 px-4 py-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="truncate text-lg font-semibold text-fg">{t(`hero.entry.${intent}.title`)}</h2>
          <p className="text-sm text-muted">
            <Clauses text={t(`hero.entry.${intent}.description`)} />
          </p>
        </div>
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center self-center rounded-full border border-line-strong text-muted transition-[background-color,border-color,color] duration-150 group-hover/entry:border-accent/60 group-hover/entry:bg-accent/16 group-hover/entry:text-accent-text"
        >
          <ArrowRight className="size-4" />
        </span>
      </div>
    </Card>
  )
}

export function EntryCards() {
  const { t } = useTranslation('home')
  const demo = useInvoke('app:demoModels', undefined)
  const models = demo.data?.models ?? []
  const pending = demo.data === undefined && demo.error === null
  return (
    // rows shared by both cards: picture, text
    <div className="grid min-w-0 grid-cols-2 grid-rows-[minmax(200px,1fr)_auto] gap-x-4" role="group" aria-label={t('hero.entry.label')}>
      <EntryCard intent="hd" sample={sampleFor('hd', models)} pending={pending} />
      <EntryCard intent="game" sample={sampleFor('game', models)} pending={pending} />
    </div>
  )
}
