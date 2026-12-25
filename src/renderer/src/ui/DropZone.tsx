import { useRef, useState } from 'react'
import type { ComponentProps, DragEvent, KeyboardEvent, ReactNode } from 'react'
import { Upload } from 'lucide-react'
import { cn } from '../lib/cn'
import { useUiText } from './text'

export type DropZoneState = 'idle' | 'over' | 'disabled'

export interface DropZoneProps extends Omit<ComponentProps<'div'>, 'children' | 'title' | 'onDrop'> {
  onFiles?: (files: File[]) => void
  onReject?: (files: File[]) => void
  /** Takes every dropped file, `accept` then holds for the file dialog only. */
  onDropped?: (files: File[]) => void
  /** Extensions (".png") or MIME patterns ("image/*"). Empty = anything. */
  accept?: readonly string[]
  multiple?: boolean
  disabled?: boolean
  dragActive?: boolean
  icon?: ReactNode
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode | ((state: DropZoneState) => ReactNode)
  size?: 'sm' | 'md' | 'lg'
}

const matches = (file: File, accept: readonly string[]): boolean => {
  if (accept.length === 0) return true
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  return accept.some((raw) => {
    const rule = raw.trim().toLowerCase()
    if (rule.startsWith('.')) return name.endsWith(rule)
    if (rule.endsWith('/*')) return type.startsWith(rule.slice(0, -1))
    return type === rule
  })
}

const hasFiles = (e: DragEvent<HTMLDivElement>): boolean => Array.from(e.dataTransfer.types).includes('Files')

export function DropZone({
  onFiles,
  onReject,
  onDropped,
  accept = [],
  multiple = false,
  disabled = false,
  dragActive,
  icon,
  title,
  description,
  children,
  size = 'md',
  className,
  onClick,
  onKeyDown,
  ...props
}: DropZoneProps) {
  const text = useUiText()
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  const state: DropZoneState = disabled ? 'disabled' : (dragActive ?? over) ? 'over' : 'idle'

  const take = (list: FileList | null): void => {
    if (!list || list.length === 0) return
    const all = Array.from(list)
    const ok = all.filter((f) => matches(f, accept))
    const bad = all.filter((f) => !matches(f, accept))
    const picked = multiple ? ok : ok.slice(0, 1)
    if (bad.length > 0) onReject?.(bad)
    if (picked.length > 0) onFiles?.(picked)
  }

  const onEnter = (e: DragEvent<HTMLDivElement>): void => {
    if (disabled || !hasFiles(e)) return
    e.preventDefault()
    depth.current += 1
    setOver(true)
  }
  const onLeave = (e: DragEvent<HTMLDivElement>): void => {
    if (disabled || !hasFiles(e)) return
    depth.current = Math.max(0, depth.current - 1)
    if (depth.current === 0) setOver(false)
  }
  const onOver = (e: DragEvent<HTMLDivElement>): void => {
    if (disabled || !hasFiles(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const onDropFiles = (e: DragEvent<HTMLDivElement>): void => {
    if (disabled) return
    e.preventDefault()
    depth.current = 0
    setOver(false)
    if (onDropped !== undefined) onDropped(Array.from(e.dataTransfer.files))
    else take(e.dataTransfer.files)
  }

  const handleKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    onKeyDown?.(e)
    if (disabled || e.defaultPrevented || e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      input.current?.click()
    }
  }

  const body =
    typeof children === 'function' ? (
      children(state)
    ) : children !== undefined && children !== null ? (
      children
    ) : (
      <>
        <span
          className={cn(
            'flex shrink-0 items-center justify-center rounded-md border border-line bg-elevated text-muted transition-colors duration-150',
            'group-data-[drop-state=over]/drop:border-accent/50 group-data-[drop-state=over]/drop:bg-accent/20 group-data-[drop-state=over]/drop:text-accent-text',
            size === 'sm' ? 'size-8 [&_svg]:size-4' : 'size-10 [&_svg]:size-5'
          )}
        >
          {icon ?? <Upload aria-hidden />}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className={cn('text-fg', size === 'lg' ? 'text-md' : 'text-base')}>{title === undefined ? text('dropTitle') : title}</span>
          {description !== undefined && description !== null && <span className="text-sm text-muted">{description}</span>}
        </span>
      </>
    )

  return (
    <div
      role={disabled ? 'group' : 'button'}
      tabIndex={disabled ? undefined : 0}
      aria-disabled={disabled || undefined}
      // Tooltip / Popover / ContextMenu triggers overwrite `data-state` on the element they wrap
      data-drop-state={state}
      onDragEnter={onEnter}
      onDragLeave={onLeave}
      onDragOver={onOver}
      onDrop={onDropFiles}
      onKeyDown={handleKey}
      onClick={(e) => {
        onClick?.(e)
        if (!disabled && !e.defaultPrevented) input.current?.click()
      }}
      className={cn(
        'group/drop relative flex min-w-0 cursor-default items-center justify-center rounded-lg border border-dashed border-line-strong bg-raised/60 text-center',
        'transition-[background-color,border-color,box-shadow] duration-150 ease-out',
        'data-[drop-state=idle]:hover:border-subtle data-[drop-state=idle]:hover:bg-raised',
        'data-[drop-state=over]:border-accent data-[drop-state=over]:bg-accent/10 data-[drop-state=over]:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_22%,transparent)]',
        'data-[drop-state=disabled]:opacity-50',
        size === 'sm' ? 'gap-2.5 px-3 py-3 text-left' : size === 'lg' ? 'flex-col gap-3 px-6 py-10' : 'flex-col gap-2.5 px-4 py-6',
        className
      )}
      {...props}
    >
      {body}
      <input
        ref={input}
        type="file"
        tabIndex={-1}
        hidden
        multiple={multiple}
        accept={accept.join(',') || undefined}
        disabled={disabled}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
