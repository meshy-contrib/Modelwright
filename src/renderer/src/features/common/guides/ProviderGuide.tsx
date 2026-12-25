import { useEffect, useId, useState } from 'react'
import { ChevronRight, ZoomIn } from 'lucide-react'
import type { Model3dProviderCatalog, Model3dProviderId } from '@shared/domain/provider'
import tokenhubGuideFull from '@/assets/guides/tokenhub-apikey-guide.webp'
import tokenhubGuideThumb from '@/assets/guides/tokenhub-apikey-guide-1200.webp'
import { useTranslation } from '@/i18n'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle, cn } from '@/ui'
import { ExternalLinkButton } from '../ExternalLinkButton'

const TOKENHUB_CONSOLE = 'https://console.cloud.tencent.com/tokenhub'

interface GuideSpec {
  /** Number of `step1` … `stepN` messages. */
  steps: number
  links: Array<{ url: string | 'homepage'; label: string }>
  /** Console screenshot, `title` and `alt` are message keys. */
  image: { thumb: string; full: string; title: string; alt: string } | null
}

const GUIDES: Record<Model3dProviderId, GuideSpec | null> = {
  tripo: { steps: 4, links: [{ url: 'homepage', label: 'console' }], image: null },
  meshy: { steps: 4, links: [{ url: 'homepage', label: 'console' }], image: null },
  hunyuan: {
    steps: 4,
    links: [
      { url: TOKENHUB_CONSOLE, label: 'console' },
      { url: 'homepage', label: 'keyPage' }
    ],
    image: { thumb: tokenhubGuideThumb, full: tokenhubGuideFull, title: 'imageTitle', alt: 'imageAlt' }
  },
  demo: null
}

function GuideBody({ catalog, spec }: { catalog: Model3dProviderCatalog; spec: GuideSpec }) {
  const { t } = useTranslation('guides')
  const [lightbox, setLightbox] = useState(false)
  const id = catalog.id
  const steps = Array.from({ length: spec.steps }, (_, index) => t(`${id}.step${index + 1}`))
  const links = spec.links.flatMap((link) => {
    const url = link.url === 'homepage' ? catalog.homepage : link.url
    return url === null ? [] : [{ url, label: t(`${id}.${link.label}`) }]
  })
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ol className="flex flex-col gap-1.5">
        {steps.map((step, index) => (
          <li key={step} className="flex min-w-0 gap-2.5 text-sm leading-5 text-fg">
            <span aria-hidden className="mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full bg-accent/16 text-xs font-semibold text-accent-text tabular-nums">
              {index + 1}
            </span>
            <span className="min-w-0">{step}</span>
          </li>
        ))}
      </ol>
      {links.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {links.map((link) => (
            <ExternalLinkButton key={link.url} url={link.url} variant="outline">
              {link.label}
            </ExternalLinkButton>
          ))}
        </div>
      )}
      {spec.image !== null && (
        <figure className="flex min-w-0 flex-col gap-1.5">
          <button
            type="button"
            className="group/guide relative w-full max-w-[460px] cursor-default overflow-hidden rounded-md border border-line bg-raised text-left transition-colors duration-150 hover:border-line-strong"
            aria-label={t('image.open')}
            onClick={() => setLightbox(true)}
          >
            <img src={spec.image.thumb} alt={t(`${id}.${spec.image.alt}`)} className="block w-full" loading="lazy" />
            <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-sm bg-panel/90 px-1.5 py-0.5 text-xs text-muted shadow-control group-hover/guide:text-fg">
              <ZoomIn aria-hidden className="size-3.5" />
              {t('image.open')}
            </span>
          </button>
          <figcaption className="text-xs text-subtle">{t('image.caption')}</figcaption>
          <Dialog open={lightbox} onOpenChange={setLightbox}>
            <DialogContent size="xl">
              <DialogHeader>
                <DialogTitle>{t(`${id}.${spec.image.title}`)}</DialogTitle>
                <DialogDescription>{t('image.caption')}</DialogDescription>
              </DialogHeader>
              <DialogBody className="pb-5">
                <img src={spec.image.full} alt={t(`${id}.${spec.image.alt}`)} className="block w-full rounded-md border border-line" />
              </DialogBody>
            </DialogContent>
          </Dialog>
        </figure>
      )}
    </div>
  )
}

export interface ProviderGuideProps {
  catalog: Model3dProviderCatalog
  /** `fold`: collapsible row. `open`: steps under a small heading. */
  variant: 'fold' | 'open'
  defaultOpen?: boolean
}

/** Renders nothing for providers without a key. */
export function ProviderGuide({ catalog, variant, defaultOpen = true }: ProviderGuideProps) {
  const { t } = useTranslation('guides')
  const spec = GUIDES[catalog.id]
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  useEffect(() => {
    setOpen(defaultOpen)
  }, [defaultOpen])
  if (spec === null) return null

  if (variant === 'open') {
    return (
      <section className="flex min-w-0 flex-col gap-2 rounded-md border border-line bg-raised/60 p-3">
        <h3 className="text-sm font-semibold text-fg">{t('stepsTitle')}</h3>
        <GuideBody catalog={catalog} spec={spec} />
      </section>
    )
  }

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="group/guide-fold flex min-h-8 w-full min-w-0 cursor-default items-center gap-2 rounded-sm text-left text-sm text-muted transition-colors duration-150 hover:text-fg"
      >
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-subtle transition-transform duration-150 group-hover/guide-fold:text-fg', open && 'rotate-90')} />
        <span className="shrink-0">{t('title')}</span>
        <span className="min-w-0 truncate text-subtle">{t(`${catalog.id}.summary`)}</span>
      </button>
      {open && (
        <div id={id} className="pt-2 pb-1">
          <GuideBody catalog={catalog} spec={spec} />
        </div>
      )}
    </div>
  )
}
