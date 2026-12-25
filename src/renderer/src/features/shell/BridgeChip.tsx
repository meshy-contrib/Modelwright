import { useNavigate } from 'react-router'
import type { ConnectedEditor } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { ROUTES } from '@/lib/paths'
import { useBridgeStatus, useConnectedEditors, useSetting } from '@/stores'
import { Button, StatusDot, Tooltip } from '@/ui'
import type { StatusTone } from '@/ui'

/** "6000.3.25f1" → "6.3", "2022.3.62f3" → "2022.3" */
function shortEditorVersion(raw: string): string {
  const match = /^(\d+)\.(\d+)/.exec(raw)
  if (match === null) return raw
  const major = Number(match[1])
  const minor = Number(match[2])
  if (major >= 6000) return minor === 0 ? '6' : `6.${minor}`
  return `${major}.${minor}`
}

function EditorLine({ editor }: { editor: ConnectedEditor }) {
  const { t } = useTranslation('shell')
  const version = t(editor.isTuanjie ? 'bridge.tuanjie' : 'bridge.unity', { version: shortEditorVersion(editor.unityVersion) })
  const facts = [version, t(`bridge.pipeline.${editor.renderPipeline}`), t(`bridge.state.${editor.state}`)]
  if (editor.activeScene !== '') facts.push(t('bridge.tooltip.scene', { scene: editor.activeScene }))
  facts.push(t('bridge.tooltip.plugin', { version: editor.pluginVersion }))
  return (
    <span className="flex flex-col">
      <span className="text-fg">{editor.projectName}</span>
      <span className="text-muted">{facts.join(' · ')}</span>
      {editor.needsUpgrade && <span className="text-warning">{t('bridge.tooltip.needsUpgrade')}</span>}
    </span>
  )
}

export function BridgeChip() {
  const { t } = useTranslation('shell')
  const navigate = useNavigate()
  const bridge = useBridgeStatus()
  const editors = useConnectedEditors()
  const bridgeEnabled = useSetting((s) => s.bridge.enabled)

  const first = editors[0]
  const off = bridge !== null && !bridge.running
  let tone: StatusTone = 'neutral'
  let state: 'connected' | 'disconnected' | 'off' = 'disconnected'
  let label = t('bridge.disconnected')
  if (first !== undefined) {
    state = 'connected'
    tone = editors.some((editor) => editor.needsUpgrade) ? 'warning' : 'success'
    label = first.projectName
  } else if (off) {
    state = 'off'
    tone = bridgeEnabled ? 'warning' : 'neutral'
    label = t('bridge.off')
  }

  const tooltip = (
    <span className="flex max-w-64 flex-col gap-1.5 py-0.5">
      {state === 'connected' ? (
        <>
          <span className="text-subtle">{t('bridge.tooltip.connected')}</span>
          {editors.map((editor) => (
            <EditorLine key={editor.editorId} editor={editor} />
          ))}
        </>
      ) : (
        <span>{t(state === 'off' ? (bridgeEnabled ? 'bridge.tooltip.off' : 'bridge.tooltip.disabled') : 'bridge.tooltip.disconnected')}</span>
      )}
      {bridge !== null && bridge.port !== null && <span className="text-subtle">{t('bridge.tooltip.port', { port: bridge.port })}</span>}
      <span className="text-subtle">{t('bridge.tooltip.open')}</span>
    </span>
  )

  return (
    <Tooltip content={tooltip} side="bottom" align="end">
      <Button variant="ghost" size="sm" className="app-no-drag max-w-64 min-w-0 gap-2 px-2" onClick={() => void navigate(ROUTES.engine)}>
        <StatusDot tone={tone} pulse={first !== undefined && first.state !== 'ready'} />
        <span className={state === 'connected' ? 'truncate text-fg max-[1279px]:max-w-28' : 'truncate max-[1279px]:sr-only'}>{label}</span>
        {first !== undefined && editors.length === 1 && (
          <span className="shrink-0 text-subtle max-[1279px]:hidden">
            {t(first.isTuanjie ? 'bridge.tuanjie' : 'bridge.unity', { version: shortEditorVersion(first.unityVersion) })}
          </span>
        )}
        {editors.length > 1 && <span className="shrink-0 text-subtle tabular-nums">{t('bridge.more', { count: editors.length - 1 })}</span>}
      </Button>
    </Tooltip>
  )
}
