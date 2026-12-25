import type { ReactNode } from 'react'

export interface StepHeadingProps {
  title: ReactNode
  lead: ReactNode
}

export function StepHeading({ title, lead }: StepHeadingProps) {
  return (
    <header className="flex min-w-0 flex-col gap-1.5">
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      <p className="max-w-[680px] text-base text-muted">{lead}</p>
    </header>
  )
}
