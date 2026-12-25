import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Asset, AssetCategory, AssetPatch } from '@shared/domain/asset'
import { describeError, useFormat, useLocale, useTranslation } from '@/i18n'
import { asAppError } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { useLibraryStore } from '@/stores'
import { Field, Input, Section, Select, Spinner } from '@/ui'
import { TagEditor } from '../components/TagEditor'
import { CATEGORY_IDS, NAME_MAX_LENGTH, SLUG_PATTERN } from '../model'

interface SavedInputProps {
  value: string
  /** Resolves to the stored value. */
  onSave: (next: string) => Promise<string>
  /** null = valid */
  validate?: (text: string) => string | null
  note?: ReactNode
  hint?: ReactNode
  label: string
  disabled?: boolean
  maxLength?: number
  mono?: boolean
}

function SavedInput({ value, onSave, validate, note, hint, label, disabled = false, maxLength, mono = false }: SavedInputProps) {
  const locale = useLocale()
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const editing = useRef(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing.current) setDraft(value)
  }, [value])

  const commit = (): void => {
    const text = draft.trim()
    if (text === value) {
      setDraft(value)
      setProblem(null)
      return
    }
    const invalid = validate?.(text) ?? null
    if (invalid !== null) {
      setProblem(invalid)
      return
    }
    setSaving(true)
    setProblem(null)
    onSave(text).then(
      (stored) => {
        setSaving(false)
        // main may trim or de-duplicate, show the stored value
        if (!editing.current) setDraft((current) => (current.trim() === text ? stored : current))
      },
      (thrown: unknown) => {
        setSaving(false)
        setProblem(describeError(asAppError(thrown), locale).message)
      }
    )
  }

  return (
    <Field label={label} layout="horizontal" labelWidth={76} error={problem ?? undefined} hint={note ?? hint}>
      <Input
        ref={input}
        value={draft}
        disabled={disabled}
        maxLength={maxLength}
        inputClassName={mono ? 'font-mono text-sm' : undefined}
        suffix={saving ? <Spinner size="sm" /> : null}
        onFocus={() => {
          editing.current = true
        }}
        onChange={(event) => {
          setDraft(event.target.value)
          if (problem !== null) setProblem(null)
        }}
        onBlur={() => {
          editing.current = false
          commit()
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            input.current?.blur()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            editing.current = false
            setDraft(value)
            setProblem(null)
            requestAnimationFrame(() => input.current?.blur())
          }
        }}
      />
    </Field>
  )
}

export interface InfoSectionProps {
  asset: Asset
  readOnly: boolean
}

export function InfoSection({ asset, readOnly }: InfoSectionProps) {
  const { t } = useTranslation('assets')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  // set when the typed slug was taken
  const [slugNote, setSlugNote] = useState<string | null>(null)
  const [savingCategory, setSavingCategory] = useState(false)

  const save = async (patch: AssetPatch): Promise<Asset> => (await useLibraryStore.getState().updateAsset(asset.id, patch)).asset

  const saveQuietly = async (patch: AssetPatch): Promise<void> => {
    try {
      await save(patch)
    } catch (thrown) {
      presentError(thrown, { title: t('failed.update') })
    }
  }

  return (
    <Section title={t('info.title')} contentClassName="flex flex-col gap-2.5">
      <SavedInput
        label={t('info.name')}
        value={asset.name}
        disabled={readOnly}
        maxLength={NAME_MAX_LENGTH}
        validate={(text) => (text === '' ? t('info.nameEmpty') : null)}
        onSave={async (name) => (await save({ name })).name}
      />
      <SavedInput
        label={t('info.slug')}
        value={asset.slug}
        disabled={readOnly}
        maxLength={48}
        mono
        hint={t('info.slugHint')}
        note={slugNote}
        validate={(text) => (SLUG_PATTERN.test(text) ? null : t('info.slugInvalid'))}
        onSave={async (slug) => {
          const saved = await save({ slug })
          setSlugNote(saved.slug !== slug ? t('info.slugAdjusted', { slug: saved.slug }) : null)
          return saved.slug
        }}
      />
      <Field label={t('info.category')} layout="horizontal" labelWidth={76}>
        <Select<AssetCategory>
          disabled={readOnly || savingCategory}
          value={asset.category}
          options={CATEGORY_IDS.map((id) => ({ value: id, label: tc(`category.${id}`) }))}
          onValueChange={(category) => {
            if (category === asset.category) return
            setSavingCategory(true)
            void saveQuietly({ category }).finally(() => setSavingCategory(false))
          }}
        />
      </Field>
      <Field label={t('info.tags')} layout="horizontal" labelWidth={76}>
        <TagEditor
          tags={asset.tags}
          label={t('info.addTag')}
          placeholder={readOnly ? t('info.noTags') : t('info.tagPlaceholder')}
          disabled={readOnly}
          onChange={(tags) => void saveQuietly({ tags })}
        />
      </Field>
      <p className="pl-[88px] text-xs text-subtle tabular-nums" data-selectable>
        {t('info.created', { time: f.dateTime(asset.createdAt) })}
        {asset.updatedAt !== asset.createdAt && ` · ${t('info.updated', { time: f.relativeTime(asset.updatedAt) })}`}
      </p>
    </Section>
  )
}
