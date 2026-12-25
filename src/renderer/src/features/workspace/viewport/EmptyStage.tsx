import { useRef } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, FolderInput, LibraryBig, Sparkles } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { Button, LogoMark } from '@/ui'
import { MODEL_ACCEPT } from '@/features/assets/model'
import { importModelFiles } from '../frame/importModels'

function Path({ icon, title, description, arrow, onClick }: { icon: ReactNode; title: string; description: string; arrow: 'left' | 'right'; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group/path flex min-w-0 flex-1 cursor-default items-center gap-3 rounded-lg border border-line bg-panel/80 p-3 text-left transition-[background-color,border-color] duration-150 ease-out hover:border-line-strong hover:bg-elevated"
    >
      {arrow === 'left' && <ArrowLeft aria-hidden className="size-4 shrink-0 text-subtle transition-transform duration-150 group-hover/path:-translate-x-0.5 group-hover/path:text-accent-text" />}
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent/16 text-accent-text [&_svg]:size-[18px]">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-base leading-snug font-semibold text-fg">{title}</span>
        <span className="text-sm text-muted">{description}</span>
      </span>
      {arrow === 'right' && <ArrowRight aria-hidden className="size-4 shrink-0 text-subtle transition-transform duration-150 group-hover/path:translate-x-0.5 group-hover/path:text-accent-text" />}
    </button>
  )
}

export interface EmptyStageProps {
  onGenerate: () => void
  onOpenLibrary: () => void
}

export function EmptyStage({ onGenerate, onOpenLibrary }: EmptyStageProps) {
  const { t } = useTranslation('workspace')
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
      <div className="pointer-events-auto flex w-full max-w-[520px] flex-col items-center gap-5 text-center">
        <LogoMark size={44} className="opacity-90" />
        <div className="flex flex-col gap-1.5">
          <h2 className="text-xl font-semibold text-fg">{t('viewport.empty.title')}</h2>
          <p className="text-base text-balance text-muted">{t('viewport.empty.description')}</p>
        </div>
        <div className="flex w-full flex-wrap gap-2.5">
          <Path arrow="left" icon={<Sparkles aria-hidden />} title={t('viewport.empty.generate.title')} description={t('viewport.empty.generate.description')} onClick={onGenerate} />
          <Path arrow="right" icon={<LibraryBig aria-hidden />} title={t('viewport.empty.library.title')} description={t('viewport.empty.library.description')} onClick={onOpenLibrary} />
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <Button variant="outline" size="sm" leadingIcon={<FolderInput aria-hidden />} onClick={() => input.current?.click()}>
            {t('viewport.empty.import')}
          </Button>
          <p className="text-xs text-subtle">{t('viewport.empty.importHint')}</p>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept={MODEL_ACCEPT}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (files.length > 0) void importModelFiles(files)
            }}
          />
        </div>
      </div>
    </div>
  )
}
