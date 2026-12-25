import { Bone, Footprints } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { Button, Callout } from '@/ui'

/** For 试机场 and 靶场. `rigHint` is shown for a model without a skeleton. */
export function NoClips({ rigged, rigHint, open }: { rigged: boolean; rigHint: string; open: (module: 'motion' | 'rig') => void }) {
  const { t } = useTranslation('workspace')
  return (
    <Callout compact tone="info" title={t('playground.panel.static.title')}>
      {rigged ? t('playground.panel.static.rigged') : rigHint}
      <div className="mt-2">
        <Button size="sm" variant="secondary" onClick={() => open(rigged ? 'motion' : 'rig')}>
          {rigged ? <Footprints aria-hidden /> : <Bone aria-hidden />}
          {t(rigged ? 'range.panel.missing.go' : 'playground.panel.static.go')}
        </Button>
      </div>
    </Callout>
  )
}
