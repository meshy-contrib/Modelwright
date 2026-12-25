// The lock is keyed on userData: request it after `configureUserData()`.

import { app } from 'electron'

export function acquireSingleInstanceLock(onSecondInstance: () => void): boolean {
  if (!app.requestSingleInstanceLock()) return false
  app.on('second-instance', () => onSecondInstance())
  return true
}
