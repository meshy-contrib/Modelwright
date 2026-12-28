// Services container, built once at boot in this order:
//   paths, log, settings, secrets, db, net, library, providers, presets, director, images, mesh, bridge, unity,
//   preflight, jobs, IPC router, window, bridge.start(), jobs.start()

import type { ConvertBroker } from './core/jobs/convertBroker'
import type { Clock, Logger } from '@shared/common'
import type { ImageProviderCatalog } from '@shared/domain/image'
import type {
  ImageProviderId,
  LlmProviderCatalog,
  LlmProviderId,
  Model3dProviderCatalog,
  Model3dProviderId,
  ProviderConfigStatus
} from '@shared/domain/provider'
import type { AppInfo, ChannelsOf, EventChannel, InvokeChannel, IpcDomain, IpcEvents, IpcReq, IpcRes, StorageReport } from '@shared/ipc/contract'
import type { BridgeServer } from './bridge/types'
import type { PromptDirector } from './core/director/types'
import type { JobEngine } from './core/jobs/types'
import type { Library } from './core/library/types'
import type { MeshService } from './core/mesh/types'
import type { PreflightService } from './core/preflight/types'
import type { TextureEditService } from './core/textureEdit'
import type { PresetService } from './core/presets/types'
import type { ConceptImageService, ImageProvider, ImageProviderContext } from './core/providers/image/types'
import type { LlmContext, LlmProvider } from './core/providers/llm/types'
import type { Model3dProvider, ProviderContext } from './core/providers/model3d/types'
import type { UnityService } from './core/unity/types'
import type { Db } from './db/types'
import type { Net } from './net/types'
import type { SecretStore } from './secrets/types'
import type { AppPaths, SettingsStore } from './settings/types'

export interface ProviderRegistry {
  model3d(id: Model3dProviderId): Model3dProvider
  image(id: ImageProviderId): ImageProvider
  llm(id: LlmProviderId): LlmProvider
  catalogs(): { model3d: Model3dProviderCatalog[]; image: ImageProviderCatalog[]; llm: LlmProviderCatalog[] }
  catalog(id: Model3dProviderId): Model3dProviderCatalog
  status(): Promise<ProviderConfigStatus[]>
  context(id: Model3dProviderId, signal: AbortSignal): ProviderContext
  imageContext(id: ImageProviderId, signal: AbortSignal): ImageProviderContext
  llmContext(id: LlmProviderId, signal: AbortSignal): LlmContext
}

export interface IpcEventEmitter {
  emit<C extends EventChannel>(channel: C, payload: IpcEvents[C]): void
}

export interface StorageService {
  report(): Promise<StorageReport>
  /** 「清理缓存与临时文件」. Files of running work stay. */
  clearScratch(): Promise<{ freedBytes: number }>
  holdScratch(target: string): Promise<() => void>
  /** Takes effect once the services have shut down. */
  requestErase(): void
  eraseRequested(): boolean
}

export interface Services {
  paths: AppPaths
  storage: StorageService
  log: Logger
  clock: Clock
  settings: SettingsStore
  secrets: SecretStore
  db: Db
  net: Net
  library: Library
  providers: ProviderRegistry
  presets: PresetService
  director: PromptDirector
  images: ConceptImageService
  mesh: MeshService
  bridge: BridgeServer
  /** Waits its turn behind the restarts of a settings change. */
  restartBridge(): Promise<void>
  unity: UnityService
  preflight: PreflightService
  /** 局部修色 */
  textureEdit: TextureEditService
  jobs: JobEngine
  converter: ConvertBroker
  events: IpcEventEmitter
  appInfo(): AppInfo
}

export interface IpcCallContext {
  /** `webContents.id` of the caller. */
  senderId: number
}

export type IpcHandler<C extends InvokeChannel> = (
  req: IpcReq<C>,
  services: Services,
  ctx: IpcCallContext
) => Promise<IpcRes<C>> | IpcRes<C>

export type DomainHandlers<D extends IpcDomain> = { [C in ChannelsOf<D>]: IpcHandler<C> }
