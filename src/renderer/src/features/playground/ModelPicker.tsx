// Model on stage for 试机场 and 靶场: the workspace's version, another version, or any model of the library.
import { useEffect, useMemo } from 'react'
import { AppFailure, appError } from '@shared/common'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { ErrorCallout } from '@/features/common'
import { useAsyncCallback, useInvoke, useIpcEvent } from '@/hooks'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { resolveAssetUrl } from '@/lib/asset-url'
import { previewFaceSmoothing } from '@/lib/face-smoothing'
import { presentError } from '@/lib/present-error'
import { Select } from '@/ui'
import type { SelectOption } from '@/ui'
import type { Shown } from '../workspace/frame/useShown'
import type { PlaygroundPick } from './store'

function versionLabel(version: AssetVersion, t: (key: string, values?: Record<string, unknown>) => string, current: boolean): string {
  const parts = [t('playground.panel.model.version', { index: version.index })]
  if (version.label) parts.push(version.label)
  if (current) parts.push(t('playground.panel.model.current'))
  return parts.join(' · ')
}

export interface ModelPickerProps {
  asset: Asset
  version: AssetVersion
  shown: Pick<Shown, 'versions' | 'current'>
  pick: PlaygroundPick | null
  setPick: (pick: PlaygroundPick | null) => void
  errorId: string
}

export function ModelPicker({ asset, version, shown, pick, setPick, errorId }: ModelPickerProps) {
  const { t } = useTranslation('workspace')
  const { versions, current } = shown
  const recent = useInvoke('library:query', { text: null, categories: null, textured: null, rigged: null, favourite: null, maxTriangles: null, provider: null, batchId: null, trash: 'exclude', sort: 'updated_desc', offset: 0, limit: 24 })
  const others = useMemo(() => (recent.data?.items ?? []).filter((item) => item.id !== asset.id), [recent.data, asset.id])
  const pinned = useInvoke('library:versions', { versionIds: pick === null ? [] : [pick.versionId] }, { enabled: pick !== null, resetOnChange: true })
  const pinnedGone = pick !== null && pinned.data !== undefined && pinned.data.versions[0]?.version === undefined
  useEffect(() => {
    if (pinnedGone) setPick(null)
  }, [pinnedGone, setPick])
  useIpcEvent('library:changed', (event) => {
    if (event.reason === 'thumbnail') return
    recent.retry()
    pinned.retry()
  })

  const choose = useAsyncCallback(
    async (value: string) => {
      if (value === 'follow') {
        setPick(null)
        return
      }
      const ownVersion = versions.find((v) => v.id === value)
      if (ownVersion !== undefined) {
        const url = resolveAssetUrl(ownVersion.modelPath)
        if (url !== null) setPick({ forAsset: asset.id, assetId: asset.id, versionId: ownVersion.id, url, format: ownVersion.modelFormat, name: `${asset.name} ${versionLabel(ownVersion, t, false)}`, faceSmoothing: previewFaceSmoothing(ownVersion), rigged: ownVersion.flags.rigged })
        return
      }
      const other: Asset | undefined = others.find((item) => item.id === value)
      if (other === undefined) return
      const { versions: resolved } = await invoke('library:versions', { versionIds: [other.currentVersionId] })
      const found = resolved[0]?.version
      if (found === undefined) throw new AppFailure(appError('not_found', 'This asset does not exist or was deleted', { messageZh: '该资产不存在或已被删除', messageJa: 'このアセットは存在しないか、削除されています' }))
      const url = resolveAssetUrl(found.modelPath)
      if (url !== null) setPick({ forAsset: asset.id, assetId: other.id, versionId: found.id, url, format: found.modelFormat, name: other.name, faceSmoothing: previewFaceSmoothing(found), rigged: found.flags.rigged })
    },
    { onError: (error) => presentError(error, { title: t('playground.pickFailed'), id: errorId }) }
  )
  const options: SelectOption[] = [
    { value: 'follow', label: t('playground.panel.model.follow'), description: versionLabel(version, t, version.id === current?.id) },
    ...[...versions].reverse().map((v) => ({
      value: v.id,
      label: versionLabel(v, t, v.id === current?.id),
      description: v.flags.animated ? t('playground.panel.model.clips', { count: v.stats?.animations ?? 0 }) : t('playground.panel.model.noClips')
    })),
    ...others.map((item) => ({ value: item.id, label: item.name, description: t('playground.panel.model.recent') }))
  ]
  const known = pick === null ? null : versions.some((v) => v.id === pick.versionId) ? pick.versionId : (others.find((item) => item.currentVersionId === pick.versionId)?.id ?? null)
  if (pick !== null && known === null) options.push({ value: 'pinned', label: pick.name, description: t('playground.panel.model.pinned') })
  const selected = pick === null ? 'follow' : (known ?? 'pinned')
  if (recent.error !== null && recent.data === undefined) return <ErrorCallout compact error={recent.error} onRetry={recent.retry} />
  return <Select options={options} value={selected} disabled={choose.loading} onValueChange={(value) => void choose.run(value)} />
}
