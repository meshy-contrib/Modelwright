// three's DRACOLoader and KTX2Loader carry `new URL('../libs/draco/…', import.meta.url)` defaults, which Vite emits
// as assets (1.9 MB). The viewer uses the copies in vendor/.

import type { Plugin } from 'vite'

const LOADERS = /three[\\/]examples[\\/]jsm[\\/]loaders[\\/](DRACOLoader|KTX2Loader)\.js$/
const DEFAULT_URL = /new URL\(\s*'\.\.\/libs\/(?:draco|basis)\/[^']+'\s*,\s*import\.meta\.url\s*\)\.toString\(\)/g

/** null when the source holds no default decoder location. */
export function blankDefaultDecoders(code: string): string | null {
  const out = code.replace(DEFAULT_URL, "''")
  return out === code ? null : out
}

export function dropThreeDefaultDecoders(): Plugin {
  return {
    name: 'm3d-drop-three-default-decoders',
    enforce: 'pre',
    transform(code, id) {
      if (!LOADERS.test(id.split('?')[0] ?? id)) return null
      const out = blankDefaultDecoders(code)
      if (out === null) this.error('default decoder URLs not found in three, update build/vite/three-decoders.ts')
      return { code: out, map: null }
    }
  }
}
