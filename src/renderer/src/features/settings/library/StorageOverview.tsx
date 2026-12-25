import { useCallback, useEffect, useRef, useState } from 'react'
import { Eraser, Trash2 } from 'lucide-react'
import type { StorageKey, StorageReport } from '@shared/ipc/contract'
import { ConfirmDialog } from '@/features/common'
import { useFormat, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { dropHistories } from '@/lib/history'
import { presentError } from '@/lib/present-error'
import { useSetting } from '@/stores'
import { Button, Input, Skeleton, toast } from '@/ui'
import { Group, Note, Row } from '../components/layout'
import { PathLine } from '../components/misc'

const ORDER: readonly StorageKey[] = ['library', 'data', 'logs', 'temp', 'profile', 'bridge']
const ERASE_WORD = 'ERASE'

export function StorageOverview() {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const root = useSetting((s) => s.libraryRoot)
  const [report, setReport] = useState<StorageReport | null>(null)
  const [failed, setFailed] = useState(false)
  const [sweeping, setSweeping] = useState(false)
  const [erasing, setErasing] = useState(false)
  const [typed, setTyped] = useState('')
  const latest = useRef(0)

  const load = useCallback(async () => {
    const mine = ++latest.current
    try {
      const next = await invoke('app:storage')
      // a large library measured before a move can answer last
      if (mine !== latest.current) return
      setReport(next)
      setFailed(false)
    } catch (thrown) {
      if (mine !== latest.current) return
      setFailed(true)
      presentError(thrown, { title: t('library.storage.failed') })
    }
  }, [t])
  useEffect(() => {
    void load()
  }, [load, root])

  const sweep = async (): Promise<void> => {
    setSweeping(true)
    try {
      const { freedBytes } = await invoke('app:clearScratch')
      toast.success(t('library.storage.sweptTitle'), { description: t('library.storage.swept', { bytes: f.bytes(freedBytes) }) })
      await load()
    } catch (thrown) {
      presentError(thrown, { title: t('library.storage.sweepFailed') })
    } finally {
      setSweeping(false)
    }
  }

  return (
    <Group title={t('library.storage.title')}>
      {report?.portable === true && (
        <Row>
          <Note>{t('library.storage.portable')}</Note>
        </Row>
      )}
      {report === null ? (
        <Row className="flex flex-col gap-2">{failed ? <Note className="text-warning">{t('library.storage.failed')}</Note> : <Skeleton className="h-16 w-full" />}</Row>
      ) : (
        <>
          {ORDER.map((key) => {
            const entry = report.locations.find((location) => location.key === key)
            if (entry === undefined) return null
            return (
              <Row key={key} className="flex flex-col gap-1">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm text-fg">{t(`library.storage.place.${key}.name`)}</span>
                  <span className="text-xs text-subtle tabular-nums">
                    {entry.exists ? t('library.storage.size', { bytes: f.bytes(entry.bytes), count: entry.files }) : t('library.storage.absent')}
                  </span>
                </div>
                <PathLine path={entry.path} revealPath={entry.exists ? entry.path : null} />
                <Note>{t(`library.storage.place.${key}.what`)}</Note>
              </Row>
            )
          })}
          <Row className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted">{t('library.storage.total', { bytes: f.bytes(report.locations.reduce((sum, entry) => sum + entry.bytes, 0)) })}</span>
            <span className="flex-1" />
            <Button size="sm" variant="secondary" leadingIcon={<Eraser aria-hidden />} loading={sweeping} onClick={() => void sweep()}>
              {t('library.storage.sweep')}
            </Button>
            <ConfirmDialog
              tone="danger"
              size="lg"
              title={t('library.storage.erase.title')}
              description={t('library.storage.erase.body')}
              confirmLabel={t('library.storage.erase.confirm')}
              onOpenChange={(open) => !open && setTyped('')}
              trigger={
                <Button size="sm" variant="ghost" className="text-danger live:hover:bg-danger/15 live:hover:text-danger [&_svg]:text-danger" leadingIcon={<Trash2 aria-hidden />}>
                  {t('library.storage.erase.button')}
                </Button>
              }
              onConfirm={async () => {
                if (typed.trim().toUpperCase() !== ERASE_WORD) {
                  toast.error(t('library.storage.erase.typeExactly', { word: ERASE_WORD }))
                  throw new Error('not confirmed')
                }
                setErasing(true)
                try {
                  await invoke('app:eraseAllData', { confirm: 'ERASE' })
                  dropHistories()
                } catch (thrown) {
                  setErasing(false)
                  presentError(thrown, { title: t('library.storage.erase.failed') })
                  throw thrown
                }
              }}
            >
              <div className="flex flex-col gap-2">
                <ul className="list-disc pl-5 text-sm text-muted">
                  {ORDER.map((key) => (
                    <li key={key}>{t(`library.storage.place.${key}.name`)}</li>
                  ))}
                </ul>
                <label className="flex flex-col gap-1 text-sm text-fg">
                  {t('library.storage.erase.typeToConfirm', { word: ERASE_WORD })}
                  <Input value={typed} aria-disabled={erasing || undefined} onChange={(event) => setTyped(event.target.value)} />
                </label>
              </div>
            </ConfirmDialog>
          </Row>
        </>
      )}
    </Group>
  )
}
