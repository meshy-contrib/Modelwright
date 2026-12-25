import path from 'node:path'

export function samePath(a: string, b: string): boolean {
  return path.relative(path.resolve(a), path.resolve(b)) === ''
}

/** The folder itself or anything below it. */
export function sameOrInside(base: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(base), path.resolve(candidate))
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

/** Below the folder, not the folder itself. */
export function isInside(base: string, candidate: string): boolean {
  return sameOrInside(base, candidate) && !samePath(base, candidate)
}
