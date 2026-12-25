import type { ComponentProps, ReactNode } from 'react'
import { Collapsible } from 'radix-ui'
import { ChevronRight } from 'lucide-react'
import { cn } from '../lib/cn'

export interface SectionProps extends Omit<ComponentProps<'section'>, 'title'> {
  title: ReactNode
  icon?: ReactNode
  step?: number
  done?: boolean
  summary?: ReactNode
  actions?: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  contentClassName?: string
}

export function Section({
  title,
  icon,
  step,
  done = false,
  summary,
  actions,
  open,
  defaultOpen = true,
  onOpenChange,
  className,
  contentClassName,
  children,
  ...props
}: SectionProps) {
  const heading = (
    <>
      {step !== undefined && (
        <span
          className={cn(
            'flex size-[18px] shrink-0 items-center justify-center rounded-full text-xs leading-none font-semibold tabular-nums',
            done ? 'bg-accent-solid text-accent-fg' : 'bg-hover text-muted'
          )}
        >
          {step}
        </span>
      )}
      {icon !== undefined && icon !== null && <span className="flex shrink-0 items-center text-muted [&_svg]:size-4">{icon}</span>}
      <span className="shrink-0 text-base font-semibold text-fg">{title}</span>
      {summary !== undefined && summary !== null && (
        <span className="min-w-0 flex-1 truncate text-sm font-normal text-subtle" title={typeof summary === 'string' ? summary : undefined}>
          {summary}
        </span>
      )}
    </>
  )

  return (
    <Collapsible.Root asChild open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <section className={cn('group/section border-b border-line last:border-b-0', className)} {...props}>
        <div className="flex h-10 items-center gap-1 pr-2">
          <h3 className="flex h-full min-w-0 flex-1">
            <Collapsible.Trigger className="group/trigger flex h-full min-w-0 flex-1 cursor-default items-center gap-2 pl-2 text-left -outline-offset-2 select-none">
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 text-subtle transition-transform duration-150 ease-out group-hover/trigger:text-fg group-data-[state=open]/trigger:rotate-90"
              />
              {heading}
            </Collapsible.Trigger>
          </h3>
          {actions !== undefined && actions !== null && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
        </div>
        <Collapsible.Content className="overflow-hidden data-[state=closed]:animate-collapse-up data-[state=open]:animate-collapse-down">
          <div className={cn('px-4 pt-1 pb-4', contentClassName)}>{children}</div>
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
