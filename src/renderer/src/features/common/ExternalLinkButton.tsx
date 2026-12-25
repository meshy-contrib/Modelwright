import { ExternalLink } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { Button } from '@/ui'
import type { ButtonProps } from '@/ui'

export interface ExternalLinkButtonProps extends Omit<ButtonProps, 'onClick'> {
  url: string
}

export function ExternalLinkButton({ url, size = 'sm', variant = 'ghost', ...props }: ExternalLinkButtonProps) {
  const { t } = useTranslation('guides')
  return (
    <Button
      size={size}
      variant={variant}
      trailingIcon={<ExternalLink aria-hidden />}
      title={url}
      onClick={() => {
        invoke('app:openExternal', { url }).catch((thrown: unknown) => presentError(thrown, { title: t('openFailed') }))
      }}
      {...props}
    />
  )
}
