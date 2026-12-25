import type { ImageId } from '@shared/common'
import type { ConceptEditRequest } from '@shared/domain/image'

export const conceptEditRequestBase: ConceptEditRequest = {
  requestId: 'edit-1',
  provider: 'openai-compat',
  model: 'doubao-seedream-5-0-pro-260628',
  aspectRatio: '1:1',
  resolutionTier: '1K',
  background: 'opaque',
  count: 1,
  seed: null,
  quality: 'standard',
  assetType: null,
  style: null,
  task: 'edit',
  template: 'clean_up',
  refs: [{ imageId: 'img_00000000000000000001' as ImageId, role: 'subject' }],
  prompt: '',
  negativePrompt: null,
  view: null,
  pose: null
}
