import { Box, ImageOff } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { cn } from '@/ui'
import { Thumb } from './Thumb'
import type { ThumbProps } from './Thumb'
import { thumbnailState } from './thumbnail'
import type { ThumbnailFacts } from './thumbnail'

export interface AssetThumbProps extends Omit<ThumbProps, 'src' | 'icon' | 'fit'> {
  asset: ThumbnailFacts
  /** Shows 缩略图渲染中 / 无法渲染缩略图 under the icon. */
  caption?: boolean
}

export function AssetThumb({ asset, caption = false, ...props }: AssetThumbProps) {
  const { t } = useTranslation('common')
  const state = thumbnailState(asset)
  const words = state === 'ready' ? null : t(`asset.thumbnail.${state}`)
  const hint = state === 'failed' ? t('asset.thumbnail.failedHint') : null
  const glyph =
    state === 'failed' ? <ImageOff aria-hidden strokeWidth={1.5} /> : <Box aria-hidden strokeWidth={1.5} className={state === 'rendering' ? 'animate-pulse' : undefined} />
  return (
    <Thumb
      src={asset.thumbnailUrl}
      title={caption ? undefined : (hint ?? words ?? undefined)}
      icon={
        caption && words !== null ? (
          <span className={cn('flex max-w-full flex-col items-center gap-1.5 px-2 text-center text-xs leading-4', state === 'failed' ? 'text-muted' : 'text-subtle')}>
            <span className="flex [&_svg]:size-8!">{glyph}</span>
            <span title={hint ?? undefined}>{words}</span>
          </span>
        ) : (
          glyph
        )
      }
      {...props}
    />
  )
}
