// Call before the app's `ready` event.

import { app } from 'electron'

/** Prefers the discrete GPU on laptops. `--safe-mode` turns hardware acceleration off. */
export function applyGpuSwitches(): { safeMode: boolean } {
  const safeMode = process.argv.includes('--safe-mode')
  if (safeMode) app.disableHardwareAcceleration()
  else app.commandLine.appendSwitch('force_high_performance_gpu')
  return { safeMode }
}
