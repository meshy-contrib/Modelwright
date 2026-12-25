import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Box, Boxes, FileBraces, Folder, FolderOpen, Image } from 'lucide-react'
import type { DeepPartial } from '@shared/common'
import { suggestSlug } from '@shared/common'
import { NAMING_FOLDER_PATTERN_MAX, NAMING_MAX_PATH_MAX, NAMING_MAX_PATH_MIN, NAMING_PREFIX_MAX, NAMING_SUFFIX_MAX } from '@shared/domain/settings'
import type { NamingConvention, NamingTextureRole } from '@shared/domain/settings'
import { useInvoke } from '@/hooks'
import { useFormat, useTranslation } from '@/i18n'
import { useSetting } from '@/stores'
import { registerReset } from '@/stores/registry'
import { Card, Field, Input, NumberField, Progress, RadioCards, cn, toast } from '@/ui'
import { FormRow, Group, LABEL_WIDTH, MONO_INPUT, Note, Row, ScreenHeader } from '../components/layout'
import { TextSetting, TextSettingField } from '../components/TextSetting'
import { saveSettings } from '../lib/save'
import {
  NAMING_PRESETS,
  PRESET_VALUES,
  TEXTURE_ROLES,
  forbiddenFolderChars,
  forbiddenPartChars,
  hasEmptyFolderLevel,
  presetValuesOf,
  previewNaming,
  suffixClashes,
  unknownPlaceholders
} from './model'
import type { NamingPreset, PresetValues, PreviewFile } from './model'

type PrefixKey = 'staticMeshPrefix' | 'skeletalMeshPrefix' | 'texturePrefix'
const PREFIXES: readonly PrefixKey[] = ['staticMeshPrefix', 'skeletalMeshPrefix', 'texturePrefix']
type PartKey = PrefixKey | NamingTextureRole
type DraftKey = PartKey | 'folderPattern'

const SAMPLE_NAME = 'KnightSword'
const SAMPLE_ID6 = 'k3x9ab'
const SAMPLE_FOLDER = 'DaFeiYu'

const FILE_ICON: Record<PreviewFile['kind'], ReactNode> = {
  model: <Box aria-hidden />,
  baseColor: <Image aria-hidden />,
  normal: <Image aria-hidden />,
  mask: <Image aria-hidden />,
  emission: <Image aria-hidden />,
  sidecar: <FileBraces aria-hidden />,
  prefab: <Boxes aria-hidden />
}

// last custom convention of this session, restored when 自定义 is chosen again
let lastCustom: PresetValues | null = null
registerReset(() => {
  lastCustom = null
})

function TreeLine({ depth, icon, name, note, muted }: { depth: number; icon: ReactNode; name: string; note?: string; muted?: boolean }) {
  return (
    <li className="flex min-w-0 items-start gap-1.5 py-[3px]" style={{ paddingLeft: depth * 13 }}>
      <span className="flex h-[18px] shrink-0 items-center text-subtle [&_svg]:size-3.5">{icon}</span>
      <span data-selectable className={cn('min-w-0 font-mono text-sm leading-[18px] break-all', muted === true ? 'text-muted' : 'text-fg')}>
        {name}
      </span>
      {note !== undefined && <span className="ml-auto shrink-0 pl-2 text-xs leading-[18px] text-subtle">{note}</span>}
    </li>
  )
}

export function NamingScreen() {
  const { t } = useTranslation('settings')
  const f = useFormat()
  const [limitRefused, setLimitRefused] = useState<number | null>(null)
  const naming = useSetting((s) => s.naming)
  const defaultPreset = useSetting((s) => s.defaults.preset)
  const resolved = useInvoke('presets:resolve', { selection: defaultPreset })
  const [sample, setSample] = useState(SAMPLE_NAME)
  const [drafts, setDrafts] = useState<Partial<Record<DraftKey, string>>>({})
  const [problems, setProblems] = useState<Partial<Record<PartKey, string | null>>>({})
  const [round, setRound] = useState(0)
  const storedKey = JSON.stringify(naming)
  useEffect(() => setDrafts({}), [storedKey])

  const draft = (key: DraftKey) => (value: string) => setDrafts((current) => (current[key] === value ? current : { ...current, [key]: value }))
  const problem = (key: PartKey) => (message: string | null) => setProblems((current) => (current[key] === message ? current : { ...current, [key]: message }))
  const firstProblem = (keys: readonly PartKey[]): string | null => {
    for (const key of keys) {
      const message = problems[key]
      if (message !== undefined && message !== null) return message
    }
    return null
  }

  const save = (patch: DeepPartial<NamingConvention>): Promise<boolean> => saveSettings({ naming: { ...(naming.preset !== 'custom' ? { preset: 'custom' as const } : {}), ...patch } })

  /** Also drops drafts of fields whose stored value the preset leaves as it is. */
  const savePreset = async (patch: DeepPartial<NamingConvention>): Promise<boolean> => {
    const saved = await saveSettings({ naming: patch })
    if (saved) setRound((n) => n + 1)
    return saved
  }

  const choosePreset = (preset: NamingPreset): void => {
    if (preset === naming.preset) return
    if (preset === 'custom') {
      void savePreset(lastCustom !== null ? { preset, ...lastCustom } : { preset })
      return
    }
    const replaced = naming.preset === 'custom' ? presetValuesOf(naming) : null
    if (replaced !== null) lastCustom = replaced
    void savePreset({ preset, ...PRESET_VALUES[preset] }).then((saved) => {
      if (!saved || replaced === null || JSON.stringify(replaced) === JSON.stringify(PRESET_VALUES[preset])) return
      toast(t('naming.preset.replaced', { name: t(`naming.preset.${preset}.title`) }), {
        id: 'naming-preset-replaced',
        duration: 8000,
        action: { label: t('naming.preset.undo'), onClick: () => void savePreset({ preset: 'custom', ...replaced }) }
      })
    })
  }

  const quote = (chars: readonly string[]): string => f.list(chars.map((ch) => (/\s/.test(ch) ? t('naming.rule.space') : t('naming.rule.quoted', { char: ch }))))
  const partProblem = (value: string, max: number): string | null => {
    const bad = forbiddenPartChars(value)
    if (bad.length > 0) return t('naming.rule.charset', { chars: quote(bad) })
    if (value.length > max) return t('naming.rule.tooLong', { max, length: value.length })
    return null
  }
  const folderProblem = (value: string): string | null => {
    if (value === '') return t('naming.rule.folderRequired')
    if (value.length > NAMING_FOLDER_PATTERN_MAX) return t('naming.rule.folderTooLong', { max: NAMING_FOLDER_PATTERN_MAX, length: value.length })
    const unknown = unknownPlaceholders(value)
    if (unknown.length > 0) return t('naming.rule.folderPlaceholder', { names: f.list(unknown) })
    const bad = forbiddenFolderChars(value)
    if (bad.length > 0) return t('naming.rule.folderChars', { chars: quote(bad) })
    if (hasEmptyFolderLevel(value)) return t('naming.rule.folderEmptyLevel')
    return null
  }

  const live: NamingConvention = {
    ...naming,
    staticMeshPrefix: drafts.staticMeshPrefix ?? naming.staticMeshPrefix,
    skeletalMeshPrefix: drafts.skeletalMeshPrefix ?? naming.skeletalMeshPrefix,
    texturePrefix: drafts.texturePrefix ?? naming.texturePrefix,
    folderPattern: drafts.folderPattern ?? naming.folderPattern,
    textureSuffixes: {
      baseColor: drafts.baseColor ?? naming.textureSuffixes.baseColor,
      normal: drafts.normal ?? naming.textureSuffixes.normal,
      mask: drafts.mask ?? naming.textureSuffixes.mask,
      emission: drafts.emission ?? naming.textureSuffixes.emission
    }
  }
  // a Chinese sample name previews as pinyin
  const preview = previewNaming(live, { slug: suggestSlug({ name: sample }), id6: SAMPLE_ID6, category: resolved.data?.naming.categoryFolder ?? 'Props', folder: SAMPLE_FOLDER })
  const length = preview.longest.length
  const over = length > naming.maxPathLength
  const dotInMeshPrefix = live.staticMeshPrefix.includes('.') || live.skeletalMeshPrefix.includes('.')
  const prefixProblem = firstProblem(PREFIXES)
  const suffixProblem = firstProblem(TEXTURE_ROLES)
  const clash = suffixClashes(live.textureSuffixes)[0]
  const clashText =
    clash === undefined
      ? null
      : t('naming.rule.suffixClash', {
          roles: clash.length === 2 ? clash.map((role) => t(`naming.fields.${role}`)).join(t('naming.rule.and')) : f.list(clash.map((role) => t(`naming.fields.${role}`)))
        })

  const part = (key: PartKey, value: string, max: number, patch: (next: string) => DeepPartial<NamingConvention>): ReactNode => (
    <Field key={key} label={t(`naming.fields.${key}`)}>
      <TextSetting
        value={value}
        placeholder={t('naming.fields.empty')}
        inputClassName={MONO_INPUT}
        invalid={problems[key] !== undefined && problems[key] !== null ? true : undefined}
        validate={(next) => partProblem(next, max)}
        onMessage={problem(key)}
        onDraft={draft(key)}
        onCommit={(next) => save(patch(next))}
      />
    </Field>
  )

  return (
    <div>
      <ScreenHeader title={t('naming.title')} description={t('naming.description')} />

      <RadioCards<NamingPreset>
        aria-label={t('naming.preset.label')}
        columns={3}
        clampDescription={false}
        value={naming.preset}
        options={NAMING_PRESETS.map((preset) => ({ value: preset, title: t(`naming.preset.${preset}.title`), description: t(`naming.preset.${preset}.description`) }))}
        onValueChange={choosePreset}
      />

      <div className="mt-5 grid grid-cols-[minmax(0,1fr)_364px] items-start gap-5">
        <Group key={round} title={t('naming.fields.title')}>
          <FormRow
            label={t('naming.fields.prefixes')}
            hint={
              prefixProblem !== null ? (
                <span role="alert" className="text-danger">
                  {prefixProblem}
                </span>
              ) : (
                t('naming.rule.prefixHint', { max: NAMING_PREFIX_MAX })
              )
            }
          >
            <div className="grid grid-cols-3 gap-x-3">{PREFIXES.map((key) => part(key, naming[key], NAMING_PREFIX_MAX, (next) => ({ [key]: next })))}</div>
          </FormRow>
          <FormRow
            label={t('naming.fields.suffixes')}
            hint={
              suffixProblem !== null ? (
                <span role="alert" className="text-danger">
                  {suffixProblem}
                </span>
              ) : clashText !== null ? (
                <span role="status" className="text-warning">
                  {clashText}
                </span>
              ) : (
                t('naming.rule.suffixHint', { max: NAMING_SUFFIX_MAX })
              )
            }
          >
            <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              {TEXTURE_ROLES.map((role) => part(role, naming.textureSuffixes[role], NAMING_SUFFIX_MAX, (next) => ({ textureSuffixes: { [role]: next } })))}
            </div>
          </FormRow>
          <Row>
            <TextSettingField
              layout="horizontal"
              labelWidth={LABEL_WIDTH}
              label={t('naming.fields.folderPattern')}
              hint={t('naming.fields.folderHint')}
              value={naming.folderPattern}
              inputClassName={MONO_INPUT}
              validate={folderProblem}
              onDraft={draft('folderPattern')}
              onCommit={(value) => save({ folderPattern: value })}
            />
          </Row>
          <Row>
            <Field
              layout="horizontal"
              labelWidth={LABEL_WIDTH}
              label={t('naming.fields.maxPathLength')}
              hint={t('naming.fields.maxPathHint')}
              error={limitRefused !== null ? t('number.outOfRange', { typed: f.number(limitRefused), min: NAMING_MAX_PATH_MIN, max: NAMING_MAX_PATH_MAX }) : undefined}
            >
              <NumberField
                className="w-40"
                min={NAMING_MAX_PATH_MIN}
                max={NAMING_MAX_PATH_MAX}
                clamp={false}
                step={10}
                unit={t('naming.fields.chars')}
                value={naming.maxPathLength}
                onOutOfRange={setLimitRefused}
                onInput={() => setLimitRefused(null)}
                onValueChange={(value) => {
                  setLimitRefused(null)
                  if (value !== null) void saveSettings({ naming: { maxPathLength: value } })
                }}
              />
            </Field>
          </Row>
        </Group>

        <Card padding="md" className="sticky top-0 gap-3" aria-label={t('naming.preview.title')} role="group">
          <h2 className="text-md font-semibold text-fg">{t('naming.preview.title')}</h2>
          <Field layout="horizontal" labelWidth={84} label={t('naming.preview.sample')}>
            <Input size="sm" value={sample} maxLength={48} inputClassName={MONO_INPUT} onChange={(event) => setSample(event.target.value)} />
          </Field>
          <ul className="rounded-md border border-line bg-raised px-2.5 py-1.5">
            <TreeLine depth={0} icon={<Folder aria-hidden />} name={`${preview.root}/`} note={t('naming.preview.root')} />
            <TreeLine depth={1} icon={<FolderOpen aria-hidden />} name={`${preview.folder}/`} />
            {preview.files.map((file) => (
              <TreeLine
                key={file.kind}
                depth={2}
                icon={FILE_ICON[file.kind]}
                name={file.name}
                muted={file.kind === 'prefab'}
                note={
                  file.kind === 'model'
                    ? t('naming.preview.static')
                    : file.kind === 'sidecar'
                      ? t('naming.preview.sidecar')
                      : file.kind === 'prefab'
                        ? t('naming.preview.prefab')
                        : file.renamed === true
                          ? t('naming.preview.renamed', { role: t(`naming.fields.${file.kind}`) })
                          : t(`naming.fields.${file.kind}`)
                }
              />
            ))}
          </ul>
          <p className="min-w-0 text-sm text-muted">
            {t('naming.preview.riggedNote')}
            <span data-selectable className="mt-0.5 block font-mono break-all text-fg">
              {preview.riggedModel}
            </span>
          </p>
          <div className="flex flex-col gap-1">
            <Progress
              size="sm"
              tone={over ? 'danger' : 'accent'}
              value={Math.min(length, naming.maxPathLength)}
              max={naming.maxPathLength}
              label={<span className={cn(over && 'text-danger')}>{t('naming.preview.longest', { length, max: naming.maxPathLength })}</span>}
              showValue={false}
            />
            <Note>{over ? <span className="text-danger">{t('naming.preview.over')}</span> : t('naming.preview.longestNote')}</Note>
          </div>
          <Note>
            {t('naming.preview.fixed')}
            {dotInMeshPrefix && <span className="block text-warning">{t('naming.preview.meshPrefixDot')}</span>}
          </Note>
        </Card>
      </div>
    </div>
  )
}
