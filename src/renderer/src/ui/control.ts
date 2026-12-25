import { cva } from 'class-variance-authority'

export type ControlSize = 'sm' | 'md' | 'lg'

export type DataAttributes = { [K in `data-${string}`]?: string | number | boolean }

/** `focus: 'within'` lights up on any focus inside, `focus: 'visible'` on keyboard focus. */
export const controlFrame = cva(
  [
    'group/control relative flex w-full min-w-0 cursor-text items-center border border-line-strong/80 bg-raised text-fg',
    'transition-[border-color,box-shadow,background-color] duration-150 ease-out',
    'hover:border-line-strong data-[invalid=true]:border-danger/70 data-[invalid=true]:hover:border-danger',
    'data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50'
  ],
  {
    variants: {
      size: {
        sm: 'h-7 rounded-sm text-sm',
        md: 'h-8 rounded-sm text-base',
        lg: 'h-9.5 rounded-md text-md'
      },
      focus: {
        within:
          'focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/35 hover:focus-within:border-accent ' +
          'data-[invalid=true]:focus-within:border-danger data-[invalid=true]:focus-within:ring-danger/30',
        visible:
          'focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/35 hover:focus-visible:border-accent ' +
          'data-[invalid=true]:focus-visible:border-danger data-[invalid=true]:focus-visible:ring-danger/30'
      }
    },
    defaultVariants: { size: 'md', focus: 'within' }
  }
)

/** `onMouseDown`: a press on the frame's icon, unit or padding puts the caret in its text field. */
export function focusFrameField(e: { target: EventTarget; currentTarget: HTMLElement; button: number; preventDefault: () => void }): void {
  if (e.button !== 0 || !(e.target instanceof Element)) return
  if (e.target.closest('input, textarea, select, button, a, [role="button"]')) return
  const field = e.currentTarget.querySelector<HTMLInputElement | HTMLTextAreaElement>('input:not([type="hidden"]), textarea')
  if (!field || field.disabled) return
  e.preventDefault()
  field.focus()
}

export const controlInput =
  'h-full min-w-0 flex-1 bg-transparent px-2.5 text-inherit outline-none placeholder:text-subtle disabled:cursor-not-allowed'

export const controlAdornment = 'flex shrink-0 items-center text-subtle select-none [&_svg]:size-4'
