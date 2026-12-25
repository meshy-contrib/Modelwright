/** Compares Windows paths without regard to case, slashes and a trailing separator. */
export function samePath(a: string, b: string): boolean {
  const normal = (path: string): string => path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return normal(a) === normal(b)
}
