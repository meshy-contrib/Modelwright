// electron-log writing `<logs>/main.log`, rotated at 5 MB into main.old.log.

import log from 'electron-log/main'
import path from 'node:path'
import type { Logger } from '@shared/common'
import { redact } from './redact'

export interface LoggingOptions {
  logsDir: string
  isDev: boolean
}

let initialised = false

export function initLogging(options: LoggingOptions): void {
  log.transports.file.resolvePathFn = () => path.join(options.logsDir, 'main.log')
  log.transports.file.maxSize = 5 * 1024 * 1024
  log.transports.file.level = options.isDev ? 'debug' : 'info'
  log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}'
  // a packaged Windows GUI app has no console
  log.transports.console.level = options.isDev ? 'debug' : false
  if (!initialised) {
    log.hooks.push((message) => {
      message.data = message.data.map((item: unknown) => redact(item))
      return message
    })
    initialised = true
  }
}

export function createLogger(scope = 'main'): Logger {
  const write = (level: 'debug' | 'info' | 'warn' | 'error', message: string, data: unknown): void => {
    const line = `[${scope}] ${message}`
    if (data === undefined) log[level](line)
    else log[level](line, data)
  }
  return {
    debug: (message, data) => write('debug', message, data),
    info: (message, data) => write('info', message, data),
    warn: (message, data) => write('warn', message, data),
    error: (message, data) => write('error', message, data),
    child: (child) => createLogger(`${scope}:${child}`)
  }
}

/** Replaces the modal error box Electron shows for an uncaught exception in main. */
export function installProcessErrorLogging(logger: Logger): void {
  process.on('uncaughtException', (error) => logger.error('uncaught exception', error))
  process.on('unhandledRejection', (reason) => logger.error('unhandled promise rejection', reason))
}
