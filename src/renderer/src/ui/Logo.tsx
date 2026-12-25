import { useId } from 'react'
import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'

export type LogoSize = 'sm' | 'md' | 'lg'

export interface LogoMarkProps extends Omit<ComponentProps<'svg'>, 'children'> {
  /** px */
  size?: number
}

export function LogoMark({ size = 24, className, ...props }: LogoMarkProps) {
  const id = useId()
  const fill = `url(#${id})`
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      aria-hidden
      className={cn('shrink-0', className)}
      {...props}
    >
      <defs>
        <linearGradient id={id} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--color-accent)" />
          <stop offset="1" stopColor="var(--color-cyan)" />
        </linearGradient>
      </defs>
      <path d="M32 6 54 18.5 32 31 10 18.5Z" fill={fill} />
      <path d="M10 22.5 30 34v24L10 46.5Z" fill={fill} opacity=".72" />
      <path d="M54 22.5 34 34v24l20-11.5Z" fill={fill} opacity=".46" />
      <path d="M23.5 24 27.5 13 32 20.5 36.5 13 40.5 24" stroke="#ffffff" strokeOpacity=".94" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const MARK: Record<LogoSize, number> = { sm: 18, md: 24, lg: 40 }
const WORD: Record<LogoSize, string> = {
  sm: 'text-md leading-none',
  md: 'text-xl leading-none',
  lg: 'text-3xl leading-none'
}
const GAP: Record<LogoSize, string> = { sm: 'gap-1.5', md: 'gap-2', lg: 'gap-3' }

export interface LogoProps extends Omit<ComponentProps<'span'>, 'children'> {
  size?: LogoSize
  /** `zh` = "模匠" with the English name small beside it. */
  wordmark?: 'en' | 'zh'
}

const BRAND = { en: 'Modelwright', zh: '模匠' } as const

export function Logo({ size = 'md', wordmark = 'en', className, ...props }: LogoProps) {
  return (
    <span role="img" aria-label={BRAND.en} className={cn('inline-flex shrink-0 items-center select-none', GAP[size], className)} {...props}>
      <LogoMark size={MARK[size]} />
      {wordmark === 'zh' ? (
        <span aria-hidden className={cn('inline-flex items-baseline gap-1.5 font-semibold tracking-tight text-fg', WORD[size])}>
          <span className="text-brand-gradient">{BRAND.zh}</span>
          <span className="text-[0.6em] font-medium tracking-normal text-subtle">{BRAND.en}</span>
        </span>
      ) : (
        <span aria-hidden className={cn('font-semibold tracking-tight text-fg', WORD[size])}>
          Model<span className="text-brand-gradient">wright</span>
        </span>
      )}
    </span>
  )
}
