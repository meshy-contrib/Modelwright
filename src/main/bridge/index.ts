import type { CreateBridgeServer } from './types'
import { LoopbackBridgeServer } from './server'

export const createBridgeServer: CreateBridgeServer = (deps) => new LoopbackBridgeServer(deps)

export { createBridgeHost, defaultDiscoveryDir } from './host'
export type { BridgeHostDeps } from './host'
export type {
  BridgeHost,
  BridgeServer,
  BridgeServerDeps,
  BridgeServerEvents,
  CreateBridgeServer,
  EditorDisconnectReason,
  SendCommandOptions
} from './types'
