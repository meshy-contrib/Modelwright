import type { ConnectedEditor, EditorVersion, ServiceLevel, UnityProject } from '@shared/domain/engine'

/** Same rule as `prepare` in src/main/core/unity/service.ts. */
export function serviceLevelOf(project: UnityProject, editors: readonly ConnectedEditor[]): ServiceLevel {
  const live = editors.find((editor) => editor.editorId === project.connectedEditorId)
  if (live !== undefined && !live.needsUpgrade) return 'B'
  return project.plugin.installed ? 'A1' : 'A0'
}

export function editorName(editor: EditorVersion | null): { flavor: 'unity' | 'tuanjie'; version: string } | null {
  if (editor === null) return null
  if (editor.flavor === 'tuanjie') return { flavor: 'tuanjie', version: editor.tuanjieVersion ?? editor.raw }
  return { flavor: 'unity', version: editor.raw }
}
