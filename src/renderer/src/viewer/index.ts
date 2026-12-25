// Decoder files under `vendor/draco` and `vendor/basis` come from `node scripts/copy-three-decoders.mjs`; run it again
// after upgrading three. loaders.ts lists what the Content-Security-Policy has to allow.
export { Viewer } from './Viewer'
export type { GizmoMode, PartBoundsInfo, PartEditEvent, PartSelection } from './partEditor'
export { ThumbnailRenderer } from './ThumbnailRenderer'
export { ModelViewer } from './ModelViewer'
export type { ModelViewerHandle, ModelViewerProps } from './ModelViewer'
export { loadModel } from './loaders'
export type { LoadedModel } from './loaders'
export { disposeObjectTree } from './dispose'
export { addRestTracks, captureRestSkeleton, fileClipsOnFilePose, restoreFilePose, synthesiseMotionClips, threeClipFromMotion } from './motionClips'
export { sampleSourceClips } from './retargetSource'
export type { SampledSource } from './retargetSource'
export type { RestSkeleton } from './motionClips'
export { HELPER_LAYER } from './constants'
export { RENDER_MODES, VIEW_PRESETS, ViewerError, describeViewerError } from './types'
export type {
  AnimationInfo,
  AnimationState,
  BackgroundColor,
  BoundsInfo,
  LoadOptions,
  LoadProgress,
  LodLevelInfo,
  ModelFormat,
  ModelSource,
  ModelStats,
  PolygonCounts,
  RenderMode,
  TextureStats,
  Vec3Tuple,
  ViewPreset,
  ViewerEventMap,
  ViewerOptions
} from './types'
export type { PartNodeTransform } from './Viewer'
export { PAINT_RADIUS, PaintSession } from './paint/session'
export type { PaintImageInput, PaintNotice, PaintState, PaintTool } from './paint/session'
export type { CoverCheckResult, CoverViewResult } from './coverCheck'
