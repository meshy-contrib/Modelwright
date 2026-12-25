import type { SecretSlot, SecretStatus } from '@shared/domain/settings'

export interface SecretReader {
  /** null = absent, or not decryptable on this machine or account */
  get(slot: SecretSlot): Promise<string | null>
}

export interface SecretMeta {
  /** null = untested */
  valid: boolean | null
  lastTestedAt: string | null
  region: string | null
}

export interface SecretStore extends SecretReader {
  /** Throws `AppFailure` `unsupported` without OS encryption. Resets `valid`. */
  set(slot: SecretSlot, value: string): Promise<SecretStatus>
  delete(slot: SecretSlot): Promise<void>
  setMeta(slot: SecretSlot, meta: Partial<SecretMeta>): Promise<SecretStatus>
  status(): Promise<SecretStatus[]>
  statusOf(slot: SecretSlot): Promise<SecretStatus>
  onChanged(listener: (status: SecretStatus[]) => void): () => void
}
