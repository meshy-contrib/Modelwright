import type { AppSettings, SettingsPatch } from '@shared/domain/settings'

export interface AppPaths {
  userData: string
  /** `<userData>/data`: settings.json, secrets.json, modelwright.db. */
  data: string
  logs: string
  /** Emptied at start. */
  temp: string
  resources: string
  unityPlugin: string
  defaultLibraryRoot: string
}

export interface SettingsStore {
  get(): AppSettings
  /** Objects merge, arrays and scalars replace. Unknown keys, `libraryRoot`, `schemaVersion` fail with `validation`. */
  patch(patch: SettingsPatch): Promise<AppSettings>
  /** `build` gets the latest settings inside the write queue, null = nothing to write. */
  patchWith(build: (current: AppSettings) => SettingsPatch | null): Promise<AppSettings>
  setLibraryRoot(path: string): Promise<AppSettings>
  /** `<data folder>/Library` of a portable edition, null when the library is kept elsewhere. */
  libraryHome(): string | null
  keepLibraryLocation(): Promise<AppSettings>
  /** Library location, known projects, the finished guide and the accepted content-rights statement stay. */
  reset(): Promise<AppSettings>
  defaults(libraryRoot: string): AppSettings
  /** The settings file could not be read, `get()` returns defaults for now. */
  provisional(): boolean
  adopt(): Promise<boolean>
  onChanged(listener: (next: AppSettings, previous: AppSettings) => void): () => void
}
