import { History, Redo2, Undo2 } from 'lucide-react'
import type { HistoryHandle } from '@/lib/history'
import { useTranslation } from '@/i18n'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, cn } from '@/ui'

export interface HistoryBarProps<T> {
  handle: HistoryHandle<T>
  /** The history only changes `present`, the caller applies it. */
  onUndo: () => void
  onRedo: () => void
  onJump: (position: number) => void
}

const LISTED = 20

export function HistoryBar<T>({ handle, onUndo, onRedo, onJump }: HistoryBarProps<T>) {
  const { t } = useTranslation('common')
  const undoTitle = handle.undoLabel === null ? t('history.undo') : t('history.undoThat', { step: handle.undoLabel })
  const redoTitle = handle.redoLabel === null ? t('history.redo') : t('history.redoThat', { step: handle.redoLabel })
  const first = Math.max(0, handle.steps.length - LISTED)
  return (
    <div className="flex items-center gap-0.5" role="toolbar" aria-label={t('history.label')}>
      <IconButton size="sm" label={undoTitle} shortcut={['Ctrl', 'Z']} disabled={!handle.canUndo} onClick={onUndo}>
        <Undo2 aria-hidden />
      </IconButton>
      <IconButton size="sm" label={redoTitle} shortcut={['Ctrl', 'Y']} disabled={!handle.canRedo} onClick={onRedo}>
        <Redo2 aria-hidden />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton size="sm" label={t('history.steps')} disabled={handle.steps.length === 0 && !handle.canRedo}>
            <History aria-hidden />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 min-w-56 overflow-y-auto">
          <DropdownMenuLabel>{t('history.steps')}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onJump(first)}>
            <span className={cn(handle.position === first ? 'text-fg' : 'text-muted')}>{first === 0 ? t('history.start') : t('history.earlier', { count: first })}</span>
          </DropdownMenuItem>
          {[...handle.steps.slice(first), ...handle.undone].map((step, offset) => {
            const position = first + offset + 1
            const current = position === handle.position
            const beyond = position > handle.position
            return (
              <DropdownMenuItem key={position} onSelect={() => onJump(position)}>
                <span className={cn(current ? 'text-fg' : beyond ? 'text-subtle line-through' : 'text-muted')}>{step.label}</span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
