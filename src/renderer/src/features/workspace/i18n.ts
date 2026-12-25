import * as exporting from './messages/export'
import * as frame from './messages/frame'
import * as panels from './messages/panels'
import * as parts from './messages/parts'
import * as motion from './messages/motion'
import * as playground from './messages/playground'
import * as range from './messages/range'
import * as rail from './messages/rail'
import * as viewport from './messages/viewport'

export const zh = {
  ...frame.zh,
  ...viewport.zh,
  ...rail.zh,
  ...panels.zh,
  ...parts.zh,
  ...playground.zh,
  ...range.zh,
  ...motion.zh,
  ...exporting.zh
}

export const en: typeof zh = {
  ...frame.en,
  ...viewport.en,
  ...rail.en,
  ...panels.en,
  ...parts.en,
  ...playground.en,
  ...range.en,
  ...motion.en,
  ...exporting.en
}

export const ja: typeof zh = {
  ...frame.ja,
  ...viewport.ja,
  ...rail.ja,
  ...panels.ja,
  ...parts.ja,
  ...playground.ja,
  ...range.ja,
  ...motion.ja,
  ...exporting.ja
}
