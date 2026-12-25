import type { AssetId, Clock, IdGenerator, IsoDateTime, LocalizedText, Logger, VersionId } from '@shared/common'
import type { LibraryChangeReason } from '@shared/domain/asset'
import type { JobEngine } from '@main/core/jobs/types'
import type { MeshService } from '@main/core/mesh/types'
import type { Db } from '@main/db/types'
import type { ProviderRegistry } from '@main/services'
import type { SettingsStore } from '@main/settings/types'
import type { Journal } from './journal'

export interface LibraryIo {
  copyFile(src: string, dest: string): Promise<void>
  /** on the volume of `dir`; null = unknown */
  freeBytes(dir: string): Promise<number | null>
}

/** mesh, jobs and providers are built after the library: their accessors return null until then. */
export interface LibraryDeps {
  db: Db
  log: Logger
  clock: Clock
  ids: IdGenerator
  /** The library writes nothing while `provisional()` (settings file unreadable); `adopt()` loads the settings. */
  settings: Pick<SettingsStore, 'get' | 'setLibraryRoot'> & Partial<Pick<SettingsStore, 'provisional' | 'adopt' | 'onChanged' | 'libraryHome'>>
  /** null = local export conversions fail with `unsupported` */
  mesh: () => Pick<MeshService, 'convertLocal'> | null
  jobs: () => Pick<JobEngine, 'busy' | 'imagesInUse'> | null
  providers: () => Pick<ProviderRegistry, 'catalog'> | null
  /** Install folder, emptied by the installer on update and uninstall. null = not installed. */
  programDir?: string | null
  io?: Partial<LibraryIo>
}

export interface LibraryChange {
  assetIds: AssetId[]
  versionIds: VersionId[]
  reason: LibraryChangeReason
}

export interface LibraryNotice {
  level: 'info' | 'warn' | 'error'
  message: LocalizedText
}

export interface LibraryContext {
  readonly deps: LibraryDeps
  readonly db: Db
  readonly log: Logger
  readonly clock: Clock
  readonly ids: IdGenerator
  readonly io: LibraryIo
  /** paths to delete later, read by the orphan sweep */
  readonly journal: Journal
  root(): string
  /** Throws `validation` for paths outside the root. */
  abs(relPath: string): string
  rel(absPath: string): string | null
  nowIso(): IsoDateTime
  changed(assetIds: AssetId[], versionIds: VersionId[], reason: LibraryChangeReason): void
  notice(notice: LibraryNotice): void
  /** Throws a retryable `validation`: `details.reason` is `relocating` or `settings_unread`. */
  assertWritable(): void
}

export interface WriteGate {
  run<T>(admit: () => void, operation: () => Promise<T>): Promise<T>
  idle(): Promise<void>
}

export function createWriteGate(): WriteGate {
  let active = 0
  let waiting: Array<() => void> = []
  return {
    async run(admit, operation) {
      admit()
      active++
      try {
        return await operation()
      } finally {
        active--
        if (active === 0) {
          const wake = waiting
          waiting = []
          for (const resolve of wake) resolve()
        }
      }
    },
    idle() {
      return active === 0 ? Promise.resolve() : new Promise<void>((resolve) => waiting.push(resolve))
    }
  }
}

export interface Emitter<T> {
  on(listener: (value: T) => void): () => void
  emit(value: T): void
}

export function createEmitter<T>(log: Logger, name: string): Emitter<T> {
  const listeners = new Set<(value: T) => void>()
  return {
    on(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    emit(value) {
      for (const listener of [...listeners]) {
        try {
          listener(value)
        } catch (error) {
          log.error(`${name} listener failed`, error)
        }
      }
    }
  }
}
