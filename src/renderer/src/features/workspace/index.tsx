import { useCallback } from 'react'
import type { WorkspaceModule } from '@/lib/paths'
import { ActionBar } from './frame/ActionBar'
import { ModuleRail } from './frame/ModuleRail'
import { useShown } from './frame/useShown'
import { useTrackedJob } from './frame/useTrackedJob'
import { PlaygroundPanel } from '../playground/PlaygroundPanel'
import { PlaygroundStage } from '../playground/PlaygroundStage'
import { RangePanel } from '../range/RangePanel'
import { RangeStage } from '../range/RangeStage'
import { GeneratePanel } from './generate'
import { AssemblyPanel } from './panels/AssemblyWorkbench'
import { PartsPanel } from './panels/PartsPanel'
import { PostprocessPanel } from './panels/PostprocessPanel'
import { RemeshPanel } from './panels/RemeshPanel'
import { RigPanel } from './panels/RigPanel'
import { MotionPanel } from '../motion/MotionPanel'
import { TexturePanel } from './panels/TexturePanel'
import { RightRail } from './rail/RightRail'
import { Viewport } from './viewport/Viewport'

/** `/workspace?asset=…&version=…&module=…`. The URL is the state, `useShown` resolves it for all parts. */
export default function WorkspacePage() {
  const shown = useShown()
  const tracked = useTrackedJob(shown)
  const { module, setWhere } = shown
  const selectModule = useCallback((next: WorkspaceModule) => setWhere({ module: next }), [setWhere])
  return (
    <div className="flex size-full bg-surface">
      <ModuleRail module={module} onSelect={selectModule} />
      <aside className="h-full w-[340px] shrink-0 overflow-hidden border-r border-line bg-panel">
        <div className="size-full" hidden={module !== 'generate'}>
          <GeneratePanel />
        </div>
        {module === 'parts' && <PartsPanel shown={shown} />}
        {module === 'assemble' && <AssemblyPanel shown={shown} />}
        {module === 'texture' && <TexturePanel shown={shown} />}
        {module === 'remesh' && <RemeshPanel shown={shown} />}
        {module === 'rig' && <RigPanel shown={shown} />}
        {module === 'motion' && <MotionPanel shown={shown} />}
        {module === 'postprocess' && <PostprocessPanel shown={shown} />}
        {module === 'playground' && <PlaygroundPanel shown={shown} />}
        {module === 'range' && <RangePanel shown={shown} />}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {module === 'playground' ? (
          <PlaygroundStage shown={shown} className="min-h-0 flex-1" />
        ) : module === 'range' ? (
          <RangeStage shown={shown} className="min-h-0 flex-1" />
        ) : (
          <Viewport shown={shown} tracked={tracked} className="min-h-0 flex-1" />
        )}
        <ActionBar shown={shown} />
      </div>
      <RightRail shown={shown} />
    </div>
  )
}
