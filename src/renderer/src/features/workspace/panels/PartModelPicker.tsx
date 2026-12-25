// 选用资产库模型: a static GLB from the library as a part (parts/replace.ts).
import { useState } from 'react'
import { Check, X } from 'lucide-react'
import type { AssetId } from '@shared/common'
import type { Asset } from '@shared/domain/asset'
import type { PartEntry, PartsPlan } from '@shared/domain/parts'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import { useInvoke } from '@/hooks'
import { useText, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { assetQuery, useAssetPages } from '@/stores'
import { Button, Input, toast } from '@/ui'
import { partModelFromLibrary } from '../parts/replace'
import type { ApplyChange } from '../parts/planWrites'

export function PartModelPicker({ plan, part, apply, onClose }: { plan: PartsPlan; part: PartEntry; apply: ApplyChange; onClose: () => void }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<AssetId | null>(null)
  const pages = useAssetPages(assetQuery({ text: search.trim() === '' ? null : search.trim(), rigged: false, limit: 30 }), 1)
  const candidates = pages.items.filter((asset) => asset.kind === 'static' && asset.id !== plan.assetId && !asset.tags.includes(ASSEMBLED_ASSET_TAG) && asset.id !== part.model.assetId)
  const versions = useInvoke('library:versions', { versionIds: candidates.map((asset) => asset.currentVersionId) }, { enabled: candidates.length > 0 })
  const glbs = new Set((versions.data?.versions ?? []).filter((entry) => entry.version.modelFormat === 'glb').map((entry) => entry.version.id))
  const usable = candidates.filter((asset) => glbs.has(asset.currentVersionId))

  const pick = async (asset: Asset): Promise<void> => {
    if (busy !== null) return
    setBusy(asset.id)
    try {
      const stored = await apply((latest) => partModelFromLibrary(latest, part.spec.id, asset.id, asset.currentVersionId))
      if (stored === null) return
      toast.success(t('parts.models.library.done', { part: text(part.spec.label), name: asset.name }))
      onClose()
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded border border-line p-2">
      <span className="text-xs text-muted">{t('parts.models.library.hint')}</span>
      <div className="flex items-center gap-1.5">
        <Input size="sm" value={search} placeholder={t('parts.models.library.search')} onChange={(event) => setSearch(event.target.value)} />
        <Button size="sm" variant="ghost" leadingIcon={<X aria-hidden />} onClick={onClose}>
          {t('parts.models.library.cancel')}
        </Button>
      </div>
      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {usable.length === 0 && <span className="text-xs text-subtle">{pages.loading || versions.loading ? '' : t('parts.models.library.none')}</span>}
        {usable.map((asset) => (
          <div key={asset.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-fg" title={asset.name}>
              {asset.name}
            </span>
            <Button size="sm" variant="secondary" leadingIcon={<Check aria-hidden />} loading={busy === asset.id} disabled={busy !== null} onClick={() => void pick(asset)}>
              {t('parts.models.library.use')}
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
