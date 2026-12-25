// Files and folders in the scratch folder that running work still needs; `clearScratch` leaves them alone.
import path from 'node:path'

export interface ScratchHolds {
  /** Protects `target` (absolute) until the returned function is called. Waits while a sweep runs. */
  hold(target: string): Promise<() => void>
  held(): string[]
  exclusive<T>(sweep: () => Promise<T>): Promise<T>
}

export function comparablePath(target: string): string {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function createScratchHolds(): ScratchHolds {
  const holds = new Map<string, { path: string; count: number }>()
  let pending = 0
  let tail: Promise<void> = Promise.resolve()
  const idle = async (): Promise<void> => {
    while (pending > 0) await tail
  }
  return {
    async hold(target) {
      await idle()
      const key = comparablePath(target)
      const entry = holds.get(key) ?? { path: path.resolve(target), count: 0 }
      entry.count++
      holds.set(key, entry)
      let released = false
      return () => {
        if (released) return
        released = true
        entry.count--
        if (entry.count === 0) holds.delete(key)
      }
    },
    held: () => [...holds.values()].map((entry) => entry.path),
    async exclusive(sweep) {
      pending++
      const running = tail.then(sweep)
      tail = running.then(
        () => undefined,
        () => undefined
      )
      try {
        return await running
      } finally {
        pending--
      }
    }
  }
}
