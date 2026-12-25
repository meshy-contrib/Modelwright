import type { ComponentProps, ReactNode } from 'react'
import { Card, cn } from '@/ui'

export const MONO_INPUT = 'font-mono placeholder:font-sans'

export const LABEL_WIDTH = 132

export interface ScreenHeaderProps {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function ScreenHeader({ title, description, actions }: ScreenHeaderProps) {
  return (
    <header className="mb-5 flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold text-fg">{title}</h1>
        {description !== undefined && description !== null && <p className="mt-1 max-w-[780px] text-base text-muted">{description}</p>}
      </div>
      {actions !== undefined && actions !== null && <div className="flex shrink-0 items-center gap-2 pt-0.5">{actions}</div>}
    </header>
  )
}

export interface GroupProps extends Omit<ComponentProps<'section'>, 'title'> {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function Group({ title, description, actions, className, children, ...props }: GroupProps) {
  const hasTitle = title !== undefined && title !== null
  return (
    <section className={cn('mb-6 last:mb-0', className)} {...props}>
      {(hasTitle || (actions !== undefined && actions !== null)) && (
        <div className="mb-2 flex items-end gap-3 px-0.5">
          <div className="min-w-0 flex-1">
            {hasTitle && <h2 className="text-md font-semibold text-fg">{title}</h2>}
            {description !== undefined && description !== null && <p className="mt-0.5 max-w-[780px] text-sm text-muted">{description}</p>}
          </div>
          {actions !== undefined && actions !== null && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <Card className="divide-y divide-line">{children}</Card>
    </section>
  )
}

export function Row({ className, ...props }: ComponentProps<'div'>) {
  return <div className={cn('min-w-0 px-4 py-3', className)} {...props} />
}

export function Note({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cn('text-sm text-subtle', className)} {...props} />
}

export interface FormRowProps extends Omit<ComponentProps<'div'>, 'title'> {
  label: ReactNode
  hint?: ReactNode
}

/** Row like a horizontal `Field`, for content with several controls. */
export function FormRow({ label, hint, className, children, ...props }: FormRowProps) {
  return (
    <Row className={cn('flex items-start gap-3', className)} {...props}>
      <div className="flex min-h-8 shrink-0 items-center text-sm leading-4 text-muted" style={{ width: LABEL_WIDTH }}>
        <span className="min-w-0 break-words">{label}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {children}
        {hint !== undefined && hint !== null && hint !== false && <Note>{hint}</Note>}
      </div>
    </Row>
  )
}
