// Engine names the library would assign now (`library:availableSlugs`): taken names get a number (MuTong → MuTong01).
// Asked again when the library or the running tasks change. The commit numbers again.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isJobSettled } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import type { AvailableSlug } from '@shared/ipc/contract'
import { useIpcEvent } from '@/hooks'
import { invoke } from '@/ipc/client'
import { useJobsStore } from '@/stores'

const WISHES_MAX = 256
const DEBOUNCE_MS = 160

export interface SlugAnswers {
  /** One per wish, in order; null = unknown. */
  answers: ReadonlyArray<AvailableSlug | null>
  /** The wishes changed and have no answer yet. */
  pending: boolean
  /** Resolves when no question is open, repeated ones after a library change included. */
  settled: () => Promise<void>
}

function tasksOnTheWay(jobs: Record<string, Job>): string {
  const ids: string[] = []
  for (const job of Object.values(jobs)) if (!isJobSettled(job.status) && job.assetId === null) ids.push(job.id)
  return ids.sort().join(',')
}

interface Answered {
  wishesKey: string | null
  byKey: ReadonlyMap<string, { wish: string; slug: AvailableSlug }>
}

/** `keys` name the item of each wish (batch row, picture), default is the position. */
export function useAvailableSlugs(wishes: readonly string[], keys?: readonly string[]): SlugAnswers {
  const asked = wishes.slice(0, WISHES_MAX)
  const wishesKey = asked.length === 0 ? null : JSON.stringify(asked)
  const keyOf = (index: number): string => keys?.[index] ?? String(index)
  const [answered, setAnswered] = useState<Answered | null>(null)
  const [libraryRevision, setLibraryRevision] = useState(0)
  useIpcEvent('library:changed', (change) => {
    // thumbnails do not affect names
    if (change.reason !== 'thumbnail') setLibraryRevision((value) => value + 1)
  })
  const tasks = useJobsStore((state) => tasksOnTheWay(state.jobs))
  const question = wishesKey === null ? null : `${wishesKey}|${libraryRevision}|${tasks}`
  const [shown, setShown] = useState<string | null>(null)

  const latest = useRef({ wishes: asked, keyOf })
  latest.current = { wishes: asked, keyOf }
  /** Wishes of the previous question, to tell typing from a library change. */
  const lastWishes = useRef<string | null>(null)

  useEffect(() => {
    if (question === null) return
    let stale = false
    // debounce typing only
    const delay = lastWishes.current === null || lastWishes.current === wishesKey ? 0 : DEBOUNCE_MS
    lastWishes.current = wishesKey
    const timer = setTimeout(() => {
      const now = latest.current
      invoke('library:availableSlugs', { wishes: [...now.wishes] }).then(
        ({ slugs }) => {
          if (stale) return
          const byKey = new Map<string, { wish: string; slug: AvailableSlug }>()
          now.wishes.forEach((wish, index) => {
            const slug = slugs[index]
            if (slug !== undefined) byKey.set(now.keyOf(index), { wish, slug })
          })
          setAnswered({ wishesKey, byKey })
          setShown(question)
        },
        () => {
          if (stale) return
          setAnswered({ wishesKey, byKey: new Map() })
          setShown(question)
        }
      )
    }, delay)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [question])

  const asking = question !== null && shown !== question
  const pending = asking && answered?.wishesKey !== wishesKey
  const waiters = useRef<Array<() => void>>([])
  const askingNow = useRef(asking)
  askingNow.current = asking
  useEffect(() => {
    if (asking) return
    const waiting = waiters.current
    waiters.current = []
    for (const resolve of waiting) resolve()
  }, [asking])
  // resolve waiting callers on unmount
  useEffect(
    () => () => {
      const waiting = waiters.current
      waiters.current = []
      for (const resolve of waiting) resolve()
    },
    []
  )
  const settled = useCallback(
    (): Promise<void> =>
      askingNow.current
        ? new Promise<void>((resolve) => {
            waiters.current.push(resolve)
          })
        : Promise.resolve(),
    []
  )

  const keysKey = keys === undefined ? null : keys.join('\u0001')
  const answers = useMemo<ReadonlyArray<AvailableSlug | null>>(() => {
    if (wishesKey === null) return []
    return asked.map((wish, index) => {
      const known = answered?.byKey.get(keyOf(index))
      return known !== undefined && known.wish === wish ? known.slug : null
    })
  }, [wishesKey, keysKey, answered])

  return { answers, pending, settled }
}
