// Both hooks drop the outcome of a call that was superseded or whose component unmounted.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { DependencyList } from 'react'
import type { AppError } from '@shared/common'
import { asAppError } from '@/lib/errors'

export type AsyncStatus = 'idle' | 'loading' | 'success' | 'error'

export interface AsyncState<T> {
  data: T | undefined
  error: AppError | null
  loading: boolean
  status: AsyncStatus
  retry: () => void
}

export interface UseAsyncOptions {
  enabled?: boolean
  resetOnChange?: boolean
}

/** Runs `fn` on mount and when `deps` change; `signal` aborts on a change or unmount. */
export function useAsync<T>(fn: (signal: AbortSignal) => Promise<T>, deps: DependencyList, options: UseAsyncOptions = {}): AsyncState<T> {
  const { enabled = true, resetOnChange = false } = options
  const [state, setState] = useState<{ data: T | undefined; error: AppError | null; status: AsyncStatus }>({
    data: undefined,
    error: null,
    status: enabled ? 'loading' : 'idle'
  })
  const [attempt, setAttempt] = useState(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    if (!enabled) {
      setState((previous) => (previous.status === 'idle' ? previous : { data: resetOnChange ? undefined : previous.data, error: null, status: 'idle' }))
      return
    }
    const controller = new AbortController()
    setState((previous) => ({ data: resetOnChange ? undefined : previous.data, error: null, status: 'loading' }))
    fnRef.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data, error: null, status: 'success' })
      },
      (thrown: unknown) => {
        if (!controller.signal.aborted) setState((previous) => ({ data: previous.data, error: asAppError(thrown), status: 'error' }))
      }
    )
    return () => controller.abort()
    // The caller's deps decide when to re-run.
  }, [...deps, enabled, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { data: state.data, error: state.error, loading: state.status === 'loading', status: state.status, retry }
}

export interface AsyncAction<A extends unknown[], T> {
  /** Resolves with `undefined` on failure: `const job = await create.run(request); if (job) …` */
  run: (...args: A) => Promise<T | undefined>
  loading: boolean
  error: AppError | null
  reset: () => void
}

export interface UseAsyncCallbackOptions<T> {
  onSuccess?: (result: T) => void
  onError?: (error: AppError) => void
}

export function useAsyncCallback<A extends unknown[], T>(
  fn: (...args: A) => Promise<T>,
  options: UseAsyncCallbackOptions<T> = {}
): AsyncAction<A, T> {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<AppError | null>(null)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const optionsRef = useRef(options)
  optionsRef.current = options
  const call = useRef(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = useCallback(async (...args: A): Promise<T | undefined> => {
    const mine = ++call.current
    setLoading(true)
    setError(null)
    try {
      const result = await fnRef.current(...args)
      if (mounted.current && mine === call.current) {
        setLoading(false)
        optionsRef.current.onSuccess?.(result)
      }
      return result
    } catch (thrown) {
      const appError = asAppError(thrown)
      if (mounted.current && mine === call.current) {
        setLoading(false)
        setError(appError)
        optionsRef.current.onError?.(appError)
      }
      return undefined
    }
  }, [])

  const reset = useCallback(() => setError(null), [])
  return { run, loading, error, reset }
}
