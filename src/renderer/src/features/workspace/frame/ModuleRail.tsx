import { useState } from 'react'
import type { ReactNode } from 'react'
import { Bone, Boxes, Brush, ChevronDown, ChevronUp, Crosshair, Footprints, Gamepad2, Hexagon, Puzzle, Settings2, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { WORKSPACE_MODULES } from '@/lib/paths'
import type { WorkspaceModule } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { setAdvanced, useAdvanced } from '@/stores'
import { Tooltip, cn } from '@/ui'

const ICONS: Record<WorkspaceModule, ReactNode> = {
  generate: <Sparkles aria-hidden />,
  parts: <Puzzle aria-hidden />,
  assemble: <Boxes aria-hidden />,
  texture: <Brush aria-hidden />,
  remesh: <Hexagon aria-hidden />,
  rig: <Bone aria-hidden />,
  motion: <Footprints aria-hidden />,
  postprocess: <SlidersHorizontal aria-hidden />,
  playground: <Gamepad2 aria-hidden />,
  range: <Crosshair aria-hidden />
}

/** Modules of the simple view; the rest is under 更多. */
const MAIN_MODULES: readonly WorkspaceModule[] = ['generate', 'texture', 'rig', 'playground']

const ITEM =
  'group/module relative flex w-[48px] cursor-default flex-col items-center justify-center gap-0.5 rounded-md text-subtle select-none transition-[background-color,color] duration-150 ease-out hover:bg-hover hover:text-fg [&_svg]:shrink-0'

export interface ModuleRailProps {
  module: WorkspaceModule
  onSelect: (module: WorkspaceModule) => void
}

export function ModuleRail({ module, onSelect }: ModuleRailProps) {
  const { t } = useTranslation('workspace')
  const advanced = useAdvanced()
  const [more, setMore] = useState(false)
  const all = advanced || more
  const listed = WORKSPACE_MODULES.filter((id) => all || MAIN_MODULES.includes(id) || id === module)
  return (
    <nav
      aria-label={t('modules.label')}
      className="flex h-full w-[54px] shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto border-r border-line bg-raised py-2 [scrollbar-width:none]"
    >
      {listed.map((id) => {
        const active = id === module
        const tip = (
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold">{t(`modules.${id}.name`)}</span>
            <span className="opacity-80">{t(`modules.${id}.hint`)}</span>
          </span>
        )
        return (
          <Tooltip key={id} content={tip} side="right" sideOffset={8}>
            <button
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelect(id)}
              className={cn(ITEM, 'h-[52px] shrink-0 aria-[current=page]:bg-accent/16 aria-[current=page]:text-accent-text [&_svg]:size-[18px]')}
            >
              {/* active marker */}
              <span
                aria-hidden
                className={cn('absolute top-2.5 bottom-2.5 -left-1 w-0.5 rounded-full bg-accent transition-opacity duration-150', active ? 'opacity-100' : 'opacity-0')}
              />
              {ICONS[id]}
              {/* line height with room for descenders, `truncate` clips them */}
              <span className="max-w-full truncate text-xs leading-4">{t(`modules.${id}.rail`)}</span>
            </button>
          </Tooltip>
        )
      })}
      {!advanced && (
        <Tooltip content={t(more ? 'modules.lessHint' : 'modules.moreHint')} side="right" sideOffset={8}>
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={cn(ITEM, 'h-10 shrink-0 [&_svg]:size-4')}>
            {more ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
            <span className="max-w-full truncate text-xs leading-4">{t(more ? 'modules.less' : 'modules.more')}</span>
          </button>
        </Tooltip>
      )}
      <span className="min-h-2 flex-1" />
      <Tooltip
        content={
          <span className="flex flex-col gap-0.5">
            <span className="font-semibold">{t(advanced ? 'modules.advancedOn' : 'modules.advancedOff')}</span>
            <span className="opacity-80">{t(advanced ? 'modules.advancedOnHint' : 'modules.advancedOffHint')}</span>
          </span>
        }
        side="right"
        sideOffset={8}
      >
        <button
          type="button"
          role="switch"
          aria-checked={advanced}
          onClick={() => void setAdvanced(!advanced).catch((thrown: unknown) => presentError(thrown))}
          className={cn(ITEM, 'h-[46px] shrink-0 aria-checked:bg-accent/16 aria-checked:text-accent-text [&_svg]:size-4')}
        >
          <Settings2 aria-hidden />
          <span className="max-w-full truncate text-xs leading-4">{t('modules.advanced')}</span>
        </button>
      </Tooltip>
    </nav>
  )
}
