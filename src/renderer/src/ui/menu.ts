export const menuContent =
  'z-50 min-w-44 overflow-hidden rounded-md border border-line-strong bg-elevated p-1 text-fg shadow-popover outline-none ' +
  'data-[state=open]:animate-pop-in data-[state=closed]:animate-pop-out'

export const menuItem =
  'group/item relative flex h-7 cursor-default items-center gap-2 rounded-xs pr-2 pl-2 text-base text-fg outline-none select-none ' +
  'data-[highlighted]:bg-active data-[disabled]:pointer-events-none data-[disabled]:opacity-45 ' +
  '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted data-[highlighted]:[&_svg]:text-fg'

export const menuItemDanger =
  'text-danger data-[highlighted]:bg-danger/15 [&_svg]:text-danger data-[highlighted]:[&_svg]:text-danger'

export const menuItemIndicator = 'flex size-4 shrink-0 items-center justify-center text-accent-text [&_svg]:size-3.5 [&_svg]:text-accent-text'

export const menuLabel = 'px-2 pt-1.5 pb-1 text-xs text-subtle select-none'

export const menuSeparator = '-mx-1 my-1 h-px bg-line'

// text-subtle is below 4.5:1 on the highlighted row
export const menuShortcut = 'ml-auto pl-6 text-xs tracking-wide text-subtle tabular-nums group-data-[highlighted]/item:text-muted'
