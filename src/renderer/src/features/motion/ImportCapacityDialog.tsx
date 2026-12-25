// Asks which clips to keep when an import goes past IMPORTED_MAX.
import { useMemo, useState } from 'react'
import { IMPORTED_MAX } from '@shared/motion/recipe'
import type { ImportedClip } from '@shared/motion/recipe'
import { useTranslation } from '@/i18n'
import { Button, Checkbox, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui'
import { mergeChosen } from './importNames'
import type { CapacityChoice, ImportMode } from './importNames'

export interface CapacityAsk {
  existing: ImportedClip[]
  incoming: ImportedClip[]
  mode: ImportMode
}

export function ImportCapacityDialog({ ask, onDone }: { ask: CapacityAsk; onDone: (choice: CapacityChoice | null) => void }) {
  const { t } = useTranslation('workspace')
  const [dropped, setDropped] = useState<ReadonlySet<string>>(() => new Set())
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(ask.incoming.map((clip) => clip.id)))
  const merge = useMemo(() => mergeChosen(ask.existing, ask.incoming, ask.mode, { dropped, chosen }), [ask, dropped, chosen])
  const replaced = new Set(merge.replaced.map((clip) => clip.id))
  const total = merge.imported.length
  const excess = Math.max(0, total - IMPORTED_MAX)
  const noneChosen = chosen.size === 0
  const toggle = (set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> => {
    const next = new Set(set)
    if (on) next.add(id)
    else next.delete(id)
    return next
  }
  const row = (clip: ImportedClip, kind: 'existing' | 'incoming') => {
    const isReplaced = kind === 'existing' && replaced.has(clip.id)
    const checked = kind === 'existing' ? !dropped.has(clip.id) && !isReplaced : chosen.has(clip.id)
    return (
      <li key={`${kind}:${clip.id}`}>
        <Checkbox
          checked={checked}
          disabled={isReplaced}
          onCheckedChange={(value) => (kind === 'existing' ? setDropped((set) => toggle(set, clip.id, value !== true)) : setChosen((set) => toggle(set, clip.id, value === true)))}
          label={clip.name}
          description={isReplaced ? t('motion.capacity.replaced') : clip.source}
        />
      </li>
    )
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onDone(null)}>
      <DialogContent size="md" className="app-no-drag">
        <DialogHeader>
          <DialogTitle>{t('motion.capacity.title', { max: IMPORTED_MAX })}</DialogTitle>
          <DialogDescription>{t('motion.capacity.description', { max: IMPORTED_MAX, total: mergeChosen(ask.existing, ask.incoming, ask.mode, { dropped: new Set(), chosen: new Set(ask.incoming.map((clip) => clip.id)) }).imported.length })}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {ask.existing.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-fg">{t('motion.capacity.existing')}</p>
              <ul className="flex flex-col gap-1.5">{ask.existing.map((clip) => row(clip, 'existing'))}</ul>
            </section>
          )}
          <section className="flex flex-col gap-1.5">
            <p className="text-sm font-medium text-fg">{t('motion.capacity.incoming')}</p>
            <ul className="flex flex-col gap-1.5">{ask.incoming.map((clip) => row(clip, 'incoming'))}</ul>
          </section>
        </DialogBody>
        <DialogFooter className="justify-between">
          <span className={excess > 0 || noneChosen ? 'text-sm text-warning' : 'text-sm text-muted'}>
            {noneChosen ? t('motion.capacity.noneChosen') : excess > 0 ? t('motion.capacity.excess', { excess }) : t('motion.capacity.total', { total, max: IMPORTED_MAX })}
          </span>
          <span className="flex gap-2">
            <Button variant="secondary" onClick={() => onDone(null)}>
              {t('motion.capacity.cancel')}
            </Button>
            <Button variant="primary" disabled={excess > 0 || noneChosen} onClick={() => onDone({ dropped, chosen })}>
              {t('motion.capacity.confirm')}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
