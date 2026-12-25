import { Component, useState } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { Copy, RotateCw, TriangleAlert } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { logToMain } from '@/stores'
import { Button } from '@/ui'

export interface ErrorBoundaryProps {
  children: ReactNode
  fallback: (error: Error) => ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

function toError(thrown: unknown): Error {
  return thrown instanceof Error ? thrown : new Error(typeof thrown === 'string' ? thrown : 'Unknown render error')
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(thrown: unknown): ErrorBoundaryState {
    return { error: toError(thrown) }
  }

  override componentDidCatch(thrown: unknown, info: ErrorInfo): void {
    const error = toError(thrown)
    console.error('[shell] render error', error, info.componentStack)
    logToMain('error', 'renderer', `${error.stack ?? error.message}\n${info.componentStack ?? ''}`)
  }

  override render(): ReactNode {
    const { error } = this.state
    return error === null ? this.props.children : this.props.fallback(error)
  }
}

function errorReport(error: Error): string {
  const stack = error.stack ?? ''
  // V8 stacks start with "Name: message", stripped stacks may not
  return stack.includes(error.message) ? stack : `${error.name}: ${error.message}\n${stack}`.trim()
}

export interface ErrorPanelProps {
  title: ReactNode
  description: ReactNode
  error: Error
  actions: ReactNode
}

export function ErrorPanel({ title, description, error, actions }: ErrorPanelProps) {
  const { t } = useTranslation('shell')
  const [copied, setCopied] = useState(false)
  const report = errorReport(error)
  const copy = (): void => {
    navigator.clipboard.writeText(report).then(
      () => setCopied(true),
      () => setCopied(false)
    )
  }
  return (
    <div role="alert" className="flex w-full max-w-[560px] flex-col gap-4">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-danger/14 text-danger">
          <TriangleAlert aria-hidden className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-lg font-semibold text-fg">{title}</h1>
          <p className="text-base text-muted">{description}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-[54px]">{actions}</div>
      <div className="flex flex-col gap-1.5 pl-[54px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-subtle">{t('crash.details')}</span>
          <Button size="sm" variant="ghost" leadingIcon={<Copy aria-hidden />} onClick={copy}>
            {t(copied ? 'crash.copied' : 'crash.copy')}
          </Button>
        </div>
        <pre data-selectable className="max-h-48 overflow-auto rounded-md border border-line bg-raised px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted">
          {report}
        </pre>
      </div>
    </div>
  )
}

/** Fallback of the outermost boundary; needs neither stores nor the router. */
export function CrashScreen({ error }: { error: Error }) {
  const { t } = useTranslation('shell')
  return (
    <div className="flex h-full flex-col bg-surface text-fg">
      <div className="app-drag h-11 shrink-0" />
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-8">
        <ErrorPanel
          title={t('crash.title')}
          description={t('crash.description')}
          error={error}
          actions={
            <Button variant="primary" leadingIcon={<RotateCw aria-hidden />} onClick={() => window.location.reload()}>
              {t('crash.reload')}
            </Button>
          }
        />
      </div>
    </div>
  )
}
