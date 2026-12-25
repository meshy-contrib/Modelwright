import { app } from 'electron'

const DISABLE_QUIC = 'disable-quic'

/** QUIC off, set before `ready`. After a QUIC protocol error Chromium re-sends over TCP, billed POSTs included. */
export function applyNetSwitches(): void {
  if (app.isReady()) return
  app.commandLine.appendSwitch(DISABLE_QUIC)
}

export function quicDisabled(): boolean {
  return app.commandLine.hasSwitch(DISABLE_QUIC)
}
