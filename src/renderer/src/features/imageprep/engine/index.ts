// Image-prep engine. Usual order of calls: decode, removeBackground, measure, prepare, release.

export { getImagePrepEngine } from './client'
export type { CallOptions, ImagePrepEngine } from './client'
export { isPrepError, noSubjectError } from './errors'
export { defaultPrepOptions, prepLimitsOf } from './defaults'
export { clipToImage, expandRect, frameOverlay } from './geometry'
export { expandPart, orderViews, viewSetStatus, viewSlotsFor } from './views'
export { FRAME as FRAME_LIMITS } from '@/workers/image/thresholds'
export type { ImageAdjustment, WorkerImage, WorkerMask } from '@/workers/image.api'
export type { PrepStage } from '@/workers/image/rpc'
