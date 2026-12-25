// Settings screens and the deep-link ids that open them. Two ids can share a screen as tabs or halves.

import type { SettingsSection } from '@/lib/paths'

export type SettingsScreen = 'providers' | 'services' | 'network' | 'library' | 'defaults' | 'naming' | 'presets' | 'general'

export const SCREEN_OF: Record<SettingsSection, SettingsScreen> = {
  providers: 'providers',
  image: 'services',
  llm: 'services',
  network: 'network',
  library: 'library',
  defaults: 'defaults',
  naming: 'naming',
  presets: 'presets',
  general: 'general',
  about: 'general'
}

export const SECTION_OF: Record<SettingsScreen, SettingsSection> = {
  providers: 'providers',
  services: 'image',
  network: 'network',
  library: 'library',
  defaults: 'defaults',
  naming: 'naming',
  presets: 'presets',
  general: 'general'
}

export const DEFAULT_SECTION: SettingsSection = 'providers'

export type NavGroupId = 'services' | 'workflow' | 'app'

export const NAV_GROUPS: ReadonlyArray<{ id: NavGroupId; screens: readonly SettingsScreen[] }> = [
  { id: 'services', screens: ['providers', 'services', 'network'] },
  { id: 'workflow', screens: ['library', 'defaults', 'naming', 'presets'] },
  { id: 'app', screens: ['general'] }
]
