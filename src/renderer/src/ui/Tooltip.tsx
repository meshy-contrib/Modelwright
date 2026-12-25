import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Tooltip as RTooltip } from 'radix-ui'
import { cn } from '../lib/cn'
import { Kbd } from './Kbd'

/** The last input was a key that moves the focus. */
let movedByKey = false

export function TooltipProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      movedByKey = event.key === 'Tab' || event.key.startsWith('Arrow')
    }
    const press = (): void => {
      movedByKey = false
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('pointerdown', press, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('pointerdown', press, true)
    }
  }, [])
  return (
    <RTooltip.Provider delayDuration={350} skipDelayDuration={250}>
      {children}
    </RTooltip.Provider>
  )
}

export type TooltipSide = 'top' | 'right' | 'bottom' | 'left'

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  side?: TooltipSide
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  shortcut?: string | readonly string[]
  disabled?: boolean
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  shortcut,
  disabled = false
}: TooltipProps) {
  // held closed instead of unmounted: toggling `disabled` keeps the focus and state of the wrapped control
  const off = disabled || content === null || content === undefined || content === false || content === ''
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (off) setOpen(false)
  }, [off])

  const keys = shortcut === undefined ? [] : typeof shortcut === 'string' ? [shortcut] : shortcut
  return (
    <RTooltip.Root
      open={!off && open}
      onOpenChange={(next) => {
        if (!off) setOpen(next)
      }}
    >
      <RTooltip.Trigger
        asChild
        onFocus={(event) => {
          // a closing dialog or menu gives the focus back to its button: no tooltip
          if (!movedByKey) event.preventDefault()
        }}
      >
        {children}
      </RTooltip.Trigger>
      {!off && (
        <RTooltip.Portal>
          <RTooltip.Content
            side={side}
            align={align}
            sideOffset={sideOffset}
            collisionPadding={8}
            className={cn(
              'z-[60] flex max-w-72 items-center gap-2 rounded-sm border border-line-strong bg-active px-2 py-1 text-sm text-fg shadow-popover select-none',
              'origin-[var(--radix-tooltip-content-transform-origin)] animate-pop-in data-[state=closed]:animate-pop-out'
            )}
          >
            <span className="min-w-0">{content}</span>
            {keys.length > 0 && <Kbd keys={keys} className="-mr-0.5" />}
          </RTooltip.Content>
        </RTooltip.Portal>
      )}
    </RTooltip.Root>
  )
}
