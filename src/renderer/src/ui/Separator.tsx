import type { ComponentProps } from 'react'
import { Separator as RSeparator } from 'radix-ui'
import { cn } from '../lib/cn'

export type SeparatorProps = Omit<ComponentProps<typeof RSeparator.Root>, 'children'>

export function Separator({ orientation = 'horizontal', decorative = true, className, ...props }: SeparatorProps) {
  return (
    <RSeparator.Root
      orientation={orientation}
      decorative={decorative}
      className={cn('shrink-0 bg-line', orientation === 'horizontal' ? 'h-px w-full' : 'w-px self-stretch', className)}
      {...props}
    />
  )
}
