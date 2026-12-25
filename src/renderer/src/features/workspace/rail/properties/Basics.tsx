import { useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Plus, Star, X } from 'lucide-react'
import { ASSET_CATEGORIES } from '@shared/domain/asset'
import type { Asset, AssetCategory, AssetPatch } from '@shared/domain/asset'
import { useAsyncCallback } from '@/hooks'
import { useText, useTranslation } from '@/i18n'
import { presentError } from '@/lib/present-error'
import { useAdvanced, useLibraryStore } from '@/stores'
import { Field, IconButton, Input, Select } from '@/ui'
import type { SelectOption } from '@/ui'

const TAG_MAX = 24
const LABEL_WIDTH = 78
const TAGS_MAX = 12

export function Basics({ asset }: { asset: Asset }) {
  const { t } = useTranslation('workspace')
  const advanced = useAdvanced()
  const { t: tc } = useTranslation('common')
  const text = useText()
  const [name, setName] = useState(asset.name)
  const [tag, setTag] = useState('')
  const [adding, setAdding] = useState(false)

  useEffect(() => setName(asset.name), [asset.id, asset.name])
  useEffect(() => {
    setTag('')
    setAdding(false)
  }, [asset.id])

  const update = useAsyncCallback((patch: AssetPatch) => useLibraryStore.getState().updateAsset(asset.id, patch), {
    onError: (error) => {
      presentError(error, { title: t('rail.properties.saveFailed'), id: 'asset-update' })
      setName(asset.name)
    }
  })

  const categories = useMemo<SelectOption<AssetCategory>[]>(() => ASSET_CATEGORIES.map((category) => ({ value: category.id, label: text(category.label) })), [text])

  const commitName = (): void => {
    const next = name.trim()
    if (next === '') {
      setName(asset.name)
      return
    }
    if (next !== asset.name) void update.run({ name: next })
  }

  const commitTag = (): void => {
    const next = tag.trim()
    setTag('')
    if (next === '' || asset.tags.includes(next) || asset.tags.length >= TAGS_MAX) return
    void update.run({ tags: [...asset.tags, next] })
  }

  const onTagKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      commitTag()
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      setTag('')
      setAdding(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5 px-4 pt-3 pb-4">
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={t('rail.properties.name')}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') event.currentTarget.blur()
            else if (event.key === 'Escape') {
              event.stopPropagation()
              setName(asset.name)
            }
          }}
          inputClassName="font-semibold"
        />
        <IconButton
          label={tc(asset.favourite ? 'asset.unfavourite' : 'asset.favourite')}
          active={asset.favourite}
          onClick={() => void update.run({ favourite: !asset.favourite })}
        >
          <Star aria-hidden className={asset.favourite ? 'fill-current' : undefined} />
        </IconButton>
      </div>
      {advanced && (
        <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('rail.properties.slug')}>
          <span data-selectable className="block truncate font-mono text-sm text-muted" title={asset.slug}>
            {asset.slug}
          </span>
        </Field>
      )}
      <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('rail.properties.category')}>
        <Select size="sm" options={categories} value={asset.category} onValueChange={(category) => void update.run({ category })} />
      </Field>
      <Field layout="horizontal" labelWidth={LABEL_WIDTH} label={t('rail.properties.tags')}>
        <div className="flex min-h-7 flex-wrap items-center gap-1">
          {asset.tags.map((item) => (
            <span key={item} className="inline-flex h-6 max-w-full items-center gap-0.5 rounded-full border border-line bg-raised pr-1 pl-2 text-xs text-muted">
              <span className="truncate">{item}</span>
              <button
                type="button"
                aria-label={t('rail.properties.removeTag', { tag: item })}
                className="flex size-4 shrink-0 cursor-default items-center justify-center rounded-full text-subtle hover:bg-hover hover:text-fg"
                onClick={() => void update.run({ tags: asset.tags.filter((other) => other !== item) })}
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          ))}
          {adding ? (
            <Input
              size="sm"
              autoFocus
              aria-label={t('rail.properties.addTag')}
              placeholder={t('rail.properties.addTagHint')}
              value={tag}
              maxLength={TAG_MAX}
              className="h-6 w-28"
              inputClassName="px-2 text-xs"
              onChange={(event) => setTag(event.target.value)}
              onKeyDown={onTagKey}
              onBlur={() => {
                commitTag()
                setAdding(false)
              }}
            />
          ) : (
            asset.tags.length < TAGS_MAX && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="inline-flex h-6 cursor-default items-center gap-0.5 rounded-full border border-dashed border-line-strong px-2 text-xs text-subtle hover:border-subtle hover:text-fg"
              >
                <Plus aria-hidden className="size-3" />
                {t('rail.properties.addTag')}
              </button>
            )
          )}
        </div>
      </Field>
    </div>
  )
}
