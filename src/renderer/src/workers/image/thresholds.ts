import { PREFLIGHT_THRESHOLDS } from '@shared/data/checklists'

export const DECODE = {
  /** Working long side. 4096² RGBA = 64 MB. */
  maxSide: 4096,
  maxBytes: 64 * 1024 * 1024
} as const

export const ANALYSIS_SIDE = 512

export const SUBJECT_ALPHA = 128

export const FLOOD = {
  /** Border ring width, share of the short side. */
  ringFrac: 0.02,
  /** Largest standard deviation (8-bit, max over channels) of the ring for a plain background. */
  plainStdDev: 12,
  /** Share of the ring in the border colour. About 0.97 for a subject cut by an edge, 0.4 for a busy background. */
  plainShare: 0.6,
  /** Max channel difference = tolBase + tolPerStd × ring std. Outlines of dark pictures can be only 13 away. */
  tolBase: 6,
  tolPerStd: 2,
  tolMax: 24,
  /** Width of the frontier band, in pixels at 1024 px long side. */
  bandPx: 2,
  minForeground: 0.001,
  maxForeground: 0.95,
  /** Shade of the background: channel ratios within `shadeSpread` of each other and inside this range. */
  shadeSpread: 0.08,
  shadeMin: 0.35,
  shadeMax: 1.6,
  /** Share of the result that fades into the background: 0.19 with a soft shadow, 0 for a clean drawing. */
  softShareMax: 0.03
} as const

export const MATTING = {
  inputSize: 320,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
  noSubjectMax: 0.5,
  /** Margin around the first pass's subject box for the second pass, share of its long side. */
  zoomMargin: 0.3,
  zoomMin: 1.2,
  zoomMaxAspect: 2,
  /** Smallest transparent share of the frame for the input alpha to be used as the mask. */
  inputAlphaMinTransparent: 0.05
} as const

export const REFINE = {
  /** Guided-filter radius, share of the long side (≈ 6 px at 1024). */
  radiusFrac: 0.006,
  eps: 1e-4,
  maxSide: 1024,
  /** Curve on the model's probability before filtering, makes half-confident areas opaque. */
  decideLo: 0.3,
  decideHi: 0.7,
  lo: 0.05,
  hi: 0.95,
  /** Shares of the foreground area. */
  minIslandFrac: 0.003,
  maxHoleFrac: 0.001
} as const

export const FRAME = {
  defaultRatio: 0.85,
  /** Range of the slider. A narrow view of a sheet lies below it. */
  minRatio: 0.2,
  maxRatio: 1,
  smallestRatio: 0.01,
  /** Mean luma (0..1) of the subject's rim above which `auto` picks mid-grey instead of white. */
  lightRimLuma: 0.8,
  /** Pixels at 1024 px long side */
  rimPx: 3,
  genericMinSide: 256,
  maxSize: 4096
} as const

export const ENCODE = {
  jpegQualities: [0.92, 0.85, 0.78, 0.7],
  downscale: 0.8,
  sourceJpegQuality: 0.92,
  floorSide: 128
} as const

export const FINDINGS = {
  /** `res.below_min`: warns below this, blocks below the provider's minimum. */
  recommendedMinSide: PREFLIGHT_THRESHOLDS.recommendedMinSidePx,
  subjectLowPx: 384,
  /** Share of the bbox extent that lies on a frame edge. */
  edgeContact: 0.02,
  edgeBandPx: 2,
  tooSmallArea: 0.08,
  tooSmallSide: 0.35,
  componentNoiseFrac: 0.003,
  componentCountFrac: 0.1,
  maskEmpty: 0.001,
  maskFull: 0.95,
  maskUncertain: 0.12,
  busyStdDev: 30,
  busyEdgeShare: 0.06,
  busySobel: 24,
  lowSeparationDeltaE: 12,
  rimPx: 4,
  /** Response scaled to the full tonal range, by at most `blurMaxGain`. */
  blurVariance: 40,
  blurP99: 30,
  blurMaxGain: 8,
  underMean: 60,
  underP95: 140,
  overClipped: 0.2,
  overMean: 215,
  clippedLuma: 250,
  lowContrast: 50,
  shadowRatio: 0.04,
  shadowBottomSoft: 0.25,
  shadowDistFrac: 0.15,
  shadowLuma: 0.85,
  shadowChroma: 20,
  /** A side view on a four-panel sheet is about 8 % of the frame. */
  sheetMinPartFrac: 0.05,
  sheetHeightTolerance: 0.15,
  /** Mean colours of the parts. Front and side views of one sheet can differ by 23. */
  sheetMaxColourDeltaE: 40,
  extremeAspect: 4,
  grayscaleSaturation: 0.06
} as const

/** Cast shadow left by a flood (`dropCastShadow`). */
export const SHADOW = {
  /** Checked height from the bottom, share of the subject box. */
  band: 0.2,
  chroma: 20,
  /** Luma of a shadow pixel, shares of the background's luma. */
  minLuma: 0.5,
  maxLuma: 0.98,
  minShare: 0.05,
  modelBackground: 0.3
} as const

export const SHEET = {
  minGapFracs: [0.012, 0.02, 0.03],
  minPartFrac: 0.05,
  colFillFrac: 0.002,
  /** Crop margin around each part, share of the sheet's long side. */
  cropMarginFrac: 0.02,
  /** Pixels between a crop and the neighbouring part or panel. */
  cropClearancePx: 3,
  maxParts: 6,
  /** Smallest length of a ruled line, share of the width (height). */
  ruleLineSpanFrac: 0.8,
  /** Largest thickness of a ruled line, share of the height (width). */
  ruleLineMaxFrac: 0.02,
  figureMinAreaFrac: 0.08,
  /** Straight run along an edge that marks a cropped panel, share of the edge. */
  panelEdgeRunMin: 0.4,
  /** Smallest height of a figure, share of the tallest cell. */
  figureMinHeightFrac: 0.8,
  /** Smallest height / width of a figure, share of the tall cells' median. A front view with arms out is at about 0.65. */
  figureMinAspectFrac: 0.6,
  /** Head region, share of the figure from the top. */
  headFrac: 0.45,
  /** A front view with a tail, side bag or sword measures about 0.86. */
  symmetricMin: 0.82,
  /** Share of the width. Front views reach about 0.06 (bangs, head tilt), a 45° view 0.14. */
  sideOffsetMin: 0.08,
  /** Share of skin that makes a face, absolute and relative to the sheet's best face. */
  faceSkinMin: 0.003,
  faceSkinShare: 0.25,
  // `cutApart`: tolerance as a share of the narrower part's width, and the share of common rows. Cut figures are above
  // 0.9 of the rows, real sheets at 0.00–0.10.
  cutGapTolFrac: 0.04,
  cutRowsFrac: 0.6
} as const

export const VIEWS = {
  duplicateHamming: 2,
  heightMismatch: 0.08,
  widthMismatch: 0.12,
  silhouetteIoU: 0.75,
  colourDriftDeltaE: 30,
  minViews: 2,
  /** A figure with a big tail: front 0.20, back 0.085, profile 0.39. */
  sideBiasMin: 0.06
} as const

export const TOOLS = {
  undoDepth: 30,
  brushSpacing: 0.25,
  levelsLow: 0.005,
  levelsHigh: 0.995,
  /** Narrowest range that is stretched to 0–255, below it muted colours turn garish. */
  levelsMinRange: 160,
  /** The same for a dark picture, times the bright end of its strongest channel. */
  levelsDarkRange: 1.5,
  levelsTargetMean: 118,
  hardenAlpha: 0.6,
  hardenBand: 0.2
} as const

export const OUTLINE = {
  /** Checked band, share of the picture's height (the line is about 0.5 % of a 4K sheet), and its ceiling in pixels. */
  depthFrac: 0.025,
  maxDepth: 250,
  inherit: 12,
  dark: 30,
  clean: 12,
  rim: 2,
  capFactor: 2.5,
  minCap: 4
} as const
