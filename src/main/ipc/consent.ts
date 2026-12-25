// Native confirmations: moving the library, starting Unity on an unknown project, sending keys or proxy credentials to
// another host. Without installed dialogs (tests) the answer is yes.

export interface RelocationQuestion {
  path: string
  mode: 'move' | 'switch'
  /** `webContents.id`, the dialog belongs to its window. */
  senderId: number
}

export interface ProjectStartQuestion {
  path: string
}

export interface EndpointQuestion {
  /** `service` gets an API key, `proxy` the requests and the proxy credentials. */
  kind: 'service' | 'proxy'
  hosts: string[]
  senderId: number
}

type Ask<Question> = (question: Question) => Promise<boolean>

export interface ConsentDialogs {
  relocation: Ask<RelocationQuestion>
  projectStart: Ask<ProjectStartQuestion>
  endpoint: Ask<EndpointQuestion>
}

let dialogs: ConsentDialogs | null = null

export function installConsent(next: ConsentDialogs): void {
  dialogs = next
}

export async function confirmRelocation(question: RelocationQuestion): Promise<boolean> {
  return dialogs === null ? true : dialogs.relocation(question)
}

export async function confirmProjectStart(question: ProjectStartQuestion): Promise<boolean> {
  return dialogs === null ? true : dialogs.projectStart(question)
}

export async function confirmEndpoint(question: EndpointQuestion): Promise<boolean> {
  return dialogs === null ? true : dialogs.endpoint(question)
}
