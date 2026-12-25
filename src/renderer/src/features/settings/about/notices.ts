// Main third-party components for the About screen. The full list is THIRD-PARTY-NOTICES.txt, made by the build.

export interface Notice {
  /** Key under `about.notices.use`. */
  use:
    | 'u2net'
    | 'ort'
    | 'three'
    | 'gltfTransform'
    | 'meshopt'
    | 'sharp'
    | 'draco'
    | 'basis'
    | 'validator'
    | 'fflate'
    | 'fastPng'
    | 'zod'
    | 'pinyin'
    | 'electronLog'
    | 'electron'
    | 'react'
    | 'radix'
    | 'lucide'
    | 'tailwind'
    | 'zustand'
    | 'i18next'
    | 'sonner'
  name: string
  license: string
  url: string
}

export const NOTICES: readonly Notice[] = [
  { use: 'u2net', name: 'U²-Net-P (u2netp.onnx)', license: 'Apache-2.0', url: 'https://github.com/xuebinqin/U-2-Net' },
  { use: 'ort', name: 'ONNX Runtime Web', license: 'MIT', url: 'https://github.com/microsoft/onnxruntime' },
  { use: 'three', name: 'three.js', license: 'MIT', url: 'https://threejs.org/' },
  { use: 'gltfTransform', name: 'glTF-Transform', license: 'MIT', url: 'https://gltf-transform.dev/' },
  { use: 'meshopt', name: 'meshoptimizer', license: 'MIT', url: 'https://github.com/zeux/meshoptimizer' },
  { use: 'sharp', name: 'sharp (libvips)', license: 'Apache-2.0 / LGPL-3.0', url: 'https://sharp.pixelplumbing.com' },
  { use: 'draco', name: 'Draco', license: 'Apache-2.0', url: 'https://github.com/google/draco' },
  { use: 'basis', name: 'Basis Universal', license: 'Apache-2.0', url: 'https://github.com/BinomialLLC/basis_universal' },
  { use: 'validator', name: 'glTF-Validator', license: 'Apache-2.0', url: 'https://github.com/KhronosGroup/glTF-Validator' },
  { use: 'fflate', name: 'fflate', license: 'MIT', url: 'https://github.com/101arrowz/fflate' },
  { use: 'fastPng', name: 'fast-png', license: 'MIT', url: 'https://github.com/image-js/fast-png' },
  { use: 'zod', name: 'Zod', license: 'MIT', url: 'https://zod.dev' },
  { use: 'pinyin', name: 'pinyin-pro', license: 'MIT', url: 'https://pinyin-pro.cn' },
  { use: 'electronLog', name: 'electron-log', license: 'MIT', url: 'https://github.com/megahertz/electron-log' },
  { use: 'electron', name: 'Electron', license: 'MIT', url: 'https://www.electronjs.org/' },
  { use: 'react', name: 'React · React Router', license: 'MIT', url: 'https://react.dev/' },
  { use: 'radix', name: 'Radix UI', license: 'MIT', url: 'https://www.radix-ui.com/primitives' },
  { use: 'lucide', name: 'Lucide', license: 'ISC', url: 'https://lucide.dev' },
  { use: 'tailwind', name: 'Tailwind CSS', license: 'MIT', url: 'https://tailwindcss.com' },
  { use: 'zustand', name: 'Zustand', license: 'MIT', url: 'https://github.com/pmndrs/zustand' },
  { use: 'i18next', name: 'i18next · react-i18next', license: 'MIT', url: 'https://www.i18next.com' },
  { use: 'sonner', name: 'Sonner', license: 'MIT', url: 'https://sonner.emilkowal.ski/' }
]
