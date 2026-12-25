import { join, resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import { defaultClientConditions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { NOTICES_FILE, thirdPartyNotices } from './build/vite/third-party-notices'
import { dropThreeDefaultDecoders } from './build/vite/three-decoders'

const shared = { '@shared': resolve('src/shared') }

const outRoot = resolve('out')

const notices = thirdPartyNotices({
  root: resolve('.'),
  outFile: join(outRoot, NOTICES_FILE),
  parts: ['main', 'preload', 'renderer'],
  // written into the stylesheet by Tailwind's compiler
  compiledIn: { tailwindcss: 'renderer' },
  components: [
    {
      name: 'U²-Net-P matting model (u2netp.onnx)',
      version: null,
      license: 'Apache-2.0',
      source: 'https://github.com/xuebinqin/U-2-Net',
      usedIn: 'renderer',
      textFile: null,
      note:
        'Xuebin Qin, Zichen Zhang, Chenyang Huang, Masood Dehghan, Osmar R. Zaiane, Martin Jagersand: "U²-Net: Going\n' +
        'Deeper with Nested U-Structure for Salient Object Detection", Pattern Recognition 106 (2020), 107404.\n' +
        'ONNX export distributed with rembg (https://github.com/danielgatis/rembg), redistributed unmodified.'
    },
    {
      name: 'Draco mesh decoder',
      version: null,
      license: 'Apache-2.0',
      source: 'https://github.com/google/draco',
      usedIn: 'renderer',
      textFile: null,
      note: 'The decoder files three distributes in examples/jsm/libs/draco, served from vendor/draco.'
    },
    {
      name: 'Basis Universal texture transcoder',
      version: null,
      license: 'Apache-2.0',
      source: 'https://github.com/BinomialLLC/basis_universal',
      usedIn: 'renderer',
      textFile: null,
      note:
        'The transcoder files three distributes in examples/jsm/libs/basis, served from vendor/basis; the JavaScript\n' +
        'glue is modified to run without dynamic code evaluation (scripts/copy-three-decoders.mjs).'
    },
    {
      // lives inside the three package, so the module graph files it under three
      name: 'zstddec (Zstandard decoder)',
      version: null,
      license: 'MIT AND BSD-3-Clause',
      source: 'https://github.com/donmccurdy/zstddec',
      usedIn: 'renderer',
      textFile: null,
      note:
        'The decoder three distributes as examples/jsm/libs/zstddec.module.js, compiled into the renderer bundle (KTX2\n' +
        'textures with Zstandard supercompression). zstddec: MIT, Copyright (c) Don McCurdy. It embeds the Zstandard\n' +
        'library (https://github.com/facebook/zstd): BSD-3-Clause, Copyright (c) Meta Platforms, Inc. and affiliates.'
    }
  ],
  standardTexts: { 'Apache-2.0': 'build/licenses/Apache-2.0.txt' }
})

export default defineConfig({
  main: {
    resolve: { alias: { ...shared, '@main': resolve('src/main') } },
    plugins: [notices.plugin('main')],
    build: {
      // electron-vite 5.0.0 only knows Electron <= 39
      target: 'node24',
      outDir: join(outRoot, 'main'),
      externalizeDeps: true
    }
  },
  preload: {
    resolve: { alias: shared },
    plugins: [notices.plugin('preload')],
    build: {
      target: 'node24',
      outDir: join(outRoot, 'preload'),
      // Electron loads a sandboxed preload as one CommonJS file
      externalizeDeps: false,
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs', inlineDynamicImports: true }
      }
    }
  },
  renderer: {
    resolve: {
      alias: { ...shared, '@': resolve('src/renderer/src') },
      // the onnxruntime-web build that loads its WASM runtime from vendor/ort/
      conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions]
    },
    plugins: [dropThreeDefaultDecoders(), react(), tailwindcss(), notices.plugin('renderer')],
    worker: { plugins: () => [dropThreeDefaultDecoders(), notices.collector('renderer')] },
    server: { port: 5173, strictPort: true },
    // reached through dynamic imports only
    optimizeDeps: { include: ['fast-png', 'onnxruntime-web/webgpu'] },
    build: {
      target: 'chrome152',
      outDir: join(outRoot, 'renderer'),
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html') }
      }
    }
  }
})
