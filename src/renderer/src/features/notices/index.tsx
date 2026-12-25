// 最近更新与公告: opens once after start when something is unread, and from the 公告 button. State in localStorage.

import { useEffect, useMemo, useRef } from 'react'
import { Megaphone } from 'lucide-react'
import { create } from 'zustand'
import { currentNotices, daysUntilEffect } from '@shared/data/notices'
import type { Notice } from '@shared/data/notices'
import { useLocale, useText, useTranslation } from '@/i18n'
import { readStored, writeStored } from '@/lib/storage'
import { useAppInfo } from '@/stores'
import { Badge, Button, Checkbox, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, Tooltip, cn } from '@/ui'

const STORAGE_KEY = 'm3d.notices'

interface Remembered {
  seen: string[]
  autoShow: boolean
}

function readRemembered(): Remembered {
  const stored = readStored(STORAGE_KEY) as Partial<Remembered> | null
  return {
    seen: Array.isArray(stored?.seen) ? stored.seen.filter((id): id is string => typeof id === 'string') : [],
    autoShow: stored?.autoShow !== false
  }
}

const remember = (value: Remembered): void => writeStored(STORAGE_KEY, value)

/** ISO date in local time. */
function localDay(ms: number): string {
  const now = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

interface NoticesState extends Remembered {
  open: boolean
  readAt: number
  checked: boolean
  show: () => void
  close: (shown: readonly string[]) => void
  setAutoShow: (autoShow: boolean) => void
  markChecked: () => void
  refresh: () => void
}

const useNoticesStore = create<NoticesState>((set, get) => ({
  ...readRemembered(),
  open: false,
  readAt: Date.now(),
  checked: false,
  show: () => set({ open: true, readAt: Date.now() }),
  close: (shown) => {
    const seen = [...new Set([...get().seen, ...shown])]
    remember({ seen, autoShow: get().autoShow })
    set({ open: false, seen })
  },
  setAutoShow: (autoShow) => {
    remember({ seen: get().seen, autoShow })
    set({ autoShow })
  },
  markChecked: () => set({ checked: true }),
  refresh: () => set({ readAt: Date.now() })
}))

function useNotices(): { notices: Notice[]; unread: number; today: string } {
  const seen = useNoticesStore((s) => s.seen)
  const readAt = useNoticesStore((s) => s.readAt)
  return useMemo(() => {
    const today = localDay(readAt)
    const notices = currentNotices(today)
    return { notices, unread: notices.filter((n) => !seen.includes(n.id)).length, today }
  }, [seen, readAt])
}

export function useNoticesAtStart(): void {
  const info = useAppInfo()
  const { unread } = useNotices()
  useEffect(() => {
    const again = (): void => {
      if (document.visibilityState === 'visible') useNoticesStore.getState().refresh()
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [])
  useEffect(() => {
    const state = useNoticesStore.getState()
    if (info === null || state.checked) return
    state.markChecked()
    if (!state.autoShow || unread === 0) return
    state.show()
  }, [info, unread])
}

export function NoticesButton() {
  const { t } = useTranslation('shell')
  const { unread } = useNotices()
  const show = useNoticesStore((s) => s.show)
  return (
    <Tooltip content={t('notices.button')} side="bottom" align="end">
      <Button variant="ghost" size="sm" className="app-no-drag gap-1.5 px-2" leadingIcon={<Megaphone aria-hidden />} aria-haspopup="dialog" onClick={show}>
        {t('notices.short')}
        {unread > 0 && (
          <Badge appearance="solid" tone="accent" pill size="sm" className="min-w-4 justify-center tabular-nums" aria-label={t('notices.unread', { count: unread })}>
            {unread > 99 ? '99+' : unread}
          </Badge>
        )}
      </Button>
    </Tooltip>
  )
}

export function useNoticesPreference(): { autoShow: boolean; setAutoShow: (on: boolean) => void; show: () => void } {
  const autoShow = useNoticesStore((s) => s.autoShow)
  const setAutoShow = useNoticesStore((s) => s.setAutoShow)
  const show = useNoticesStore((s) => s.show)
  return { autoShow, setAutoShow, show }
}

function useDateText(): (iso: string) => string {
  const locale = useLocale()
  return (iso) => {
    const [y, m, d] = iso.split('-').map(Number)
    if (y === undefined || m === undefined || d === undefined) return iso
    const tag = locale === 'zh-CN' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-GB'
    return new Intl.DateTimeFormat(tag, { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(y, m - 1, d))
  }
}

function NoticeItem({ notice, unread, today }: { notice: Notice; unread: boolean; today: string }) {
  const { t } = useTranslation('shell')
  const text = useText()
  const date = useDateText()
  const effective = notice.effective
  const days = daysUntilEffect(notice, today)
  return (
    <li className={cn('flex flex-col gap-1.5 rounded-md border px-4 py-3', unread ? 'border-line-strong bg-raised' : 'border-line')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {notice.source !== null && (
          <Badge tone="neutral" appearance="outline" size="sm">
            {text(notice.source)}
          </Badge>
        )}
        <span className="font-medium text-fg">{text(notice.title)}</span>
        {effective !== undefined && days !== null && (
          <Badge tone={days <= 14 ? 'warning' : 'info'} appearance="soft" size="sm">
            {days <= 0 ? t('notices.effectivePast', { date: date(effective) }) : t('notices.effective', { date: date(effective) })}
          </Badge>
        )}
        {notice.source === null && <span className="text-sm text-muted tabular-nums">{date(notice.published)}</span>}
      </div>
      <ul className="flex flex-col gap-1 text-base leading-relaxed text-muted">
        {notice.lines.map((line, index) => (
          <li key={index} className={notice.lines.length > 1 ? 'list-disc ml-4.5' : undefined}>
            {text(line)}
          </li>
        ))}
      </ul>
    </li>
  )
}

export function NoticesDialog() {
  const { t } = useTranslation('shell')
  const open = useNoticesStore((s) => s.open)
  const seen = useNoticesStore((s) => s.seen)
  const autoShow = useNoticesStore((s) => s.autoShow)
  const close = useNoticesStore((s) => s.close)
  const setAutoShow = useNoticesStore((s) => s.setAutoShow)
  const { notices, today } = useNotices()
  const providers = notices.filter((n) => n.source !== null)
  const updates = notices.filter((n) => n.source === null)
  const shown = notices.map((n) => n.id)
  const ok = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close(shown))}>
      <DialogContent
        size="lg"
        className="max-h-[85vh]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ok.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('notices.title')}</DialogTitle>
        </DialogHeader>
        <DialogBody tabIndex={0} className="flex flex-col gap-5 pb-3 focus-visible:-outline-offset-2">
          {notices.length === 0 && <p className="text-base text-muted">{t('notices.empty')}</p>}
          {updates.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold tracking-wide text-muted uppercase">{t('notices.updates')}</h3>
              <ul className="flex flex-col gap-2">
                {updates.map((n) => (
                  <NoticeItem key={n.id} notice={n} unread={!seen.includes(n.id)} today={today} />
                ))}
              </ul>
            </section>
          )}
          {providers.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold tracking-wide text-muted uppercase">{t('notices.providers')}</h3>
              <ul className="flex flex-col gap-2">
                {providers.map((n) => (
                  <NoticeItem key={n.id} notice={n} unread={!seen.includes(n.id)} today={today} />
                ))}
              </ul>
            </section>
          )}
        </DialogBody>
        <DialogFooter className="justify-between">
          <Checkbox label={t('notices.autoShow')} checked={autoShow} onCheckedChange={(next) => setAutoShow(next === true)} />
          <Button ref={ok} onClick={() => close(shown)}>
            {t('notices.ok')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
