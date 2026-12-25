import { useTranslation } from '../i18n'

export type UiTextKey =
  | 'close'
  | 'confirm'
  | 'cancel'
  | 'dismiss'
  | 'increase'
  | 'decrease'
  | 'selectPlaceholder'
  | 'overLimit'
  | 'dropTitle'
  | 'auto'
  | 'autoHint'
  | 'notifications'
  | 'closeNotification'
  | 'estimated'

export function useUiText(): (key: UiTextKey, values?: Record<string, string | number>) => string {
  const { t } = useTranslation('common')
  return (key, values) => t(`ui.${key}`, values ?? {})
}
