import type { IpcHandlerTable } from '../router'
import { appHandlers } from './app'
import { engineHandlers } from './engine'
import { imagesHandlers } from './images'
import { jobsHandlers } from './jobs'
import { libraryHandlers } from './library'
import { netHandlers } from './net'
import { preflightHandlers } from './preflight'
import { presetsHandlers } from './presets'
import { promptHandlers } from './prompt'
import { providersHandlers } from './providers'
import { secretsHandlers } from './secrets'
import { settingsHandlers } from './settings'

export const ipcHandlers: IpcHandlerTable = {
  ...appHandlers,
  ...settingsHandlers,
  ...secretsHandlers,
  ...netHandlers,
  ...providersHandlers,
  ...presetsHandlers,
  ...preflightHandlers,
  ...imagesHandlers,
  ...promptHandlers,
  ...jobsHandlers,
  ...libraryHandlers,
  ...engineHandlers
}
