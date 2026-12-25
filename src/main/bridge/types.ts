// Loopback HTTP server the Unity plugin long-polls. Wire DTOs are in @shared/bridge/protocol.
// Registering again with the same `sessionId` (domain reload) keeps the slot and re-queues unanswered commands.
// A new `sessionId` for a known project replaces the old slot and inherits its commands.

import type { Clock, Logger } from '@shared/common'
import type { AckRequest, BridgeCommand, LibraryPage } from '@shared/bridge/protocol'
import type { BridgeStatus, ConnectedEditor } from '@shared/domain/engine'

export interface BridgeHost {
  appVersion: string
  bundledPluginVersion: string
  minPluginVersion: string
  listLibrary(query: string, offset: number, limit: number, editor: ConnectedEditor | null): Promise<LibraryPage>
  readThumbnailPng(assetId: string): Promise<Uint8Array | null>
  requestDelivery(editor: ConnectedEditor, assetId: string, placeInScene: boolean): Promise<void>
}

export interface BridgeServerDeps {
  host: BridgeHost
  log: Logger
  clock: Clock
  discoveryDir: string
}

export type CreateBridgeServer = (deps: BridgeServerDeps) => BridgeServer

export type EditorDisconnectReason =
  | 'quit'
  /** no request for (poll window + grace) */
  | 'silent'
  | 'replaced'
  | 'stopped'

export interface SendCommandOptions {
  /** Withdraw the command and reject with `timeout` (`not_picked_up`) when no editor takes it in time. */
  pickupTimeoutMs?: number
}

export interface BridgeServerEvents {
  /** also fired on re-registration after a domain reload */
  editorConnected: (editor: ConnectedEditor) => void
  editorDisconnected: (editor: ConnectedEditor, reason: EditorDisconnectReason) => void
  editorState: (editor: ConnectedEditor) => void
  /** every ack, including `deferred` and late ones */
  ack: (editor: ConnectedEditor, ack: AckRequest) => void
  status: (status: BridgeStatus) => void
}

/** Called synchronously. After a throw the command stays queued, or the plugin sends its ack again. */
export interface BridgeImportLedger {
  handing(command: BridgeCommand, editor: ConnectedEditor): void
  answered(ack: AckRequest, editor: ConnectedEditor): void
}

export interface BridgeServer {
  /** Resolves with the actual port, a free one when the preferred port is busy. */
  start(preferredPort: number): Promise<number>
  stop(): Promise<void>
  status(): BridgeStatus
  editors(): ConnectedEditor[]
  /** Case- and separator-insensitive. */
  findEditorForProject(projectPath: string): ConnectedEditor | null
  /**
   * Resolves with the first terminal ack. Timeout 10 min by default, none while the last ack is `deferred`.
   * Rejects with `not_found`, `timeout` or `cancelled` (`details.reason`: stopped, quit, silent).
   */
  sendCommand(editorId: string, command: Omit<BridgeCommand, 'id'>, timeoutMs?: number, options?: SendCommandOptions): Promise<AckRequest>
  /** Resolves when the project's editor registers (again) and `predicate` holds. */
  waitForEditor(projectPath: string, predicate: (editor: ConnectedEditor) => boolean, timeoutMs: number): Promise<ConnectedEditor>
  pendingImports(projectPath: string): Array<{ commandId: string; deliveryId: string; manifestPath: string; handed: boolean; editorId: string }>
  /** Holds a command back; false when an editor already has it. */
  suspend(commandId: string): boolean
  resume(commandId: string): void
  withdraw(commandId: string, reason?: 'withdrawn' | 'folder_unsure'): boolean
  useImportLedger(ledger: BridgeImportLedger | null): void
  on<E extends keyof BridgeServerEvents>(event: E, listener: BridgeServerEvents[E]): () => void
}
