import type { AssetFlags } from '@shared/domain/asset'
import { useTranslation } from '@/i18n'
import { cn } from '@/ui'

type ShownFlag = 'textured' | 'pbr' | 'rigged' | 'animated' | 'lods' | 'collider' | 'quad'

/** Most telling first. PBR implies textures. */
export function shownFlags(flags: AssetFlags): ShownFlag[] {
  const list: ShownFlag[] = []
  if (flags.pbr) list.push('pbr')
  else if (flags.textured) list.push('textured')
  if (flags.rigged) list.push('rigged')
  if (flags.animated) list.push('animated')
  if (flags.lods) list.push('lods')
  if (flags.collider) list.push('collider')
  if (flags.quad) list.push('quad')
  return list
}

const TONE: Record<ShownFlag, string> = {
  textured: 'text-muted',
  pbr: 'text-muted',
  quad: 'text-muted',
  rigged: 'text-accent-text',
  animated: 'text-accent-text',
  lods: 'text-cyan',
  collider: 'text-cyan'
}

export interface FlagBadgesProps {
  flags: AssetFlags
  variant?: 'overlay' | 'inline'
  /** Tags that do not fit are dropped from the other end. */
  align?: 'start' | 'end'
  className?: string
}

/** Tags that do not fit wrap to a clipped second line. */
export function FlagBadges({ flags, variant = 'inline', align = 'start', className }: FlagBadgesProps) {
  const { t } = useTranslation('assets')
  const list = shownFlags(flags)
  if (list.length === 0) return null
  const ordered = align === 'end' ? [...list].reverse() : list
  return (
    <span className={cn('flex h-4 min-w-0 flex-wrap content-start gap-x-1 gap-y-2 overflow-hidden', align === 'end' && 'flex-row-reverse', className)}>
      {ordered.map((flag) => (
        <span
          key={flag}
          className={cn(
            'inline-flex h-4 shrink-0 items-center rounded-xs px-1 text-2xs leading-none whitespace-nowrap',
            variant === 'overlay' ? 'bg-surface/80 backdrop-blur-sm' : 'border border-line',
            TONE[flag]
          )}
        >
          {t(`flagShort.${flag}`)}
        </span>
      ))}
    </span>
  )
}
