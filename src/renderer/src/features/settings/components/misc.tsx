import { useId, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { ChevronRight, Copy, FolderOpen } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { IconButton, cn, toast } from '@/ui'

/** `onCloseAutoFocus` for a dialog opened from code: focuses the first target that can take it. */
export function returnFocusTo(...targets: ReadonlyArray<RefObject<HTMLElement | null>>): (event: Event) => void {
  return (event) => {
    const target = targets.map((ref) => ref.current).find((element) => element !== null && !element.matches(':disabled'))
    if (target === undefined || target === null) return
    event.preventDefault()
    target.focus()
  }
}

export function copyText(text: string, done: string, failed: string): void {
  navigator.clipboard.writeText(text).then(
    () => toast.success(done),
    () => toast.error(failed)
  )
}

/** Main accepts paths in the library, the log folder and known projects. */
function revealInExplorer(path: string, title: string): void {
  invoke('app:showInFolder', { path }).catch((thrown: unknown) => presentError(thrown, { title }))
}

export interface PathLineProps {
  path: string
  revealPath?: string | null
  /** Wins over `revealPath`. */
  onReveal?: () => void
  revealLabel?: string
}

export function PathLine({ path, revealPath, onReveal, revealLabel }: PathLineProps) {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const reveal = revealLabel ?? tc('action.showInFolder')
  const open = onReveal ?? (revealPath !== undefined && revealPath !== null ? () => revealInExplorer(revealPath, reveal) : null)
  const copy = (): void => {
    copyText(path, t('action.pathCopied'), t('action.copyFailed'))
  }
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span data-selectable className="min-w-0 flex-1 rounded-sm border border-line bg-raised px-2.5 py-1.5 font-mono text-sm break-all text-fg">
        {path}
      </span>
      <IconButton size="md" variant="ghost" label={t('action.copyPath')} onClick={copy}>
        <Copy aria-hidden />
      </IconButton>
      {open !== null && (
        <IconButton size="md" variant="ghost" label={reveal} onClick={open}>
          <FolderOpen aria-hidden />
        </IconButton>
      )}
    </div>
  )
}

export interface DisclosureProps {
  label: ReactNode
  summary?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
  className?: string
}

export function Disclosure({ label, summary, defaultOpen = false, children, className }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div className={cn('min-w-0', className)}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="group/disclosure flex min-h-8 w-full min-w-0 cursor-default items-center gap-2 rounded-sm text-left text-sm text-muted transition-colors duration-150 hover:text-fg"
      >
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-subtle transition-transform duration-150 group-hover/disclosure:text-fg', open && 'rotate-90')} />
        <span className="shrink-0">{label}</span>
        {summary !== undefined && summary !== null && !open && <span className="min-w-0 truncate text-subtle">{summary}</span>}
      </button>
      {open && (
        <div id={id} className="pt-2 pb-1">
          {children}
        </div>
      )}
    </div>
  )
}
