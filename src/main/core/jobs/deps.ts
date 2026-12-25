import type { ConvertBroker } from './convertBroker'
import type { Clock, IdGenerator, Locale, Logger } from '@shared/common'
import type { Model3dProviderId } from '@shared/domain/provider'
import type { Db } from '../../db/types'
import type { Net } from '../../net/types'
import type { ProviderRegistry } from '../../services'
import type { Library } from '../library/types'
import type { MeshService } from '../mesh/types'
import type { PreflightService } from '../preflight/types'
import type { PresetService } from '../presets/types'
import type { UnityService } from '../unity/types'

export interface JobSettingsSource {
  get(): {
    language: Locale
    defaults: { confirmCostAboveCredits: number }
    model3d: {
      defaultProvider?: Model3dProviderId
      providers: Record<Model3dProviderId, { poolLimits: Record<string, number> }>
    }
  }
}

export type JobLibrary = Pick<
  Library,
  | 'abs'
  | 'getAsset'
  | 'getVersion'
  | 'getImage'
  | 'findChainHandle'
  | 'beginVersion'
  | 'commitVersion'
  | 'abortVersion'
  | 'setAnalysis'
  | 'awaitThumbnail'
  | 'readMotionsSnapshot'
  | 'setMotions'
>

export type JobProviders = Pick<ProviderRegistry, 'model3d' | 'status' | 'context'>

export interface JobEngineDeps {
  db: Db
  log: Logger
  clock: Clock
  ids: IdGenerator
  settings: JobSettingsSource
  library: JobLibrary
  providers: JobProviders
  net: Pick<Net, 'fetch'>
  /** `<userData>/data/job-files`, one sub-folder per job: provider files kept between billed stages */
  jobFiles: string
  presets: Pick<PresetService, 'resolve' | 'postProcessOptions' | 'tables'>
  mesh: Pick<MeshService, 'inspect' | 'postProcess' | 'convertLocal' | 'skeleton'>
  unity: Pick<UnityService, 'deliver' | 'getDelivery' | 'cancelDelivery' | 'deliveryHome'>
  preflight: Pick<PreflightService, 'assertSubmittable' | 'acceptance'>
  appInfo: () => { version: string }
  converter: Pick<ConvertBroker, 'convert'>
}
