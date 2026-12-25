import { useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Box } from 'lucide-react'
import { resolveAssetUrl } from '@/lib/asset-url'
import { cn } from '@/ui'

export interface ThumbProps extends Omit<ComponentProps<'div'>, 'children'> {
  /** Library-relative path or `m3d-asset://`, blob:, data: URL. */
  src: string | null | undefined
  alt?: string
  icon?: ReactNode
  /** Edge in px. */
  size?: number
  fit?: 'contain' | 'cover'
}

export function Thumb({ src, alt, icon, size = 44, fit = 'contain', className, style, ...props }: ThumbProps) {
  const url = resolveAssetUrl(src)
  // kept per URL: a re-rendered thumbnail has a new cache-buster
  const [failed, setFailed] = useState<string | null>(null)
  const showImage = url !== null && failed !== url
  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-line bg-surface text-subtle [&_svg]:size-[42%]',
        className
      )}
      style={{ width: size, height: size, ...style }}
      {...props}
    >
      {showImage ? (
        <img
          src={url}
          alt={alt ?? ''}
          draggable={false}
          decoding="async"
          onError={() => setFailed(url)}
          className={cn('size-full select-none', fit === 'cover' ? 'object-cover' : 'object-contain')}
        />
      ) : (
        (icon ?? <Box aria-hidden strokeWidth={1.5} />)
      )}
    </div>
  )
}
