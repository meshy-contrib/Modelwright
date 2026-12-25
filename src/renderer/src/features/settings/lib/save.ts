import type { SettingsPatch } from '@shared/domain/settings'
import { translate } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useSettingsStore } from '@/stores'

/** Resolves false when the patch was refused; the error is shown and the store unchanged. */
export async function saveSettings(patch: SettingsPatch): Promise<boolean> {
  try {
    await useSettingsStore.getState().patch(patch)
    return true
  } catch (thrown) {
    presentError(thrown, { title: translate('settings:save.failed'), id: 'settings-save-failed' })
    return false
  }
}
