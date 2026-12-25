// Cuts the path in the middle: working copies of a game differ in the last folders.

import type { ComponentProps } from 'react'
import { cn } from '@/ui'

/** "D:\work\release-1.2\KnightGame" → ["D:\work", "\release-1.2\KnightGame"] */
export function splitPath(path: string, keep = 2): [head: string, tail: string] {
  const clean = path.replace(/[\\/]+$/, '')
  const parts = clean.split(/[\\/]/)
  if (parts.length <= keep) return ['', clean]
  let tailLength = 0
  for (const part of parts.slice(-keep)) tailLength += part.length + 1
  return [clean.slice(0, clean.length - tailLength), clean.slice(clean.length - tailLength)]
}

export interface ProjectPathProps extends Omit<ComponentProps<'span'>, 'children' | 'title'> {
  path: string
}

export function ProjectPath({ path, className, ...props }: ProjectPathProps) {
  const [head, tail] = splitPath(path)
  return (
    <span className={cn('flex min-w-0 font-mono text-subtle', className)} title={path} {...props}>
      {head !== '' && <span className="min-w-0 shrink truncate">{head}</span>}
      <span className="max-w-full shrink-0 truncate">{tail}</span>
    </span>
  )
}
