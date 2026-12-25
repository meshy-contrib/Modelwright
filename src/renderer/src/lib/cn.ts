import { clsx } from 'clsx'
import type { ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// theme tokens of styles.css: tailwind-merge reads `shadow-popover` as a shadow colour
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      shadow: ['control', 'raised', 'popover', 'overlay', 'toolbar', 'glow'],
      animate: [
        'fade-in',
        'fade-out',
        'pop-in',
        'pop-out',
        'dialog-in',
        'dialog-out',
        'drawer-in',
        'drawer-out',
        'collapse-down',
        'collapse-up',
        'indeterminate',
        'stripes',
        'shimmer',
        'pulse-ring'
      ]
    }
  }
})

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
