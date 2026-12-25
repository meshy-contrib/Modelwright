import { useEffect } from 'react'
import { startThumbnailService } from './service'

/** Runs the thumbnail service while mounted. */
export function ThumbnailHost() {
  useEffect(() => startThumbnailService(), [])
  return null
}
