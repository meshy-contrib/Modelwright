import { Boxes, FileUp, FolderOpen, Inbox, PackageOpen, SearchX, Sparkles, Trash2 } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { Button, EmptyState } from '@/ui'

/** Wraps at full-width commas and stops. Chinese text has no spaces to break at. */
function Phrases({ text }: { text: string }) {
  const parts = text.split(/(?<=[，。；])/u)
  if (parts.length < 2) return text
  return parts.map((part, index) => (
    <span key={index} className="inline-block">
      {part}
    </span>
  ))
}

export interface LibraryEmptyProps {
  onGenerate: () => void
  onImport: () => void
  /** null when the build ships no demo models */
  demo: { count: number; importing: boolean; onImport: () => void } | null
}

export function LibraryEmpty({ onGenerate, onImport, demo }: LibraryEmptyProps) {
  const { t } = useTranslation('assets')
  return (
    <div className="flex size-full items-center justify-center overflow-auto p-6">
      <div className="flex w-full max-w-[560px] flex-col items-center rounded-xl border border-dashed border-line-strong bg-raised/40 px-6 py-8">
        <EmptyState
          icon={<Boxes aria-hidden />}
          title={t('empty.libraryTitle')}
          description={<Phrases text={t('empty.libraryBody')} />}
          className="p-0"
          actions={
            <>
              <Button variant="primary" leadingIcon={<Sparkles aria-hidden />} onClick={onGenerate}>
                {t('empty.generate')}
              </Button>
              <Button variant="secondary" leadingIcon={<FileUp aria-hidden />} onClick={onImport}>
                {t('empty.import')}
              </Button>
              {demo !== null && (
                <Button variant="secondary" leadingIcon={<PackageOpen aria-hidden />} loading={demo.importing} onClick={demo.onImport}>
                  {t('empty.demo')}
                </Button>
              )}
            </>
          }
        />
        {demo !== null && <p className="mt-3 max-w-96 text-center text-sm text-balance text-subtle">{t('empty.demoHint', { count: demo.count })}</p>}
      </div>
    </div>
  )
}

export interface NoResultsProps {
  scope?: 'library' | 'trash'
  onClear: () => void
  /** Set in a folder: the same filters over the whole library. */
  onAll?: () => void
}

export function NoResults({ scope = 'library', onClear, onAll }: NoResultsProps) {
  const { t } = useTranslation('assets')
  const trash = scope === 'trash'
  return (
    <EmptyState
      className="size-full"
      icon={<SearchX aria-hidden />}
      title={t(trash ? 'empty.trashResultsTitle' : 'empty.resultsTitle')}
      description={<Phrases text={t(trash ? 'empty.trashResultsBody' : onAll !== undefined ? 'empty.folderResultsBody' : 'empty.resultsBody')} />}
      actions={
        <>
          {onAll !== undefined && (
            <Button variant="primary" onClick={onAll}>
              {t('empty.searchAll')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClear}>
            {t(trash ? 'search.clear' : 'filter.clearAll')}
          </Button>
        </>
      }
    />
  )
}

export function TrashEmpty() {
  const { t } = useTranslation('assets')
  return <EmptyState className="size-full" icon={<Trash2 aria-hidden />} title={t('empty.trashTitle')} description={<Phrases text={t('empty.trashBody')} />} />
}

export interface FolderEmptyProps {
  inbox: boolean
  onAll: () => void
  onImport: () => void
}

export function FolderEmpty({ inbox, onAll, onImport }: FolderEmptyProps) {
  const { t } = useTranslation('assets')
  return (
    <EmptyState
      className="h-full"
      icon={inbox ? <Inbox aria-hidden /> : <FolderOpen aria-hidden />}
      title={t(inbox ? 'folders.empty.inboxTitle' : 'folders.empty.title')}
      description={inbox ? undefined : t('folders.empty.hint')}
    >
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="secondary" onClick={onAll}>
          {t('folders.empty.all')}
        </Button>
        {!inbox && (
          <Button variant="primary" leadingIcon={<FileUp aria-hidden />} onClick={onImport}>
            {t('folders.empty.import')}
          </Button>
        )}
      </div>
    </EmptyState>
  )
}
