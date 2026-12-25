import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Logger } from '@shared/common'

export interface LogLine {
  level: 'debug' | 'info' | 'warn' | 'error'
  scope: string
  message: string
  data: unknown
}

export function testLogger(): Logger & { lines: LogLine[] } {
  const lines: LogLine[] = []
  const make = (scope: string): Logger => ({
    debug: (message, data) => void lines.push({ level: 'debug', scope, message, data }),
    info: (message, data) => void lines.push({ level: 'info', scope, message, data }),
    warn: (message, data) => void lines.push({ level: 'warn', scope, message, data }),
    error: (message, data) => void lines.push({ level: 'error', scope, message, data }),
    child: (child) => make(scope ? `${scope}:${child}` : child)
  })
  return Object.assign(make(''), { lines })
}

export function tempDirs(prefix: string): { make(): string; cleanup(): void } {
  const made: string[] = []
  return {
    make: () => {
      const dir = mkdtempSync(path.join(tmpdir(), prefix))
      made.push(dir)
      return dir
    },
    cleanup: () => {
      for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  }
}

