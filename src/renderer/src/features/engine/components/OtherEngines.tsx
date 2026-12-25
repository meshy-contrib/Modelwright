// 其他引擎: Unreal, Godot and Cocos (planned).

import type { ReactNode } from 'react'
import { Box, Boxes, Brush, Gamepad2 } from 'lucide-react'
import type { EngineKind } from '@shared/domain/engine'
import { ENGINES } from '@shared/domain/engine'
import { useText, useTranslation } from '@/i18n'
import { Badge } from '@/ui'

const ICON: Record<Exclude<EngineKind, 'unity'>, ReactNode> = {
  unreal: <Boxes aria-hidden />,
  godot: <Gamepad2 aria-hidden />,
  cocos: <Box aria-hidden />
}

const ORDER: ReadonlyArray<Exclude<EngineKind, 'unity'>> = ['unreal', 'godot', 'cocos']

export function OtherEngines() {
  const { t } = useTranslation('engine')
  const text = useText()
  const planned = ORDER.flatMap((kind) => {
    const engine = ENGINES.find((candidate) => candidate.kind === kind && !candidate.implemented)
    return engine === undefined ? [] : [{ id: kind as string, label: text(engine.label), icon: ICON[kind] }]
  })
  planned.push({ id: 'blender', label: 'Blender', icon: <Brush aria-hidden /> })

  return (
    <section className="flex min-w-0 flex-col rounded-lg border border-line bg-panel" aria-labelledby="engine-others-title">
      <header className="flex items-center gap-2 px-4 pt-3.5 pb-2">
        <h2 id="engine-others-title" className="text-md font-semibold text-fg">
          {t('others.title')}
        </h2>
        <span className="flex-1" />
        <Badge appearance="outline" size="sm">
          {t('common:state.comingSoon')}
        </Badge>
      </header>
      <ul className="grid grid-cols-4 gap-2 px-4 pb-3.5">
        {planned.map((engine) => (
          <li key={engine.id} className="flex min-w-0 items-center gap-2.5 rounded-md border border-line bg-raised px-2.5 py-2 opacity-80">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-hover text-subtle [&_svg]:size-4">{engine.icon}</span>
            <span className="min-w-0 truncate text-sm text-muted">{engine.label}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-line px-4 py-2.5 text-sm text-subtle">{t('others.meanwhile')}</p>
    </section>
  )
}
