// Opening a project runs its editor scripts. Projects listed in Unity Hub or confirmed before may start, others are
// asked about once.

import { sameOrInside } from '@main/pathInside'
import { projectKey } from './paths'

export type StartVerdict = 'yes' | 'no' | 'refused'

export interface StartGuardDeps {
  ownFolders(): readonly string[]
  hubProjects(): Promise<readonly string[]>
  confirmed: { has(projectPath: string): boolean; add(projectPath: string): void }
  ask(projectPath: string): Promise<boolean>
}

export function createStartGuard(deps: StartGuardDeps): (projectPath: string) => Promise<StartVerdict> {
  return async (projectPath) => {
    if (deps.ownFolders().some((folder) => folder !== '' && sameOrInside(folder, projectPath))) return 'refused'
    const key = projectKey(projectPath)
    if ((await deps.hubProjects().catch(() => [])).some((listed) => projectKey(listed) === key)) return 'yes'
    if (deps.confirmed.has(projectPath)) return 'yes'
    if (!(await deps.ask(projectPath))) return 'no'
    deps.confirmed.add(projectPath)
    return 'yes'
  }
}

export const CONFIRMED_PROJECTS_MAX = 200

export function confirmedProjects(store: { read(): string | null; write(value: string): void }): StartGuardDeps['confirmed'] {
  const load = (): string[] => {
    try {
      const parsed: unknown = JSON.parse(store.read() ?? '[]')
      return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
    } catch {
      return []
    }
  }
  return {
    has: (projectPath) => load().includes(projectKey(projectPath)),
    add: (projectPath) => {
      const key = projectKey(projectPath)
      const next = [...load().filter((entry) => entry !== key), key].slice(-CONFIRMED_PROJECTS_MAX)
      store.write(JSON.stringify(next))
    }
  }
}
