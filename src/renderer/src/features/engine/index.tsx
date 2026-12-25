// The Engine page (`/engine`). `?project=<path>` opens one project, `&view=history` its deliveries.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from '@/i18n'
import { useEngineLocation, useEngineView } from '@/lib/paths'
import { BridgeHeader } from './components/BridgeHeader'
import { DefaultOptionsForm } from './components/DefaultOptionsForm'
import { DeliveryHistory } from './components/DeliveryHistory'
import { OtherEngines } from './components/OtherEngines'
import { ProjectsSection } from './components/ProjectsSection'
import { ServiceLevels } from './components/ServiceLevels'

const ASIDE_GAP = 20

export default function EnginePage() {
  const { t } = useTranslation('engine')
  const focusPath = useEngineLocation()
  const [view, setView] = useEngineView()
  // the link is removed from the URL after use, remembered here
  const [followedHistory, setFollowedHistory] = useState(view === 'history')
  const toHistory = view === 'history' || followedHistory
  const [historyProject, setHistoryProject] = useState<string | null>(view === 'history' ? focusPath : null)
  const history = useRef<HTMLDivElement>(null)
  const [scrollToHistory, setScrollToHistory] = useState(0)
  useEffect(() => {
    if (scrollToHistory > 0) history.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [scrollToHistory])
  useEffect(() => {
    if (view !== 'history') return
    setFollowedHistory(true)
    setHistoryProject(focusPath)
    setScrollToHistory((n) => n + 1)
    setView(null)
  }, [view, focusPath, setView])
  const lastFocus = useRef(focusPath)
  useEffect(() => {
    if (lastFocus.current === focusPath) return
    lastFocus.current = focusPath
    if (view !== 'history') setFollowedHistory(false)
  }, [focusPath, view])

  // a column taller than the window scrolls with the page until its last row shows, then sticks
  const page = useRef<HTMLDivElement>(null)
  const aside = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const scroller = page.current
    const column = aside.current
    if (scroller === null || column === null) return
    const place = (): void => {
      column.style.top = `${Math.min(ASIDE_GAP, scroller.clientHeight - column.offsetHeight - ASIDE_GAP)}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(scroller)
    observer.observe(column)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={page} className="size-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1560px] min-w-0 flex-col gap-5 px-5 pt-5 pb-8 min-[1280px]:px-6">
        <h1 className="sr-only">{t('title')}</h1>
        <BridgeHeader />
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_340px] items-start gap-5 min-[1280px]:grid-cols-[minmax(0,1fr)_388px]">
          <div className="flex min-w-0 flex-col gap-7">
            <ProjectsSection
              focusPath={focusPath}
              ringFocus={!toHistory}
              onShowHistory={(projectPath) => {
                setHistoryProject(projectPath)
                setScrollToHistory((n) => n + 1)
              }}
            />
            <div ref={history} className="scroll-mt-4">
              <DeliveryHistory projectPath={historyProject} onProjectChange={setHistoryProject} />
            </div>
            <OtherEngines />
          </div>
          <aside ref={aside} className="sticky top-5 flex min-w-0 flex-col gap-4 rounded-lg">
            <ServiceLevels />
            <DefaultOptionsForm />
          </aside>
        </div>
      </div>
    </div>
  )
}
