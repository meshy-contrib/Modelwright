// `DirectorResult.image` prompts are complete (style clause and BASE_3D_READY appended) and sent verbatim.

import type { ConceptEditRequest } from '@shared/domain/image'
import type { DirectorRequest, DirectorResult, PromptTemplateSet } from '@shared/domain/prompt'

export interface ExpandedConceptPrompt {
  promptEn: string
  promptZh: string
  negativeEn: string | null
}

export interface PromptDirector {
  /** `auto` falls back to the templates on any error except a rejected key, `llm` throws. */
  direct(request: DirectorRequest): Promise<DirectorResult>
  templates(): PromptTemplateSet
  /** Edit template -> prompt text in both languages. `repose` throws `validation` without a pose. */
  expandConcept(request: ConceptEditRequest): ExpandedConceptPrompt
}
