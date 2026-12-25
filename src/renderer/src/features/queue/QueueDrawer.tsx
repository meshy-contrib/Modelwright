import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { ErrorCallout } from '@/features/common'
import { useNow } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { useJobCounts, useJobList, useJobsStore, useUiStore } from '@/stores'
import { useQueueGroups } from '@/stores/jobs'
import { Button, Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, EmptyState, Section, Skeleton, Tooltip } from '@/ui'
import { BatchGroup } from './BatchGroup'
import { JobRow } from './JobRow'
import { useJobActions } from './actions'
import { buildQueue } from './model'
import { waitCountsDown } from './wait'

/** "2 个进行中 · 1 个排队 · 1 个待处理" */
function useQueueSummary(): string {
  const { t } = useTranslation('queue')
  const f = useFormat()
  const counts = useJobCounts()
  const n = (count: number): { count: number; formatted: string } => ({ count, formatted: f.number(count) })
  const parts: string[] = []
  if (counts.attention > 0) parts.push(t('summary.attention', n(counts.attention)))
  if (counts.running > 0) parts.push(t('summary.running', n(counts.running)))
  if (counts.queued > 0) parts.push(t('summary.queued', n(counts.queued)))
  if (counts.held > 0) parts.push(t('summary.held', n(counts.held)))
  if (parts.length === 0) parts.push(t('summary.idle'))
  const finished = counts.succeeded + counts.failed + counts.cancelled
  if (finished > 0) parts.push(t('summary.finished', n(finished)))
  return parts.join(' · ')
}

function QueueList() {
  const { t } = useTranslation('queue')
  const jobs = useJobList()
  const batches = useQueueGroups()
  const status = useJobsStore((s) => s.status)
  const error = useJobsStore((s) => s.error)
  const focusJobId = useUiStore((s) => s.queueFocusJobId)
  const clearFocus = useUiStore((s) => s.clearQueueFocus)
  const { clearFinished, clearing } = useJobActions()
  const sections = useMemo(() => buildQueue(jobs, batches), [jobs, batches])
  const ticking = jobs.some((job) => job.status === 'running' || waitCountsDown(job))
  const now = useNow(1000, ticking)

  if (status === 'error' && error !== null) {
    return (
      <div className="p-3">
        <ErrorCallout title={t('loadFailed')} error={error} onRetry={() => void useJobsStore.getState().load()} />
      </div>
    )
  }
  if (status !== 'ready') {
    return (
      <div className="flex flex-col gap-2 p-3" aria-busy>
        <Skeleton className="h-[84px] rounded-md" />
        <Skeleton className="h-[84px] rounded-md" />
        <Skeleton className="h-[84px] rounded-md" />
      </div>
    )
  }
  if (jobs.length === 0) {
    return <EmptyState className="h-full" icon={<ListChecks aria-hidden />} title={t('empty.title')} description={t('empty.description')} />
  }

  return (
    <>
      {sections.map((section) => (
        <Section
          key={section.group}
          title={t(`group.${section.group}`)}
          contentClassName="flex flex-col gap-2 px-3 pt-0 pb-3"
          actions={
            section.group === 'finished' ? (
              <Tooltip content={t('clearFinishedHint')} side="left">
                <Button size="sm" variant="ghost" loading={clearing} onClick={clearFinished}>
                  {t('clearFinished')}
                </Button>
              </Tooltip>
            ) : undefined
          }
        >
          {section.entries.map((entry) =>
            entry.kind === 'job' ? (
              <JobRow
                key={entry.key}
                job={entry.job}
                now={entry.job.status === 'running' || waitCountsDown(entry.job) ? now : 0}
                focused={entry.job.id === focusJobId}
                onFocused={clearFocus}
              />
            ) : (
              <BatchGroup
                key={entry.key}
                batchId={entry.batchId}
                kind={entry.groupKind}
                batch={entry.batch}
                jobs={entry.jobs}
                group={section.group}
                now={now}
                focusJobId={focusJobId}
                onFocused={clearFocus}
              />
            )
          )}
        </Section>
      ))}
    </>
  )
}

/** Not modal: the page behind stays usable. Needs <JobActionsProvider> above it. */
export function QueueDrawer() {
  const { t } = useTranslation('queue')
  const { t: tc } = useTranslation('common')
  const open = useUiStore((s) => s.queueOpen)
  const close = useUiStore((s) => s.closeQueue)
  const summary = useQueueSummary()
  const content = useRef<HTMLDivElement>(null)
  // the portal mounts one render after `open`
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const attach = useCallback((element: HTMLDivElement | null) => {
    content.current = element
    setPanel(element)
  }, [])
  const closedByKeyboard = useRef(false)

  const onOpenChange = useCallback(
    (next: boolean) => {
      if (!next) close()
    },
    [close]
  )

  // When the focused control disappears, focus falls to <body>, where Escape does not reach the panel.
  useEffect(() => {
    if (panel === null) return
    /** Focus is in the panel, or in a layer opened from it (menu, dialog). */
    let ours = panel.contains(document.activeElement)
    let last: Element | null = ours ? document.activeElement : null
    const follow = (event: Event): void => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (panel.contains(target)) ours = true
      else if (target.closest('[data-app-shell]') !== null) ours = false
      if (event.type === 'focusin') last = target
    }
    const lost = new MutationObserver(() => {
      if (!ours || last === null || last.isConnected) return
      const active = document.activeElement
      // a closing layer returns focus to its control a moment later
      if (active === null || active === document.body) panel.focus({ preventScroll: true })
    })
    document.addEventListener('focusin', follow)
    document.addEventListener('pointerdown', follow, true)
    lost.observe(panel, { childList: true, subtree: true })
    lost.observe(document.body, { childList: true })
    return () => {
      document.removeEventListener('focusin', follow)
      document.removeEventListener('pointerdown', follow, true)
      lost.disconnect()
    }
  }, [panel])

  return (
    <Drawer open={open} onOpenChange={onOpenChange} modal={false}>
      <DrawerContent
        ref={attach}
        overlay={false}
        persistent
        size="md"
        closeLabel={tc('action.close')}
        // below the top bar: the caption buttons are painted over the corner
        className="app-no-drag top-11 shadow-popover"
        data-queue-drawer
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          content.current?.focus()
        }}
        onEscapeKeyDown={(event) => {
          if (content.current?.contains(document.activeElement)) closedByKeyboard.current = true
          else event.preventDefault()
        }}
        // an open tooltip takes the first Escape for itself
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          if (!(event.target instanceof Node) || content.current?.contains(event.target) !== true) return
          closedByKeyboard.current = true
          close()
        }}
        // No Radix trigger here: focus returns to the queue button after a keyboard close.
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (closedByKeyboard.current) document.querySelector<HTMLElement>('[data-queue-toggle]')?.focus()
          closedByKeyboard.current = false
        }}
      >
        <DrawerHeader>
          <DrawerTitle>{t('title')}</DrawerTitle>
          <DrawerDescription>{summary}</DrawerDescription>
        </DrawerHeader>
        <DrawerBody className="p-0">
          <QueueList />
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  )
}
